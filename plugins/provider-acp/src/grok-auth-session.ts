import { spawn, type ChildProcess } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { createInterface } from "node:readline";
import path from "node:path";
import { z } from "zod";
import type { ExperimentalHostWorkerLease } from "@get-bb/plugin-sdk/host";
import type { StandardSchemaV1InferOutput } from "@get-bb/plugin-sdk";
import { grokAuthHostContract, grokAuthStatusSchema } from "./contract.js";
import { resolveModifiedGrokLaunchCommand } from "./modified-grok-command.js";

type GrokAuthStatus = StandardSchemaV1InferOutput<typeof grokAuthStatusSchema>;

const initializeResultSchema = z
  .object({
    protocolVersion: z.number(),
    authMethods: z
      .array(z.object({ id: z.string().min(1) }).passthrough())
      .optional(),
  })
  .passthrough();

const authUrlSchema = z
  .object({
    auth_url: z.string().nullable().optional(),
    external_provider: z.boolean().optional(),
    mode: z.string().nullable().optional(),
  })
  .passthrough();

const authInfoSchema = z
  .object({
    methodId: z.string().nullable().optional(),
    email: z.string().nullable().optional(),
  })
  .passthrough();

const AUTH_REQUEST_TIMEOUT_MS = 15 * 60_000;
const AUTH_EXTENSION_TIMEOUT_MS = 10_000;

interface JsonRpcMessage {
  readonly id?: string | number;
  readonly method?: string;
  readonly params?: unknown;
  readonly result?: unknown;
  readonly error?: { readonly code?: number; readonly message?: string };
}

interface PendingRequest {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

interface AuthConnection {
  request<TResult>(
    method: string,
    params: unknown,
    schema: z.ZodType<TResult>,
  ): Promise<TResult>;
  kill(): void;
  readonly exited: boolean;
}

interface SpawnOptions {
  command: string;
  args: readonly string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function parseLine(line: string): JsonRpcMessage | null {
  try {
    const value: unknown = JSON.parse(line);
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return null;
    }
    return value as JsonRpcMessage;
  } catch {
    return null;
  }
}

function createConnection(options: SpawnOptions): AuthConnection {
  const child: ChildProcess = spawn(options.command, [...options.args], {
    cwd: options.cwd,
    env: options.env,
    stdio: ["pipe", "pipe", "ignore"],
  });
  const pending = new Map<number, PendingRequest>();
  let nextId = 1;
  let exited = false;
  let stopping = false;

  const rejectAll = (error: Error): void => {
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  };
  const fail = (error: Error): void => {
    if (exited) return;
    exited = true;
    rejectAll(error);
  };
  const write = (message: object): void => {
    if (stopping || exited) return;
    const input = child.stdin;
    if (input === null || input.destroyed || !input.writable) {
      fail(new Error("Grok ACP process stdin is unavailable"));
      return;
    }
    input.write(`${JSON.stringify(message)}\n`);
  };

  child.on("error", (error) =>
    fail(new Error(`Could not start Grok engine: ${error.message}`)),
  );
  child.on("exit", (code, signal) => {
    fail(
      new Error(
        `Grok engine exited (code ${code ?? "null"}, signal ${signal ?? "null"})`,
      ),
    );
  });
  child.stdin?.on("error", (error) =>
    fail(new Error(`Grok engine stdin failed: ${error.message}`)),
  );
  if (child.stdout !== null) {
    const lines = createInterface({ input: child.stdout, terminal: false });
    lines.on("line", (line) => {
      const message = parseLine(line.trim());
      if (message === null) return;
      if (typeof message.id === "number" && message.method === undefined) {
        const request = pending.get(message.id);
        if (request === undefined) return;
        pending.delete(message.id);
        if (message.error !== undefined) {
          request.reject(
            new Error(message.error.message ?? "Grok ACP request failed"),
          );
        } else {
          request.resolve(message.result);
        }
        return;
      }
      // The auth client advertises no filesystem, terminal, or permission
      // capabilities. Still answer an unexpected request so the child cannot
      // hang forever waiting for a client response.
      if (
        typeof message.id === "number" &&
        typeof message.method === "string"
      ) {
        write({
          jsonrpc: "2.0",
          id: message.id,
          error: {
            code: -32601,
            message: `Unsupported ACP request: ${message.method}`,
          },
        });
      }
    });
  }

  const connection: AuthConnection = {
    get exited() {
      return exited || stopping;
    },
    request<TResult>(
      method: string,
      params: unknown,
      schema: z.ZodType<TResult>,
    ) {
      if (exited || stopping)
        return Promise.reject(new Error("Grok ACP process is not running"));
      const id = nextId++;
      return new Promise<TResult>((resolve, reject) => {
        pending.set(id, {
          resolve(value) {
            const parsed = schema.safeParse(value);
            if (!parsed.success) {
              reject(
                new Error(
                  `Unexpected ${method} response: ${parsed.error.message}`,
                ),
              );
              return;
            }
            resolve(parsed.data);
          },
          reject,
        });
        write({ jsonrpc: "2.0", id, method, params });
      });
    },
    kill() {
      if (stopping || exited) return;
      stopping = true;
      rejectAll(new Error("Grok ACP process stopped"));
      child.kill("SIGTERM");
    },
  };
  return connection;
}

function chooseInteractiveMethod(
  authMethods: readonly { id: string }[] | undefined,
): string {
  const ids = new Set((authMethods ?? []).map((method) => method.id));
  for (const preferred of ["grok.com", "oidc"]) {
    if (ids.has(preferred)) return preferred;
  }
  throw new Error(
    "This Grok engine does not advertise an interactive login method",
  );
}

function emptyStatus(
  state: GrokAuthStatus["state"],
  message: string | null = null,
): GrokAuthStatus {
  return {
    state,
    engineAvailable: state !== "unavailable",
    email: null,
    authUrl: null,
    mode: null,
    requestSeq: null,
    message,
  };
}

/** Owns one host's short-lived ACP auth process. It never sends session/new or prompt. */
export class GrokAuthController {
  private connection: AuthConnection | null = null;
  private authTask: Promise<void> | null = null;
  private requestSeq: number | null = null;
  private cancelRequested = false;
  private statusValue: GrokAuthStatus = emptyStatus("unauthenticated");
  private workerLease: ExperimentalHostWorkerLease | null = null;
  private lifecycleSignal: AbortSignal | null = null;
  private starting = false;
  private generation = 0;

