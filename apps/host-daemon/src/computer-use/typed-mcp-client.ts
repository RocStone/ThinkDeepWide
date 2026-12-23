import { pathToFileURL } from "node:url";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import {
  COMPUTER_USE_SCROLL_PAGES,
  type ComputerUseActionProposal,
  type ComputerUseFailureCode,
} from "@bb/domain";
import {
  sanitizeInheritedChildProcessEnv,
  spawnPortablePipedProcess,
} from "@bb/process-utils";

const STDERR_MAX_BYTES = 16 * 1024;
const TERMINATION_TIMEOUT_MS = 1_000;

export interface TypedMcpLaunchSpec {
  clientPath: string;
  codexHome: string;
  launcherPath: string;
  nodeModulesPath: string;
  nodePath: string;
  nodeReplPath: string;
  sandboxCwd: string;
  servicePath: string;
}

export interface TypedMcpChildProcess {
  stdin: Writable;
  stdout: Readable;
  stderr: Readable;
  kill(signal: NodeJS.Signals): boolean;
  on(event: "error", listener: (error: Error) => void): void;
  once(
    event: "exit",
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): void;
}

export interface TypedMcpProcessSpawner {
  spawn(args: {
    args: string[];
    command: string;
    cwd: string;
    env?: NodeJS.ProcessEnv;
  }): TypedMcpChildProcess;
}

export interface ExecuteTypedMcpComputerUseActionArgs {
  approvedProposal: ComputerUseActionProposal;
  launch: TypedMcpLaunchSpec;
  providerThreadId: string;
  providerToolCallId: string;
  providerTurnId: string;
  signal?: AbortSignal;
  now?: () => number;
  processSpawner?: TypedMcpProcessSpawner;
  terminationTimeoutMs?: number;
}

export type TypedMcpComputerUseActionResult =
  | {
      outcome: "verified";
      verifiedAt: number;
      verificationSummary: string;
    }
  | {
      outcome: "not-executed";
      checkedAt: number;
      failureCode: ComputerUseFailureCode;
      failureMessage: string;
    }
  | {
      outcome: "unknown-effect";
      failedAt: number;
      failureCode: "unknown-effect";
      failureMessage: string;
    };

interface TypedMcpApp {
  id: string;
}

interface TypedMcpAppState {
  app: string;
  text: string;
}

interface PendingRequest {
  computerUseApp: string | null;
  reject: (reason: Error) => void;
  resolve: (result: unknown) => void;
  toolName: string;
}

interface ComputerUseTurnIdentity {
  providerThreadId: string;
  providerToolCallId: string;
  providerTurnId: string;
  workspacePath: string;
}

function computerUseRequestMeta(
  identity: ComputerUseTurnIdentity,
): Record<string, unknown> {
  return {
    "x-codex-turn-metadata": {
      call_id: identity.providerToolCallId,
      item_id: identity.providerToolCallId,
      session_id: identity.providerThreadId,
      thread_id: identity.providerThreadId,
      thread_source: "user",
      turn_id: identity.providerTurnId,
      workspace_kind: "project",
      workspaces: { [identity.workspacePath]: {} },
    },
  };
}

class TypedMcpRequestError extends Error {
  constructor(
    message: string,
    readonly failureCode: ComputerUseFailureCode,
  ) {
    super(message);
  }
}

function defaultProcessSpawner(): TypedMcpProcessSpawner {
  return {
    spawn(args) {
      return spawnPortablePipedProcess(args);
    },
  };
}

function fixedSkyBootstrap(): string {
  return 'globalThis.__bbComputerUseSky ??= (await import("@oai/sky")).sky;';
}

function fixedListAppsCode(): string {
  return `${fixedSkyBootstrap()}\nvar __bbComputerUseApps = await globalThis.__bbComputerUseSky.list_apps();\nnodeRepl.write(JSON.stringify(__bbComputerUseApps));`;
}

function fixedGetAppStateCode(app: string): string {
  const encodedApp = JSON.stringify(app);
  return `${fixedSkyBootstrap()}\nvar __bbComputerUseState = await globalThis.__bbComputerUseSky.get_app_state({app:${encodedApp},disableDiff:true});\nnodeRepl.write(JSON.stringify({app:${encodedApp},text:__bbComputerUseState.text}));`;
}

function fixedScrollCode(args: {
  app: string;
  direction: ComputerUseActionProposal["direction"];
  elementIndex: string;
}): string {
  return `${fixedSkyBootstrap()}\nawait globalThis.__bbComputerUseSky.scroll({app:${JSON.stringify(args.app)},element_index:Number(${JSON.stringify(args.elementIndex)}),direction:${JSON.stringify(args.direction)},pages:${COMPUTER_USE_SCROLL_PAGES}});\nnodeRepl.write(JSON.stringify({ok:true}));`;
}

