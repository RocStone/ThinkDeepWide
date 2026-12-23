import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import { isSshConfigHostAlias } from "../ssh-connections/ssh-config.js";

export interface HostBundleUpload {
  alias: string;
  bundlePath: string;
  bootstrapPath: string;
  channelPath: string;
  manifestPath: string;
  signal?: AbortSignal;
}

export interface HostBootstrapStageInput {
  alias: string;
  bootstrapPath: string;
  signal?: AbortSignal;
}

export interface HostBundlePayload {
  bundlePath: string;
  channelPath: string;
  manifestPath: string;
  signal?: AbortSignal;
}

export interface StagedHostBundle {
  directory: string;
  bundle: string;
  bootstrap: string;
  channel: string;
  manifest: string;
  cleanup(): Promise<void>;
}

export interface StagedHostBootstrap {
  directory: string;
  bootstrap: string;
  uploadPayload(input: HostBundlePayload): Promise<StagedHostBundle>;
  cleanup(): Promise<void>;
}

export interface HostBundleTransferOptions {
  spawn?: typeof spawn;
  sftpBinary?: string;
  timeoutMs?: number;
}

const remoteRoot = ".thinkdeepwide-machines/.install-staging";
const maximumOutput = 16 * 1024;

export function quoteSftpPath(path: string): string {
  if (!path || /[\0\r\n]/.test(path)) throw new Error("Invalid SFTP path");
  return `"${path.replace(/[\\"\[\]*?]/g, "\\$&")}"`;
}

function localPath(path: string): string {
  if (!isAbsolute(path))
    throw new Error("SFTP upload requires an absolute local path");
  return quoteSftpPath(path);
}

export class HostBundleTransfer {
  private readonly spawn: typeof spawn;
  private readonly binary: string;
  private readonly timeoutMs: number;

  constructor(options: HostBundleTransferOptions = {}) {
    this.spawn = options.spawn ?? spawn;
    this.binary = options.sftpBinary ?? "sftp";
    this.timeoutMs = options.timeoutMs ?? 30 * 60 * 1000;
    if (
      !Number.isSafeInteger(this.timeoutMs) ||
      this.timeoutMs < 1 ||
      this.timeoutMs > 2 * 60 * 60 * 1000
    )
      throw new Error("Invalid SFTP transfer timeout");
  }

  async upload(input: HostBundleUpload): Promise<StagedHostBundle> {
    validateAlias(input.alias);
    input.signal?.throwIfAborted();
    [input.bundlePath, input.channelPath, input.manifestPath].map(localPath);
    const staged = await this.stageBootstrap({
      alias: input.alias,
      bootstrapPath: input.bootstrapPath,
      signal: input.signal,
    });
    return staged.uploadPayload({
      bundlePath: input.bundlePath,
      channelPath: input.channelPath,
      manifestPath: input.manifestPath,
      signal: input.signal,
    });
  }