  bindLifecycle(signal: AbortSignal): void {
    if (this.lifecycleSignal === signal) return;
    this.lifecycleSignal = signal;
    signal.addEventListener(
      "abort",
      () => {
        this.dispose();
      },
      { once: true },
    );
  }

  private env(dataDir: string): NodeJS.ProcessEnv {
    return {
      ...process.env,
      // Auth state is separate from the engine's shared GROK_HOME. The engine
      // still reads GROK_HOME for the account, while this directory keeps the
      // plugin's session state isolated from ACP model sessions.
      GROK_SESSION_STATE_HOME: path.join(dataDir, "grok-auth-session"),
    };
  }

  private async launch(options: SpawnOptions): Promise<{
    connection: AuthConnection;
    initialize: z.infer<typeof initializeResultSchema>;
  }> {
    await mkdir(
      options.env.GROK_SESSION_STATE_HOME ??
        path.join(options.cwd, ".grok-auth-session"),
      { recursive: true },
    );
    const connection = createConnection(options);
    try {
      const initialize = await withTimeout(
        connection.request(
          "initialize",
          {
            protocolVersion: 1,
            clientInfo: { name: "bb", version: "1.0.0" },
            clientCapabilities: {
              fs: { readTextFile: false, writeTextFile: false },
              terminal: false,
            },
          },
          initializeResultSchema,
        ),
        10_000,
        "Grok engine initialize",
      );
      return { connection, initialize };
    } catch (error) {
      connection.kill();
      throw error;
    }
  }

  private async extension<TResult>(
    connection: AuthConnection,
    method: string,
    params: unknown,
    schema: z.ZodType<TResult>,
    timeoutMs = AUTH_EXTENSION_TIMEOUT_MS,
  ): Promise<TResult> {
    const response = await withTimeout(
      // ACP extension methods are encoded as `_x.ai/...` at the JSON-RPC
      // layer. The method name is routing metadata on ExtRequest, so the
      // request params stay as the extension's business payload and the
      // response is the raw extension value (there is no result envelope
      // inside `result`).
      connection.request(`_${method}`, params, z.unknown()),
      timeoutMs,
      `Grok ${method}`,
    );
    return schema.parse(response);
  }

  private options(dataDir: string): SpawnOptions {
    const env = this.env(dataDir);
    const command = resolveModifiedGrokLaunchCommand("xai-grok-pager", env);
    return {
      command,
      args: ["agent", "stdio"],
      cwd: process.cwd(),
      env,
    };
  }