function boundedMessage(value: string): string {
  const compact = value.replaceAll(/\s+/gu, " ").trim();
  return compact.length <= 500 ? compact : `${compact.slice(0, 497)}...`;
}

function record(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return Object.fromEntries(Object.entries(value));
}

function stringField(
  value: Record<string, unknown>,
  field: string,
): string | null {
  const candidate = value[field];
  return typeof candidate === "string" && candidate.length > 0
    ? candidate
    : null;
}

function numericId(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value)
    ? value
    : null;
}

function requestId(value: unknown): number | string | null {
  if (typeof value === "string" && value.length > 0) return value;
  return numericId(value);
}

function errorText(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return "Unknown typed MCP error";
  }
}

function classifyTypedMcpError(message: string): ComputerUseFailureCode {
  const normalized = message.toLowerCase();
  if (
    normalized.includes("permissionspending") ||
    normalized.includes("-10014")
  ) {
    return "permission-required";
  }
  if (
    normalized.includes("permissionsnotgranted") ||
    normalized.includes("appnotallowed") ||
    normalized.includes("permission denied") ||
    normalized.includes("-10009") ||
    normalized.includes("-10006")
  ) {
    return "permission-denied";
  }
  if (normalized.includes("screenlocked") || normalized.includes("-10020")) {
    return "screen-locked";
  }
  if (
    normalized.includes("ambiguousapp") ||
    normalized.includes("invalidapp") ||
    normalized.includes("runningapplicationnotfound") ||
    normalized.includes("-10018") ||
    normalized.includes("-10010") ||
    normalized.includes("-10007")
  ) {
    return "target-resolution-failed";
  }
  if (
    normalized.includes("userintervened") ||
    normalized.includes("userstoppedsession") ||
    normalized.includes("turnended") ||
    normalized.includes("noactivesession") ||
    normalized.includes("-10016") ||
    normalized.includes("-10012")
  ) {
    return "user-intervened";
  }
  if (
    normalized.includes("sender process is not authenticated") ||
    normalized.includes("incompatibleclientversion") ||
    normalized.includes("couldnotfindserviceapp") ||
    normalized.includes("-10000") ||
    normalized.includes("-10013")
  ) {
    return "driver-failed";
  }
  return "driver-failed";
}

function parseToolResult(result: unknown, toolName: string): unknown {
  const resultRecord = record(result);
  if (resultRecord === null) {
    throw new TypedMcpRequestError(
      `${toolName} returned an invalid MCP result.`,
      "driver-failed",
    );
  }
  if (resultRecord.isError === true) {
    const content = resultRecord.content;
    throw new TypedMcpRequestError(
      boundedMessage(`${toolName} failed: ${errorText(content)}`),
      classifyTypedMcpError(errorText(content)),
    );
  }
  const content = resultRecord.content;
  if (!Array.isArray(content)) {
    if (resultRecord.structuredContent !== undefined) {
      return resultRecord.structuredContent;
    }
    throw new TypedMcpRequestError(
      `${toolName} did not return structured content.`,
      "driver-failed",
    );
  }
  const textParts = content.flatMap((part) => {
    const contentPart = record(part);
    const text = contentPart === null ? null : stringField(contentPart, "text");
    return text === null ? [] : [text];
  });
  if (textParts.length !== 1) {
    throw new TypedMcpRequestError(
      `${toolName} did not return exactly one JSON text payload.`,
      "driver-failed",
    );
  }
  try {
    return JSON.parse(textParts[0]);
  } catch {
    return textParts[0];
  }
}

function parseApps(result: unknown): TypedMcpApp[] {
  const value = parseToolResult(result, "list_apps");
  if (typeof value === "string") {
    const lines = value
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const parsed = lines.flatMap((line) => {
      const match = line.match(/ — ([^\s\[\]]+)(?: \[[^\]]*\])?$/u);
      return match?.[1] === undefined ? [] : [{ id: match[1] }];
    });
    if (parsed.length === 0 || parsed.length !== lines.length) {
      throw new TypedMcpRequestError(
        "list_apps returned an invalid app list.",
        "driver-failed",
      );
    }
    return parsed;
  }
  const apps = Array.isArray(value) ? value : record(value)?.apps;
  if (!Array.isArray(apps)) {
    throw new TypedMcpRequestError(
      "list_apps returned an invalid app list.",
      "driver-failed",
    );
  }
  const parsed = apps.flatMap((candidate) => {
    const app = record(candidate);
    const id = app === null ? null : stringField(app, "id");
    return id === null ? [] : [{ id }];
  });
  if (parsed.length !== apps.length) {
    throw new TypedMcpRequestError(
      "list_apps returned an app without a canonical id.",
      "driver-failed",
    );
  }
  return parsed;
}

