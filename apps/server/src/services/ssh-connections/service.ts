import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import type {
  CreateSshConnectionRequest,
  SshConnection,
  SshConnectionListResponse,
  SshConnectionStatus,
  UpdateSshConnectionRequest,
} from "@bb/server-contract";
import { ApiError } from "../../errors.js";
import {
  isSshConfigHostAlias,
  parseSshConfigHostAliases,
} from "./ssh-config.js";
import {
  allocateSshRemoteTunnelPort,
  buildSshRemoteDaemonArgs,
} from "./remote-daemon.js";

const STATE_VERSION = 2;
const SSH_ALIAS_MAX = 200;
const START_COMMAND_MAX = 4_000;
const ENGINE_PROGRESS_PATTERN = /ROC_ENGINE_PROGRESS\s+(\S+)/g;
const ENGINE_PROGRESS_STAGES = new Set([
  "ssh-tunnel",
  "pin",
  "codex-app-server",
  "codex-code-mode-host",
  "xai-grok-pager",
  "host-daemon",
]);

interface StoredSshConnection {
  id: string;
  alias: string;
  hostId: string;
  enabled: boolean;
  remoteTunnelPort: number;
  remoteStartCommand: string | null;
  createdAt: number;
  updatedAt: number;
}

interface StoredState {
  version: number;
  connections: StoredSshConnection[];
}

interface LoadedState {
  state: StoredState;
  needsPersist: boolean;
}

interface RuntimeSlot {
  process: ChildProcess;
  daemonProcess: ChildProcess | null;
  startedAt: number;
}

export interface SshConnectionService {
  list(): Promise<SshConnectionListResponse>;
  create(input: CreateSshConnectionRequest): Promise<SshConnection>;
  update(
    connectionId: string,
    input: UpdateSshConnectionRequest,
  ): Promise<SshConnection>;
  restart(connectionId: string): Promise<SshConnection>;
  remove(connectionId: string): Promise<void>;
  restoreEnabled(): Promise<void>;
  stopAll(): Promise<void>;
  removeByHostId(hostId: string): Promise<void>;
}

export interface CreateSshConnectionServiceArgs {
  dataDir: string;
  localServerPort: number;
  logger?: { warn: (fields: object, message: string) => void };
  homedir?: () => string;
  readSshConfig?: () => Promise<string>;
  sshBinary?: string;
  spawnSsh?: typeof spawn;
  now?: () => number;
  connectConfirmMs?: number;
  reconnectDelayMs?: (attempt: number) => number;
  ensureHost?: (alias: string) => Promise<{ hostId: string }>;
  issueEnrollKey?: (hostId: string) => Promise<{ enrollKey: string }>;
  isHostConnected?: (hostId: string) => boolean;
  hostConnectedWaitMs?: number;
  startSignedHost?: (input: {
    alias: string;
    hostId: string;
    enrollKey: string;
    remoteTunnelPort: number;
    signal: AbortSignal;
    isHostConnected: () => boolean;
  }) => Promise<ChildProcess>;
}

function createConnectionId(): string {
  return `sshconn_${randomBytes(6).toString("hex")}`;
}

function sanitizeStatusDetail(detail: string): string {
  return detail
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "[host]")
    .replace(/\b[a-z0-9.-]+\.[a-z]{2,}\b/gi, "[host]")
    .slice(0, 240);
}

async function defaultReadSshConfig(home: string): Promise<string> {
  try {
    return await readFile(join(home, ".ssh", "config"), "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return "";
    }
    throw error;
  }
}