  private canApplyProbe(generation: number): boolean {
    return (
      generation === this.generation &&
      !this.starting &&
      this.authTask === null &&
      this.statusValue.state !== "authorizing"
    );
  }

  async status(dataDir: string): Promise<GrokAuthStatus> {
    if (this.statusValue.state === "error") {
      return { ...this.statusValue };
    }
    if (this.starting) {
      return { ...this.statusValue };
    }
    if (
      this.authTask !== null &&
      (this.statusValue.state === "authorizing" || this.cancelRequested)
    ) {
      return { ...this.statusValue };
    }
    const probeGeneration = this.generation;
    if (this.connection !== null && !this.connection.exited) {
      try {
        const info = await this.extension(
          this.connection,
          "x.ai/auth/info",
          {},
          authInfoSchema,
        );
        const authenticated =
          info.methodId !== null && info.methodId !== undefined;
        if (this.canApplyProbe(probeGeneration)) {
          this.statusValue = {
            ...this.statusValue,
            state: authenticated ? "authenticated" : "unauthenticated",
            engineAvailable: true,
            email: info.email ?? null,
            message: null,
          };
        }
        return { ...this.statusValue };
      } catch {
        // A stopped child is handled by the fresh probe below.
      }
    }
    let temporary: AuthConnection | null = null;
    try {
      const launched = await this.launch(this.options(dataDir));
      temporary = launched.connection;
      const info = await this.extension(
        temporary,
        "x.ai/auth/info",
        {},
        authInfoSchema,
      );
      const authenticated =
        info.methodId !== null && info.methodId !== undefined;
      if (this.canApplyProbe(probeGeneration)) {
        this.statusValue = {
          ...emptyStatus(authenticated ? "authenticated" : "unauthenticated"),
          engineAvailable: true,
          email: info.email ?? null,
        };
      }
    } catch (error) {
      if (this.canApplyProbe(probeGeneration)) {
        this.statusValue = emptyStatus("unavailable", errorText(error));
      }
    } finally {
      temporary?.kill();
    }
    return { ...this.statusValue };
  }

  async start(
    dataDir: string,
    requestSeq: number,
    lease: ExperimentalHostWorkerLease,
  ): Promise<GrokAuthStatus> {
    if (
      this.starting ||
      (this.statusValue.state === "authorizing" && this.authTask !== null)
    ) {
      if (this.workerLease !== lease) await lease.dispose();
      return { ...this.statusValue };
    }
    const generation = ++this.generation;
    this.starting = true;
    this.workerLease ??= lease;
    const runLease = this.workerLease;
    if (runLease === null) {
      this.starting = false;
      await lease.dispose();
      return {
        ...emptyStatus("unavailable", "Could not reserve a Grok Host worker."),
      };
    }
    this.cancelRequested = false;
    this.requestSeq = requestSeq;
    this.statusValue = {
      ...emptyStatus("authorizing"),
      requestSeq,
    };
    try {
      const launched = await this.launch(this.options(dataDir));
      if (generation !== this.generation || this.cancelRequested) {
        launched.connection.kill();
        if (generation === this.generation) {
          this.statusValue = {
            ...emptyStatus("unauthenticated"),
            engineAvailable: true,
          };
        }
        if (this.workerLease === runLease) {
          this.workerLease = null;
          await runLease.dispose();
        }
        return { ...this.statusValue };
      }
      this.connection = launched.connection;
      const connection = launched.connection;
      const methodId = chooseInteractiveMethod(launched.initialize.authMethods);
      const authenticate = withTimeout(
        connection.request(
          "authenticate",
          {
            methodId,
            _meta: {
              headless: false,
              force_interactive: true,
              request_seq: requestSeq,
            },
          },
          z.unknown(),
        ),
        AUTH_REQUEST_TIMEOUT_MS,
        "Grok authentication",
      );
      const url = this.extension(
        connection,
        "x.ai/auth/get_url",
        {},
        authUrlSchema,
      )
        .then((value) => {
          if (generation !== this.generation) return value;
          this.statusValue = {
            ...this.statusValue,
            authUrl: value.auth_url ?? null,
            mode: value.mode ?? null,
          };
          return value;
        })
        .catch(() => null);
      this.authTask = (async () => {
        try {
          await authenticate;
          if (generation !== this.generation) return;
          const info = await this.extension(
            connection,
            "x.ai/auth/info",
            {},
            authInfoSchema,
          );
          if (generation !== this.generation) return;
          this.statusValue = {
            ...this.statusValue,
            state: "authenticated",
            engineAvailable: true,
            email: info.email ?? null,
            authUrl: null,
            mode: null,
            message: null,
          };
        } catch (error) {
          if (generation !== this.generation) return;
          this.statusValue = {
            ...this.statusValue,
            state: this.cancelRequested ? "unauthenticated" : "error",
            message: this.cancelRequested ? null : errorText(error),
            authUrl: this.cancelRequested ? null : this.statusValue.authUrl,
          };
        } finally {
          await url;
          if (generation !== this.generation) {
            connection.kill();
            if (this.connection === connection) this.connection = null;
            if (this.workerLease === runLease) {
              this.workerLease = null;
              await runLease.dispose();
            }
            return;
          }
          this.authTask = null;
          this.requestSeq = null;
          if (
            this.statusValue.state !== "authorizing" &&
            this.connection === connection
          ) {
            connection.kill();
            this.connection = null;
            const leaseToRelease = this.workerLease;
            this.workerLease = null;
            await leaseToRelease?.dispose();
          }
        }
      })();
      // Do not wait for the browser or device flow. The UI polls this status.
      await sleep(0);
    } catch (error) {
      if (generation === this.generation) {
        this.statusValue = emptyStatus("unavailable", errorText(error));
      }
      if (generation === this.generation) {
        this.connection?.kill();
        this.connection = null;
      }
      if (this.workerLease === runLease) {
        this.workerLease = null;
        await runLease.dispose();
      } else {
        await lease.dispose();
      }
    } finally {
      this.starting = false;
    }
    return { ...this.statusValue };
  }