function parseAppState(result: unknown): TypedMcpAppState {
  const parsed = parseToolResult(result, "get_app_state");
  if (typeof parsed === "string") {
    const bundleId = parsed.match(/\(bundleID ([^,\s)]+)(?:,|\))/u)?.[1];
    if (bundleId === undefined) {
      throw new TypedMcpRequestError(
        "get_app_state returned an invalid application state.",
        "driver-failed",
      );
    }
    return { app: bundleId, text: parsed };
  }
  const value = record(parsed);
  const app = value === null ? null : stringField(value, "app");
  const text = value === null ? null : stringField(value, "text");
  if (app === null || text === null) {
    throw new TypedMcpRequestError(
      "get_app_state returned an invalid application state.",
      "driver-failed",
    );
  }
  return { app, text };
}

function resolveVerifiedScrollableElementIndex(
  text: string,
  expectedElementText: string,
): string | null {
  const matches = text.split(/\r?\n/u).flatMap((line) => {
    if (
      !line.includes(expectedElementText) ||
      !/(?:\bscroll area\b|\bscroll bar\b)/iu.test(line)
    ) {
      return [];
    }
    const index = line.match(
      /^\s*(?:\[\s*([^\]\s]+)\s*\]|([^\s]+)(?=\s)|(?:element[_ ]?index|index)\s*[:=]\s*([^\s]+))/iu,
    );
    const value = index?.[1] ?? index?.[2] ?? index?.[3];
    return value === undefined ? [] : [value];
  });
  return matches.length === 1 ? matches[0] : null;
}

function isEmptyElicitationSchema(value: unknown): boolean {
  const schema = record(value);
  if (schema === null || schema.type !== "object") return false;
  const properties = schema.properties;
  const propertiesRecord = record(properties);
  return (
    properties === undefined ||
    (propertiesRecord !== null && Object.keys(propertiesRecord).length === 0)
  );
}

function isElicitationRequest(message: Record<string, unknown>): boolean {
  return (
    message.method === "elicitation/create" && requestId(message.id) !== null
  );
}

class TypedMcpConnection {
  private actionDispatched = false;
  private closed = false;
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private stderr = "";

  constructor(
    private readonly child: TypedMcpChildProcess,
    private readonly terminationTimeoutMs: number,
    private readonly approvedApp: string,
    private readonly requestMeta: Record<string, unknown>,
  ) {
    const stdout = createInterface({ input: child.stdout });
    stdout.on("line", (line) => this.handleStdoutLine(line));
    child.stderr.on("data", (chunk: Buffer | string) => {
      const text = chunk.toString();
      this.stderr = `${this.stderr}${text}`.slice(-STDERR_MAX_BYTES);
    });
    child.on("error", (error) => this.failPending(error));
    child.once("exit", (code, signal) => {
      this.failPending(
        new TypedMcpRequestError(
          boundedMessage(
            `Typed Computer Use MCP exited (${code === null ? "no code" : String(code)}, ${signal ?? "no signal"}). ${this.stderr}`,
          ),
          "driver-failed",
        ),
      );
    });
  }

  async initialize(): Promise<void> {
    await this.request("initialize", {
      capabilities: { elicitation: { form: {} } },
      clientInfo: { name: "bb-host-daemon", version: "0" },
      protocolVersion: "2025-11-25",
    });
    this.notify("notifications/initialized", {});
  }

  async listApps(): Promise<TypedMcpApp[]> {
    return parseApps(
      await this.request(
        "tools/call",
        {
          _meta: this.requestMeta,
          arguments: {
            code: fixedListAppsCode(),
            title: "List approved Computer Use apps",
          },
          name: "js",
        },
        { toolName: "list_apps" },
      ),
    );
  }

  async getAppState(app: string): Promise<TypedMcpAppState> {
    return parseAppState(
      await this.request(
        "tools/call",
        {
          _meta: this.requestMeta,
          arguments: {
            code: fixedGetAppStateCode(app),
            title: "Inspect approved Computer Use target",
          },
          name: "js",
        },
        { computerUseApp: app, toolName: "get_app_state" },
      ),
    );
  }