export function createSshConnectionService(
  args: CreateSshConnectionServiceArgs,
): SshConnectionService {
  const home = args.homedir ?? homedir;
  const readSshConfig =
    args.readSshConfig ?? (() => defaultReadSshConfig(home()));
  const sshBinary = args.sshBinary ?? "ssh";
  const spawnSsh = args.spawnSsh ?? spawn;
  const now = args.now ?? Date.now;
  const connectConfirmMs = args.connectConfirmMs ?? 1_500;
  const hostConnectedWaitMs = args.hostConnectedWaitMs ?? 2_500;
  const reconnectDelayMs =
    args.reconnectDelayMs ??
    ((attempt: number) => Math.min(5_000 * 2 ** (attempt - 1), 60_000));
  const stateDir = join(args.dataDir, "runtime", "ssh-connections");
  const statePath = join(stateDir, "state.json");
  const runtime = new Map<string, RuntimeSlot>();
  const statusById = new Map<
    string,
    { status: SshConnectionStatus; statusDetail: string | null }
  >();
  const enabledIds = new Set<string>();
  const startGeneration = new Map<string, number>();
  const signedStarts = new Map<string, AbortController>();
  const reconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const reconnectAttempt = new Map<string, number>();
  let stateQueue: Promise<void> = Promise.resolve();

  function setEnabled(connectionId: string, enabled: boolean): void {
    if (enabled) {
      enabledIds.add(connectionId);
      return;
    }
    enabledIds.delete(connectionId);
  }

  function bumpGeneration(connectionId: string): number {
    signedStarts
      .get(connectionId)
      ?.abort(new Error("SSH connection start superseded"));
    signedStarts.delete(connectionId);
    const next = (startGeneration.get(connectionId) ?? 0) + 1;
    startGeneration.set(connectionId, next);
    return next;
  }

  function clearReconnect(connectionId: string): void {
    const timer = reconnectTimers.get(connectionId);
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    reconnectTimers.delete(connectionId);
  }

  function cancelRuntime(connectionId: string): void {
    bumpGeneration(connectionId);
    clearReconnect(connectionId);
    reconnectAttempt.delete(connectionId);
  }

  function isCurrentStart(connectionId: string, generation: number): boolean {
    return (
      enabledIds.has(connectionId) &&
      startGeneration.get(connectionId) === generation
    );
  }

  async function resolveHostId(alias: string): Promise<string> {
    if (args.ensureHost) {
      return (await args.ensureHost(alias)).hostId;
    }
    return `host_ssh_${alias}`;
  }

  function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null;
  }

  function invalidState(): Error {
    return new Error("SSH connection state is invalid.");
  }

  async function loadState(): Promise<LoadedState> {
    let rawText: string;
    try {
      rawText = await readFile(statePath, "utf8");
    } catch (error) {
      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "ENOENT"
      ) {
        return {
          state: { version: STATE_VERSION, connections: [] },
          needsPersist: false,
        };
      }
      throw error;
    }
    const raw: unknown = JSON.parse(rawText);
    if (!isRecord(raw) || !Array.isArray(raw.connections)) {
      throw invalidState();
    }
    if (raw.version !== 1 && raw.version !== STATE_VERSION) {
      throw invalidState();
    }
    let needsPersist = raw.version !== STATE_VERSION;
    const connections: StoredSshConnection[] = [];
    for (const entry of raw.connections) {
      if (
        !isRecord(entry) ||
        typeof entry.id !== "string" ||
        typeof entry.alias !== "string" ||
        typeof entry.enabled !== "boolean" ||
        typeof entry.remoteTunnelPort !== "number" ||
        (entry.remoteStartCommand !== null &&
          typeof entry.remoteStartCommand !== "string") ||
        typeof entry.createdAt !== "number" ||
        typeof entry.updatedAt !== "number"
      ) {
        throw invalidState();
      }
      const storedHostId =
        typeof entry.hostId === "string" ? entry.hostId : undefined;
      if (raw.version === STATE_VERSION && storedHostId === undefined) {
        throw invalidState();
      }
      const hostId = storedHostId ?? (await resolveHostId(entry.alias));
      if (storedHostId === undefined) needsPersist = true;
      connections.push({
        id: entry.id,
        alias: entry.alias,
        hostId,
        enabled: entry.enabled,
        remoteTunnelPort: entry.remoteTunnelPort,
        remoteStartCommand: entry.remoteStartCommand,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
      });
    }
    return {
      state: { version: STATE_VERSION, connections },
      needsPersist,
    };
  }

  async function persistState(state: StoredState): Promise<void> {
    await mkdir(stateDir, { recursive: true });
    const temporaryPath = join(
      stateDir,
      `.state-${randomBytes(6).toString("hex")}.json`,
    );
    try {
      await writeFile(temporaryPath, `${JSON.stringify(state, null, 2)}\n`);
      await rename(temporaryPath, statePath);
    } catch (error) {
      await unlink(temporaryPath).catch(() => undefined);
      throw error;
    }
  }

  function enqueueStateOperation<T>(operation: () => Promise<T>): Promise<T> {
    const result = stateQueue.then(operation, operation);
    stateQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  function withState<T>(
    mutates: boolean,
    operation: (state: StoredState) => Promise<T> | T,
  ): Promise<T> {
    return enqueueStateOperation(async () => {
      const loaded = await loadState();
      const result = await operation(loaded.state);
      if (mutates || loaded.needsPersist) {
        await persistState(loaded.state);
      }
      return result;
    });
  }

  async function availableAliases(
    connections: readonly StoredSshConnection[],
  ): Promise<string[]> {
    const used = new Set(connections.map((connection) => connection.alias));
    return (await parseAliases()).filter((alias) => !used.has(alias));
  }

  async function parseAliases(): Promise<string[]> {
    return parseSshConfigHostAliases(await readSshConfig());
  }

  function toPublic(connection: StoredSshConnection): SshConnection {
    const live = runtime.get(connection.id);
    const recorded = statusById.get(connection.id);
    const status: SshConnectionStatus = !connection.enabled
      ? "disconnected"
      : recorded?.status === "error"
        ? "error"
        : live !== undefined
          ? "connected"
          : (recorded?.status ?? "connecting");
    return {
      id: connection.id,
      alias: connection.alias,
      hostId: connection.hostId,
      enabled: connection.enabled,
      remoteTunnelPort: connection.remoteTunnelPort,
      remoteStartCommand: connection.remoteStartCommand,
      status,
      statusDetail: recorded?.statusDetail ?? null,
      createdAt: connection.createdAt,
      updatedAt: connection.updatedAt,
    };
  }

  function findConnection(
    state: StoredState,
    connectionId: string,
  ): StoredSshConnection {
    const connection = state.connections.find(
      (entry) => entry.id === connectionId || entry.alias === connectionId,
    );
    if (connection === undefined) {
      throw new ApiError(
        404,
        "ssh_connection_not_found",
        "SSH connection not found",
      );
    }
    return connection;
  }

  async function stopChild(child: ChildProcess | null): Promise<void> {
    if (child === null) return;
    if (child.exitCode !== null || child.killed) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        resolve();
      }, 2_000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
      child.kill("SIGTERM");
    });
  }

  async function stopRuntime(connectionId: string): Promise<void> {
    const slot = runtime.get(connectionId);
    if (slot === undefined) return;
    runtime.delete(connectionId);
    await stopChild(slot.daemonProcess);
    await stopChild(slot.process);
  }

  async function cleanupStaleStart(
    connectionId: string,
    generation: number,
    process: ChildProcess,
    daemonProcess: ChildProcess | null,
  ): Promise<void> {
    const slot = runtime.get(connectionId);
    if (
      slot !== undefined &&
      slot.process === process &&
      !isCurrentStart(connectionId, generation)
    ) {
      runtime.delete(connectionId);
    }
    await stopChild(daemonProcess);
    await stopChild(process);
  }

  function scheduleReconnect(
    connection: StoredSshConnection,
    generation: number,
  ): void {
    if (!enabledIds.has(connection.id)) return;
    if (startGeneration.get(connection.id) !== generation) return;
    const attempt = (reconnectAttempt.get(connection.id) ?? 0) + 1;
    reconnectAttempt.set(connection.id, attempt);
    const timer = setTimeout(() => {
      reconnectTimers.delete(connection.id);
      if (startGeneration.get(connection.id) !== generation) return;
      if (!enabledIds.has(connection.id)) return;
      void startRuntime(connection).catch(() => undefined);
    }, reconnectDelayMs(attempt));
    reconnectTimers.set(connection.id, timer);
  }

  async function startRuntime(connection: StoredSshConnection): Promise<void> {
    clearReconnect(connection.id);
    const generation = bumpGeneration(connection.id);
    if (!isCurrentStart(connection.id, generation)) return;
    await stopRuntime(connection.id);
    if (!isCurrentStart(connection.id, generation)) return;
    statusById.set(connection.id, {
      status: "connecting",
      statusDetail: "ssh-tunnel",
    });
    const sshArgs = [
      "-N",
      "-o",
      "BatchMode=yes",
      "-o",
      "ExitOnForwardFailure=no",
      "-o",
      "ServerAliveInterval=30",
      "-o",
      "ServerAliveCountMax=3",
      "-R",
      `127.0.0.1:${connection.remoteTunnelPort}:127.0.0.1:${args.localServerPort}`,
      connection.alias,
    ];
    const child = spawnSsh(sshBinary, sshArgs, {
      stdio: ["ignore", "ignore", "pipe"],
    });
    runtime.set(connection.id, {
      process: child,
      daemonProcess: null,
      startedAt: now(),
    });
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer | string) => {
      stderr = `${stderr}${chunk.toString()}`.slice(-2_000);
      const refusedPorts = [
        ...stderr.matchAll(
          /remote port forwarding failed for listen port (\d+)(?=\s|$)/giu,
        ),
      ];
      if (
        refusedPorts.some(
          (match) => Number(match[1]) === connection.remoteTunnelPort,
        )
      ) {
        signedStarts
          .get(connection.id)
          ?.abort(new Error("SSH reverse forwarding failed"));
        child.kill("SIGTERM");
      }
    });
    child.once("exit", (code, signal) => {
      if (!isCurrentStart(connection.id, generation)) {
        return;
      }
      signedStarts
        .get(connection.id)
        ?.abort(new Error("SSH tunnel disconnected"));
      const disconnected = runtime.get(connection.id);
      runtime.delete(connection.id);
      if (!enabledIds.has(connection.id)) {
        statusById.set(connection.id, {
          status: "disconnected",
          statusDetail: null,
        });
        return;
      }
      const detail =
        code === 0 && stderr.trim() === ""
          ? null
          : sanitizeStatusDetail(
              stderr.trim() ||
                `SSH exited${signal !== null ? ` (${signal})` : ""}.`,
            );
      statusById.set(connection.id, {
        status: "error",
        statusDetail: detail,
      });
      args.logger?.warn(
        { connectionId: connection.id, alias: connection.alias },
        "SSH connection process exited",
      );
      void stopChild(disconnected?.daemonProcess ?? null).finally(() => {
        scheduleReconnect(connection, generation);
      });
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (
          isCurrentStart(connection.id, generation) &&
          runtime.get(connection.id)?.process === child
        ) {
          reconnectAttempt.set(connection.id, 0);
          reconnectAttempt.delete(`daemon:${connection.id}`);
          const recorded = statusById.get(connection.id);
          statusById.set(connection.id, {
            status: "connected",
            statusDetail: hostIsConnected(connection.hostId)
              ? null
              : (recorded?.statusDetail ?? "ssh-tunnel"),
          });
          resolve();
          return;
        }
        resolve();
      }, connectConfirmMs);
      child.once("error", (error) => {
        clearTimeout(timer);
        if (!isCurrentStart(connection.id, generation)) {
          resolve();
          return;
        }
        runtime.delete(connection.id);
        statusById.set(connection.id, {
          status: "error",
          statusDetail: sanitizeStatusDetail(error.message),
        });
        reject(
          new ApiError(
            500,
            "ssh_connection_failed",
            "Failed to start SSH connection.",
          ),
        );
      });
      child.once("exit", () => {
        clearTimeout(timer);
        if (!isCurrentStart(connection.id, generation)) {
          resolve();
          return;
        }
        if (runtime.get(connection.id)?.process !== child) {
          reject(
            new ApiError(
              500,
              "ssh_connection_failed",
              "Failed to start SSH connection.",
            ),
          );
        }
      });
    });
    if (!isCurrentStart(connection.id, generation)) {
      await cleanupStaleStart(connection.id, generation, child, null);
      return;
    }
    if (await waitForConnectedHost(connection.hostId)) {
      if (!isCurrentStart(connection.id, generation)) {
        await cleanupStaleStart(connection.id, generation, child, null);
      }
      return;
    }
    if (!isCurrentStart(connection.id, generation)) {
      await cleanupStaleStart(connection.id, generation, child, null);
      return;
    }
    let daemonProcess: ChildProcess | null = null;
    try {
      daemonProcess = await startRemoteDaemon(connection, generation);
    } catch (error) {
      args.logger?.warn(
        {
          connectionId: connection.id,
          alias: connection.alias,
          error: error instanceof Error ? error.message : String(error),
        },
        "Could not start remote host daemon",
      );
      if (isCurrentStart(connection.id, generation)) {
        statusById.set(connection.id, {
          status: "error",
          statusDetail: sanitizeStatusDetail(
            error instanceof Error ? error.message : "Host installation failed",
          ),
        });
        return;
      }
    }
    if (!isCurrentStart(connection.id, generation)) {
      await cleanupStaleStart(connection.id, generation, child, daemonProcess);
      return;
    }
    const slot = runtime.get(connection.id);
    if (slot?.process === child) {
      slot.daemonProcess = daemonProcess;
    } else {
      await cleanupStaleStart(connection.id, generation, child, daemonProcess);
      return;
    }
    watchRemoteDaemon(connection, daemonProcess, generation);
    void waitForHostOnline(connection, generation);
  }

  async function waitForHostOnline(
    connection: StoredSshConnection,
    generation: number,
  ): Promise<void> {
    while (
      isCurrentStart(connection.id, generation) &&
      enabledIds.has(connection.id)
    ) {
      if (hostIsConnected(connection.hostId)) {
        const recorded = statusById.get(connection.id);
        if (recorded?.status !== "error") {
          statusById.set(connection.id, {
            status: recorded?.status ?? "connected",
            statusDetail: null,
          });
        }
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }

  function hostIsConnected(hostId: string): boolean {
    return args.isHostConnected?.(hostId) === true;
  }

  async function waitForConnectedHost(hostId: string): Promise<boolean> {
    if (hostIsConnected(hostId)) return true;
    if (args.isHostConnected === undefined || hostConnectedWaitMs <= 0) {
      return false;
    }
    const deadline = now() + hostConnectedWaitMs;
    while (now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (hostIsConnected(hostId)) return true;
    }
    return hostIsConnected(hostId);
  }

  function attachDaemonStderr(
    connection: StoredSshConnection,
    child: ChildProcess,
  ): () => string {
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer | string) => {
      const text = chunk.toString();
      stderr = `${stderr}${text}`.slice(-2_000);
      ENGINE_PROGRESS_PATTERN.lastIndex = 0;
      let match = ENGINE_PROGRESS_PATTERN.exec(text);
      while (match !== null) {
        const stage = match[1];
        if (stage !== undefined && ENGINE_PROGRESS_STAGES.has(stage)) {
          const recorded = statusById.get(connection.id);
          if (recorded?.status !== "error") {
            statusById.set(connection.id, {
              status: "connecting",
              statusDetail: stage,
            });
          }
        }
        match = ENGINE_PROGRESS_PATTERN.exec(text);
      }
    });
    return () => stderr.trim();
  }

  function watchRemoteDaemon(
    connection: StoredSshConnection,
    daemonProcess: ChildProcess | null,
    daemonGeneration: number,
  ): void {
    if (daemonProcess === null) return;
    const readStderr = attachDaemonStderr(connection, daemonProcess);
    daemonProcess.once("exit", (code, signal) => {
      if (startGeneration.get(connection.id) !== daemonGeneration) return;
      if (!enabledIds.has(connection.id)) return;
      if (!runtime.has(connection.id)) return;
      if (hostIsConnected(connection.hostId)) {
        args.logger?.warn(
          { connectionId: connection.id, alias: connection.alias },
          "Remote host daemon SSH session exited; the Host is still connected",
        );
        return;
      }
      const detail = sanitizeStatusDetail(
        readStderr() ||
          `Remote host daemon exited${signal !== null ? ` (${signal})` : code !== null ? ` (${code})` : ""}.`,
      );
      args.logger?.warn(
        {
          connectionId: connection.id,
          alias: connection.alias,
          statusDetail: detail,
        },
        "Remote host daemon exited; starting it again",
      );
      scheduleDaemonRestart(connection, daemonGeneration);
    });
  }

  function scheduleDaemonRestart(
    connection: StoredSshConnection,
    daemonGeneration: number,
  ): void {
    const attempt = (reconnectAttempt.get(`daemon:${connection.id}`) ?? 0) + 1;
    reconnectAttempt.set(`daemon:${connection.id}`, attempt);
    setTimeout(() => {
      if (startGeneration.get(connection.id) !== daemonGeneration) return;
      if (!enabledIds.has(connection.id)) return;
      if (!runtime.has(connection.id)) return;
      if (hostIsConnected(connection.hostId)) return;
      void startRemoteDaemon(connection, daemonGeneration)
        .then((next) => {
          if (!isCurrentStart(connection.id, daemonGeneration)) {
            return stopChild(next);
          }
          const live = runtime.get(connection.id);
          if (live !== undefined) {
            live.daemonProcess = next;
          } else {
            return stopChild(next);
          }
          watchRemoteDaemon(connection, next, daemonGeneration);
        })
        .catch((error) => {
          args.logger?.warn(
            {
              connectionId: connection.id,
              alias: connection.alias,
              error: error instanceof Error ? error.message : String(error),
            },
            "Could not restart remote host daemon",
          );
        });
    }, reconnectDelayMs(attempt));
  }

  async function startRemoteDaemon(
    connection: StoredSshConnection,
    generation: number,
  ): Promise<ChildProcess | null> {
    if (
      !isCurrentStart(connection.id, generation) ||
      !runtime.has(connection.id)
    )
      return null;
    if (connection.remoteStartCommand !== null) {
      return spawnSsh(
        sshBinary,
        [
          "-o",
          "BatchMode=yes",
          "-o",
          "ClearAllForwardings=yes",
          connection.alias,
          "--",
          "sh",
          "-lc",
          connection.remoteStartCommand,
        ],
        { stdio: ["ignore", "ignore", "pipe"] },
      );
    }
    if (!args.issueEnrollKey) {
      return null;
    }
    const issued = await args.issueEnrollKey(connection.hostId);
    if (
      !isCurrentStart(connection.id, generation) ||
      !runtime.has(connection.id)
    )
      return null;
    if (args.startSignedHost !== undefined) {
      const controller = new AbortController();
      signedStarts.set(connection.id, controller);
      try {
        const child = await args.startSignedHost({
          alias: connection.alias,
          hostId: connection.hostId,
          enrollKey: issued.enrollKey,
          remoteTunnelPort: connection.remoteTunnelPort,
          signal: controller.signal,
          isHostConnected: () => hostIsConnected(connection.hostId),
        });
        if (!isCurrentStart(connection.id, generation)) {
          await stopChild(child);
          return null;
        }
        return child;
      } finally {
        if (signedStarts.get(connection.id) === controller)
          signedStarts.delete(connection.id);
      }
    }
    return spawnSsh(
      sshBinary,
      buildSshRemoteDaemonArgs({
        alias: connection.alias,
        hostId: connection.hostId,
        enrollKey: issued.enrollKey,
        remoteTunnelPort: connection.remoteTunnelPort,
      }),
      { stdio: ["ignore", "ignore", "pipe"] },
    );
  }

  return {
    async list() {
      const state = await withState(false, (current) => current);
      return {
        connections: state.connections.map(toPublic),
        availableAliases: await availableAliases(state.connections),
      };
    },

    async create(input) {
      const alias = input.alias.trim();
      if (!isSshConfigHostAlias(alias) || alias.length > SSH_ALIAS_MAX) {
        throw new ApiError(400, "invalid_request", "Unknown SSH host alias.");
      }
      const aliases = await parseAliases();
      if (!aliases.includes(alias)) {
        throw new ApiError(400, "invalid_request", "Unknown SSH host alias.");
      }
      const connection = await withState(true, async (state) => {
        if (state.connections.some((entry) => entry.alias === alias)) {
          throw new ApiError(
            409,
            "ssh_connection_exists",
            "SSH host is already added.",
          );
        }
        const timestamp = now();
        const hostId = await resolveHostId(alias);
        const created: StoredSshConnection = {
          id: createConnectionId(),
          alias,
          hostId,
          enabled: false,
          remoteTunnelPort:
            input.remoteTunnelPort ?? allocateSshRemoteTunnelPort(hostId),
          remoteStartCommand:
            input.remoteStartCommand === undefined
              ? null
              : input.remoteStartCommand,
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        state.connections.push(created);
        return created;
      });
      setEnabled(connection.id, false);
      statusById.set(connection.id, {
        status: "disconnected",
        statusDetail: null,
      });
      return toPublic(connection);
    },

    async update(connectionId, input) {
      const connection = await withState(true, (state) => {
        const current = findConnection(state, connectionId);
        if (input.remoteTunnelPort !== undefined) {
          current.remoteTunnelPort = input.remoteTunnelPort;
        }
        if (input.remoteStartCommand !== undefined) {
          if (
            input.remoteStartCommand !== null &&
            input.remoteStartCommand.length > START_COMMAND_MAX
          ) {
            throw new ApiError(
              400,
              "invalid_request",
              "Start command is too long.",
            );
          }
          current.remoteStartCommand = input.remoteStartCommand;
        }
        if (input.enabled !== undefined) {
          current.enabled = input.enabled;
        }
        current.updatedAt = now();
        return { ...current };
      });
      setEnabled(connection.id, connection.enabled);
      if (connection.enabled) {
        statusById.set(connection.id, {
          status: "connecting",
          statusDetail: "ssh-tunnel",
        });
        void startRuntime(connection).catch((error) => {
          args.logger?.warn(
            {
              connectionId: connection.id,
              alias: connection.alias,
              error: error instanceof Error ? error.message : String(error),
            },
            "Failed to start SSH runtime",
          );
        });
      } else {
        cancelRuntime(connection.id);
        await stopRuntime(connection.id);
        statusById.set(connection.id, {
          status: "disconnected",
          statusDetail: null,
        });
      }
      return toPublic(connection);
    },

    async restart(connectionId) {
      const connection = await withState(true, (state) => {
        const current = findConnection(state, connectionId);
        current.enabled = true;
        current.updatedAt = now();
        return { ...current };
      });
      setEnabled(connection.id, true);
      reconnectAttempt.set(connection.id, 0);
      statusById.set(connection.id, {
        status: "connecting",
        statusDetail: "ssh-tunnel",
      });
      void startRuntime(connection).catch((error) => {
        args.logger?.warn(
          {
            connectionId: connection.id,
            alias: connection.alias,
            error: error instanceof Error ? error.message : String(error),
          },
          "Failed to restart SSH runtime",
        );
      });
      return toPublic(connection);
    },

    async remove(connectionId) {
      const connection = await withState(true, (state) => {
        const current = findConnection(state, connectionId);
        state.connections = state.connections.filter(
          (entry) => entry.id !== current.id,
        );
        return current;
      });
      setEnabled(connection.id, false);
      cancelRuntime(connection.id);
      await stopRuntime(connection.id);
      statusById.delete(connection.id);
    },

    async removeByHostId(hostId) {
      const connection = await withState(true, (state) => {
        const current = state.connections.find(
          (entry) => entry.hostId === hostId,
        );
        if (current === undefined) return undefined;
        state.connections = state.connections.filter(
          (entry) => entry.id !== current.id,
        );
        return current;
      });
      if (connection === undefined) return;
      setEnabled(connection.id, false);
      cancelRuntime(connection.id);
      await stopRuntime(connection.id);
      statusById.delete(connection.id);
    },

    async restoreEnabled() {
      const state = await withState(false, (current) => current);
      for (const connection of state.connections.filter(
        (entry) => entry.enabled,
      )) {
        setEnabled(connection.id, true);
        try {
          await startRuntime(connection);
        } catch {
          args.logger?.warn(
            { connectionId: connection.id, alias: connection.alias },
            "Could not restore SSH connection",
          );
        }
      }
    },

    async stopAll() {
      const ids = new Set([...runtime.keys(), ...enabledIds]);
      await Promise.all(
        [...ids].map(async (connectionId) => {
          setEnabled(connectionId, false);
          cancelRuntime(connectionId);
          await stopRuntime(connectionId);
        }),
      );
    },
  };
}