  async stageBootstrap(
    input: HostBootstrapStageInput,
  ): Promise<StagedHostBootstrap> {
    validateAlias(input.alias);
    input.signal?.throwIfAborted();
    const bootstrapPath = localPath(input.bootstrapPath);
    const directory = `${remoteRoot}/${randomUUID()}`;
    const target: RemoteHostBundle = {
      directory,
      bundle: `${directory}/host.tar.gz`,
      bootstrap: `${directory}/bootstrap`,
      channel: `${directory}/channel.jws`,
      manifest: `${directory}/manifest.jws`,
    };
    const staged = this.createStagedBootstrap(input.alias, target);
    try {
      await this.batch(
        input.alias,
        [
          '-mkdir ".thinkdeepwide-machines"',
          `-mkdir ${quoteSftpPath(remoteRoot)}`,
          `mkdir ${quoteSftpPath(directory)}`,
          `chmod 700 ${quoteSftpPath(directory)}`,
          `put ${bootstrapPath} ${quoteSftpPath(target.bootstrap)}`,
          `chmod 700 ${quoteSftpPath(target.bootstrap)}`,
        ],
        input.signal,
      );
      return staged;
    } catch (error) {
      try {
        await staged.cleanup();
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          `Host bootstrap staging failed; cleanup was not confirmed for ${directory}`,
        );
      }
      throw transferError("Host bootstrap staging", error, directory);
    }
  }

  private createStagedBootstrap(
    alias: string,
    target: RemoteHostBundle,
  ): StagedHostBootstrap {
    let payloadStarted = false;
    let payloadFinished = false;
    let cleanupRequested = false;
    let payloadPromise: Promise<StagedHostBundle> | null = null;
    let cleanupPromise: Promise<void> | null = null;
    let remoteCleanupPromise: Promise<void> | null = null;

    const cleanupRemote = (): Promise<void> => {
      if (remoteCleanupPromise !== null) return remoteCleanupPromise;
      remoteCleanupPromise = this.batch(alias, cleanupCommands(target));
      return remoteCleanupPromise;
    };

    const cleanup = (): Promise<void> => {
      if (cleanupPromise !== null) return cleanupPromise;
      cleanupRequested = true;
      if (payloadPromise !== null && !payloadFinished) {
        cleanupPromise = payloadPromise.then(
          () => cleanupRemote(),
          () => cleanupRemote(),
        );
      } else {
        cleanupPromise = cleanupRemote();
      }
      return cleanupPromise;
    };

    const uploadPayload = (
      input: HostBundlePayload,
    ): Promise<StagedHostBundle> => {
      if (cleanupRequested) {
        return Promise.reject(
          new Error(
            `Host bootstrap staging was already cleaned for ${target.directory}`,
          ),
        );
      }
      if (payloadStarted) {
        return Promise.reject(
          new Error(
            `Host bootstrap payload was already used for ${target.directory}`,
          ),
        );
      }
      payloadStarted = true;
      const operation = (async (): Promise<StagedHostBundle> => {
        input.signal?.throwIfAborted();
        const paths = [
          input.bundlePath,
          input.channelPath,
          input.manifestPath,
        ].map(localPath);
        await this.batch(
          alias,
          paths.map(
            (path, index) =>
              `put ${path} ${quoteSftpPath(payloadRemotePath(target, index))}`,
          ),
          input.signal,
        );
        return { ...target, cleanup };
      })();
      payloadPromise = operation
        .catch(async (error) => {
          try {
            await cleanupRemote();
          } catch (cleanupError) {
            throw new AggregateError(
              [error, cleanupError],
              `Host payload upload failed; cleanup was not confirmed for ${target.directory}`,
            );
          }
          throw transferError("Host payload upload", error, target.directory);
        })
        .finally(() => {
          payloadFinished = true;
        });
      return payloadPromise;
    };

    return Object.freeze({
      directory: target.directory,
      bootstrap: target.bootstrap,
      uploadPayload,
      cleanup,
    });
  }

  private batch(
    alias: string,
    commands: string[],
    signal?: AbortSignal,
  ): Promise<void> {
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
      let child: ChildProcess;
      try {
        child = this.spawn(
          this.binary,
          [
            "-b",
            "-",
            "-o",
            "BatchMode=yes",
            "-o",
            "ConnectTimeout=15",
            "-o",
            "ServerAliveInterval=15",
            "-o",
            "ServerAliveCountMax=4",
            "--",
            alias,
          ],
          { stdio: ["pipe", "pipe", "pipe"] },
        );
      } catch (error) {
        reject(error);
        return;
      }
      let output = "";
      let interruption: unknown;
      let forceKill: ReturnType<typeof setTimeout> | undefined;
      const stop = (reason: unknown) => {
        interruption = reason;
        child.kill("SIGTERM");
        forceKill ??= setTimeout(() => child.kill("SIGKILL"), 2000);
        forceKill.unref();
      };
      const abort = () =>
        stop(signal?.reason ?? new Error("SFTP upload cancelled"));
      signal?.addEventListener("abort", abort, { once: true });
      const timeout = setTimeout(
        () => stop(new Error("SFTP transfer timed out")),
        this.timeoutMs,
      );
      timeout.unref();
      const dispose = () => {
        clearTimeout(timeout);
        if (forceKill !== undefined) clearTimeout(forceKill);
        signal?.removeEventListener("abort", abort);
      };
      const collect = (data: Buffer | string) => {
        output = `${output}${data.toString()}`.slice(-maximumOutput);
      };
      child.stdout?.on("data", collect);
      child.stderr?.on("data", collect);
      child.once("error", (error) => {
        dispose();
        reject(error);
      });
      child.once("close", (code) => {
        dispose();
        if (interruption !== undefined) reject(interruption);
        else if (code !== 0)
          reject(
            new Error(
              `SFTP transfer failed (${code ?? "signal"}): ${output.trim()}`,
            ),
          );
        else resolve();
      });
      child.stdin?.on("error", (error) => stop(error));
      child.stdin?.end(`${commands.join("\n")}\n`);
      if (signal?.aborted) abort();
    });
  }
}

interface RemoteHostBundle {
  directory: string;
  bundle: string;
  bootstrap: string;
  channel: string;
  manifest: string;
}

function validateAlias(alias: string): void {
  if (!isSshConfigHostAlias(alias) || alias.startsWith("-"))
    throw new Error("Invalid SSH host alias");
}

function payloadRemotePath(target: RemoteHostBundle, index: number): string {
  if (index === 0) return target.bundle;
  if (index === 1) return target.channel;
  if (index === 2) return target.manifest;
  throw new Error("Invalid Host bundle payload path");
}

function cleanupCommands(target: RemoteHostBundle): string[] {
  return [target.bundle, target.bootstrap, target.channel, target.manifest]
    .map((file) => `-rm ${quoteSftpPath(file)}`)
    .concat(`-rmdir ${quoteSftpPath(target.directory)}`);
}

function transferError(
  operation: string,
  error: unknown,
  directory: string,
): Error {
  const detail = error instanceof Error ? error.message : String(error);
  return new Error(`${operation} failed for ${directory}: ${detail}`, {
    cause: error,
  });
}