  async scroll(args: {
    app: string;
    direction: ComputerUseActionProposal["direction"];
    elementIndex: string;
  }): Promise<void> {
    this.actionDispatched = true;
    parseToolResult(
      await this.request(
        "tools/call",
        {
          _meta: this.requestMeta,
          arguments: {
            code: fixedScrollCode(args),
            title: "Perform approved Computer Use scroll",
          },
          name: "js",
        },
        { computerUseApp: args.app, toolName: "scroll" },
      ),
      "scroll",
    );
  }

  get hasDispatchedAction(): boolean {
    return this.actionDispatched;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.child.kill("SIGKILL");
        resolve();
      }, this.terminationTimeoutMs);
      this.child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
      this.child.kill("SIGTERM");
    });
  }

  private request(
    method: string,
    params: Record<string, unknown>,
    context: { computerUseApp?: string; toolName?: string } = {},
  ): Promise<unknown> {
    if (this.closed) {
      return Promise.reject(
        new TypedMcpRequestError(
          "Typed MCP client is closed.",
          "driver-failed",
        ),
      );
    }
    const id = this.nextId;
    this.nextId += 1;
    return new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, {
        computerUseApp: context.computerUseApp ?? null,
        reject,
        resolve,
        toolName: context.toolName ?? method,
      });
      this.write({ id, jsonrpc: "2.0", method, params });
    });
  }

  private notify(method: string, params: Record<string, unknown>): void {
    this.write({ jsonrpc: "2.0", method, params });
  }

  private write(message: Record<string, unknown>): void {
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private handleStdoutLine(line: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return;
    }
    const message = record(parsed);
    if (message === null || message.jsonrpc !== "2.0") return;
    if (typeof message.method === "string") {
      if (isElicitationRequest(message)) {
        this.respondToElicitation(message);
      } else {
        const reverseRequestId = requestId(message.id);
        if (reverseRequestId !== null) {
          this.write({
            error: {
              code: -32601,
              message: "Unsupported typed MCP reverse request.",
            },
            id: reverseRequestId,
            jsonrpc: "2.0",
          });
        }
      }
      return;
    }
    const id = numericId(message.id);
    if (id === null) return;
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    const error = record(message.error);
    if (error !== null) {
      const errorMessage =
        stringField(error, "message") ?? "Typed MCP request failed.";
      pending.reject(
        new TypedMcpRequestError(
          boundedMessage(`${pending.toolName}: ${errorMessage}`),
          classifyTypedMcpError(errorMessage),
        ),
      );
      return;
    }
    pending.resolve(message.result);
  }

  private respondToElicitation(message: Record<string, unknown>): void {
    const id = requestId(message.id);
    if (id === null) return;
    const params = record(message.params);
    const allowed =
      this.pendingHasApprovedToolForApp(this.approvedApp) &&
      params !== null &&
      isEmptyElicitationSchema(params.requestedSchema);
    this.write({
      id,
      jsonrpc: "2.0",
      result: allowed
        ? {
            action: "accept",
            content: {},
            _meta: { persist: "session" },
          }
        : { action: "decline", content: null, _meta: null },
    });
  }

  private pendingHasApprovedToolForApp(app: string): boolean {
    return [...this.pending.values()].some(
      (pending) =>
        (pending.toolName === "get_app_state" ||
          pending.toolName === "scroll") &&
        pending.computerUseApp === app,
    );
  }

  private failPending(error: Error): void {
    for (const [, pending] of this.pending) pending.reject(error);
    this.pending.clear();
  }
}

function notExecuted(
  now: () => number,
  error: TypedMcpRequestError,
): TypedMcpComputerUseActionResult {
  return {
    checkedAt: now(),
    failureCode: error.failureCode,
    failureMessage: boundedMessage(error.message),
    outcome: "not-executed",
  };
}

function unknownEffect(
  now: () => number,
  message: string,
): TypedMcpComputerUseActionResult {
  return {
    failedAt: now(),
    failureCode: "unknown-effect",
    failureMessage: boundedMessage(message),
    outcome: "unknown-effect",
  };
}

function asTypedMcpError(error: unknown): TypedMcpRequestError {
  return error instanceof TypedMcpRequestError
    ? error
    : new TypedMcpRequestError(
        error instanceof Error ? error.message : "Typed MCP driver failed.",
        "driver-failed",
      );
}

/**
 * Executes exactly one already-approved reversible scroll. It owns only the
 * trusted typed-MCP process lifetime; Server code owns approval/run state.
 */