  async submitCode(code: string): Promise<GrokAuthStatus> {
    if (this.connection === null || this.statusValue.state !== "authorizing") {
      return { ...this.statusValue, message: "There is no active Grok login." };
    }
    try {
      await this.extension(
        this.connection,
        "x.ai/auth/submit_code",
        { code },
        z.object({ submitted: z.boolean() }).passthrough(),
      );
    } catch (error) {
      await this.stopAuthRun();
      this.statusValue = {
        ...this.statusValue,
        state: "error",
        message: errorText(error),
      };
    }
    return { ...this.statusValue };
  }

  async cancel(): Promise<GrokAuthStatus> {
    await this.stopAuthRun(true);
    this.statusValue = {
      ...emptyStatus("unauthenticated"),
      engineAvailable: true,
    };
    return { ...this.statusValue };
  }

  async logout(dataDir: string): Promise<GrokAuthStatus> {
    if (
      this.starting ||
      this.authTask !== null ||
      this.statusValue.state === "authorizing"
    ) {
      await this.stopAuthRun(true);
    }
    this.cancelRequested = true;
    const generation = ++this.generation;
    let connection = this.connection;
    try {
      if (connection === null || connection.exited) {
        connection = (await this.launch(this.options(dataDir))).connection;
      }
      await this.extension(
        connection,
        "x.ai/auth/logout",
        {},
        z.object({ ok: z.boolean() }).passthrough(),
      );
      if (generation === this.generation) {
        this.statusValue = {
          ...emptyStatus("unauthenticated"),
          engineAvailable: true,
        };
      }
    } catch (error) {
      if (generation === this.generation) {
        this.statusValue = {
          ...this.statusValue,
          state: "error",
          message: errorText(error),
        };
      }
    } finally {
      connection?.kill();
      this.connection = null;
    }
    return { ...this.statusValue };
  }

  dispose(): void {
    this.cancelRequested = true;
    this.generation += 1;
    this.connection?.kill();
    this.connection = null;
    this.authTask = null;
    const lease = this.workerLease;
    this.workerLease = null;
    void lease?.dispose();
  }

  private async stopAuthRun(sendCancel = false): Promise<void> {
    this.cancelRequested = true;
    this.generation += 1;
    const connection = this.connection;
    this.connection = null;
    if (sendCancel && connection !== null && !connection.exited) {
      await this.extension(
        connection,
        "x.ai/auth/cancel",
        this.requestSeq === null ? {} : { request_seq: this.requestSeq },
        z.object({ cancelled: z.boolean() }).passthrough(),
      ).catch(() => undefined);
    }
    connection?.kill();
    this.authTask = null;
    this.requestSeq = null;
    const lease = this.workerLease;
    this.workerLease = null;
    await lease?.dispose();
  }
}

export type GrokAuthHostContract = typeof grokAuthHostContract;