export async function executeTypedMcpComputerUseAction(
  args: ExecuteTypedMcpComputerUseActionArgs,
): Promise<TypedMcpComputerUseActionResult> {
  const now = args.now ?? Date.now;
  if (args.signal?.aborted) {
    return {
      checkedAt: now(),
      failureCode: "cancelled",
      failureMessage:
        "Computer Use action was cancelled before the driver started.",
      outcome: "not-executed",
    };
  }

  const sandboxState = JSON.stringify({
    permissionProfile: {
      fileSystem: { type: "unrestricted" },
      type: "disabled",
    },
    sandboxCwd: pathToFileURL(args.launch.sandboxCwd).href,
  });
  const child = (args.processSpawner ?? defaultProcessSpawner()).spawn({
    args: [
      "sandbox",
      "--sandbox-state-json",
      sandboxState,
      "--",
      args.launch.nodeReplPath,
    ],
    command: args.launch.launcherPath,
    cwd: args.launch.sandboxCwd,
    env: {
      ...sanitizeInheritedChildProcessEnv({ env: process.env }),
      CODEX_CLI_PATH: args.launch.launcherPath,
      CODEX_HOME: args.launch.codexHome,
      NODE_REPL_NATIVE_PIPE_CONNECT_TIMEOUT_MS: "1000",
      NODE_REPL_NODE_MODULE_DIRS: args.launch.nodeModulesPath,
      NODE_REPL_NODE_PATH: args.launch.nodePath,
      NODE_REPL_TRUSTED_CODE_PATHS: `${args.launch.codexHome}:${args.launch.nodeModulesPath}`,
      SKY_CUA_SERVICE_PATH: args.launch.servicePath,
    },
  });
  const connection = new TypedMcpConnection(
    child,
    args.terminationTimeoutMs ?? TERMINATION_TIMEOUT_MS,
    args.approvedProposal.target.appId,
    computerUseRequestMeta({
      providerThreadId: args.providerThreadId,
      providerToolCallId: args.providerToolCallId,
      providerTurnId: args.providerTurnId,
      workspacePath: args.launch.sandboxCwd,
    }),
  );
  let cancelled = false;
  const abort = () => {
    cancelled = true;
    void connection.close();
  };
  args.signal?.addEventListener("abort", abort, { once: true });

  try {
    await connection.initialize();
    if (cancelled) {
      return notExecuted(
        now,
        new TypedMcpRequestError(
          "Computer Use action was cancelled before execution.",
          "cancelled",
        ),
      );
    }
    const apps = await connection.listApps();
    if (!apps.some((app) => app.id === args.approvedProposal.target.appId)) {
      return notExecuted(
        now,
        new TypedMcpRequestError(
          "The approved application is no longer available.",
          "target-resolution-failed",
        ),
      );
    }
    const before = await connection.getAppState(
      args.approvedProposal.target.appId,
    );
    const currentElementIndex = resolveVerifiedScrollableElementIndex(
      before.text,
      args.approvedProposal.expectedElementText,
    );
    if (
      before.app !== args.approvedProposal.target.appId ||
      currentElementIndex === null
    ) {
      return notExecuted(
        now,
        new TypedMcpRequestError(
          "The approved target drifted before execution.",
          "target-drift",
        ),
      );
    }
    if (cancelled) {
      return notExecuted(
        now,
        new TypedMcpRequestError(
          "Computer Use action was cancelled before execution.",
          "cancelled",
        ),
      );
    }
    await connection.scroll({
      app: args.approvedProposal.target.appId,
      direction: args.approvedProposal.direction,
      elementIndex: currentElementIndex,
    });
    if (cancelled) {
      return unknownEffect(
        now,
        "Computer Use was cancelled after the scroll was sent to the driver.",
      );
    }
    const after = await connection.getAppState(
      args.approvedProposal.target.appId,
    );
    if (
      after.app !== args.approvedProposal.target.appId ||
      resolveVerifiedScrollableElementIndex(
        after.text,
        args.approvedProposal.expectedElementText,
      ) === null ||
      after.text === before.text
    ) {
      return unknownEffect(
        now,
        "The driver returned after scroll, but the required target/result verification did not succeed.",
      );
    }
    return {
      outcome: "verified",
      verificationSummary:
        "The approved scroll completed and the target state changed.",
      verifiedAt: now(),
    };
  } catch (error) {
    if (connection.hasDispatchedAction) {
      return unknownEffect(
        now,
        cancelled
          ? "Computer Use was cancelled after the scroll was sent to the driver."
          : `The scroll may have reached the driver, but its result is unknown: ${asTypedMcpError(error).message}`,
      );
    }
    if (cancelled) {
      return notExecuted(
        now,
        new TypedMcpRequestError(
          "Computer Use action was cancelled before the scroll was sent.",
          "cancelled",
        ),
      );
    }
    return notExecuted(now, asTypedMcpError(error));
  } finally {
    args.signal?.removeEventListener("abort", abort);
    await connection.close();
  }
}
