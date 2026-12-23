import { randomUUID } from "node:crypto";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { z } from "zod";

export interface NativeGrokExportInput {
  command: string;
  cwd: string;
  title: string;
  turns: readonly { prompt: string; response: string }[];
  env: NodeJS.ProcessEnv;
  signal?: AbortSignal;
}

const RPC_TIMEOUT_MS = 30_000;
const initializeParams = {
  clientCapabilities: {
    fs: { readTextFile: false, writeTextFile: false },
    terminal: false,
  },
  clientInfo: {
    name: "thinkdeepwide-chat-tree",
    title: null,
    version: "1",
  },
  protocolVersion: 1,
};
const nativeErrorSchema = z.object({
  code: z.number(),
  data: z.unknown().optional(),
  message: z.string(),
});
const rpcResponseSchema = z
  .object({
    error: nativeErrorSchema.optional(),
    id: z.number().optional(),
    jsonrpc: z.literal("2.0"),
    result: z.unknown().optional(),
  })
  .passthrough();
const initializeResultSchema = z
  .object({ protocolVersion: z.literal(1) })
  .passthrough();
const importResultSchema = z
  .object({ imported: z.literal(true) })
  .passthrough();
const deleteResultSchema = z.object({ success: z.literal(true) }).passthrough();
const stateResultSchema = z.object({ summary: z.unknown() }).passthrough();
const summarySchema = z.object({
  info: z.object({ cwd: z.string(), id: z.string() }),
});
const updateEnvelopeSchema = z
  .object({
    timestamp: z.number().int().nonnegative(),
    method: z.literal("session/update"),
    params: z
      .object({
        sessionId: z.string().uuid(),
        update: z
          .object({
            sessionUpdate: z.enum([
              "user_message_chunk",
              "agent_message_chunk",
            ]),
            content: z
              .object({ type: z.literal("text"), text: z.string() })
              .strict(),
            _meta: z
              .object({ promptIndex: z.number().int().nonnegative() })
              .strict()
              .optional(),
          })
          .strict(),
      })
      .strict(),
  })
  .strict();

class GrokRpcError extends Error {
  readonly code: number;
  readonly data: unknown;

  constructor(error: z.infer<typeof nativeErrorSchema>) {
    super(`Grok RPC ${error.code}: ${error.message}`);
    this.code = error.code;
    this.data = error.data;
  }
}

class GrokStdioClient {
  readonly #child: ChildProcessWithoutNullStreams;
  readonly #pending = new Map<
    number,
    { reject: (error: Error) => void; resolve: (result: unknown) => void }
  >();
  #nextId = 1;
  #closed = false;

  constructor(input: NativeGrokExportInput) {
    this.#child = spawn(input.command, ["agent", "stdio"], {
      cwd: input.cwd,
      env: input.env,
      shell: false,
      stdio: "pipe",
    });
    const lines = createInterface({ input: this.#child.stdout });
    lines.on("line", (line) => this.#onLine(line));
    this.#child.stderr.resume();
    this.#child.once("error", (error) => this.#failPending(error));
    this.#child.stdin.on("error", (error) => this.#failPending(error));
    this.#child.once("exit", (code, signal) => {
      if (!this.#closed) {
        this.#failPending(
          new Error(
            `Grok agent exited before completing the export (${code ?? signal ?? "unknown"}).`,
          ),
        );
      }
    });
  }

  async request(
    method: string,
    params: unknown,
    signal?: AbortSignal,
  ): Promise<unknown> {
    if (this.#closed) throw new Error("Grok agent connection is closed.");
    if (signal?.aborted) throw abortError();
    const id = this.#nextId++;
    const response = new Promise<unknown>((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
    });
    const abort = () => {
      const pending = this.#pending.get(id);
      if (pending) {
        this.#pending.delete(id);
        pending.reject(abortError());
      }
    };
    signal?.addEventListener("abort", abort, { once: true });
    const timeout = setTimeout(() => {
      const pending = this.#pending.get(id);
      if (pending) {
        this.#pending.delete(id);
        pending.reject(
          new Error(`Grok RPC ${method} timed out after 30 seconds.`),
        );
      }
    }, RPC_TIMEOUT_MS);
    try {
      try {
        this.#child.stdin.write(
          `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`,
          (error) => {
            if (error) this.#failPending(error);
          },
        );
      } catch (error) {
        this.#failPending(
          error instanceof Error ? error : new Error(String(error)),
        );
      }
      return await response;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
    }
  }

  async close(): Promise<void> {
    this.#closed = true;
    this.#child.stdin.end();
    if (this.#child.exitCode !== null) return;
    if (await this.#waitForExit(1_000)) return;
    this.#child.kill("SIGTERM");
    if (await this.#waitForExit(1_000)) return;
    this.#child.kill("SIGKILL");
    await this.#waitForExit(1_000);
  }

  #onLine(line: string): void {
    const parsed = rpcResponseSchema.safeParse(safeJson(line));
    if (!parsed.success) {
      this.#failPending(
        new Error("Grok agent returned malformed JSON-RPC output."),
      );
      return;
    }
    const response = parsed.data;
    if (typeof response.id !== "number") return;
    const pending = this.#pending.get(response.id);
    if (!pending) return;
    this.#pending.delete(response.id);
    if (response.error) {
      pending.reject(new GrokRpcError(response.error));
      return;
    }
    if (!("result" in response)) {
      pending.reject(
        new Error("Grok agent returned a JSON-RPC response without a result."),
      );
      return;
    }
    pending.resolve(response.result);
  }

  #failPending(error: Error): void {
    for (const pending of this.#pending.values()) pending.reject(error);
    this.#pending.clear();
  }

  #waitForExit(timeoutMs: number): Promise<boolean> {
    if (this.#child.exitCode !== null) return Promise.resolve(true);
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        this.#child.removeListener("exit", onExit);
        resolve(false);
      }, timeoutMs);
      const onExit = () => {
        clearTimeout(timeout);
        resolve(true);
      };
      this.#child.once("exit", onExit);
    });
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function abortError(): Error {
  return new DOMException("The Grok export was aborted.", "AbortError");
}

function nativeHome(env: NodeJS.ProcessEnv): string {
  const home = env.GROK_SESSION_STATE_HOME || env.GROK_HOME;
  if (!home) {
    throw new Error(
      "Grok export requires GROK_SESSION_STATE_HOME or GROK_HOME.",
    );
  }
  return resolve(home);
}

function summaryFor(
  input: NativeGrokExportInput,
  sessionId: string,
): Record<string, unknown> {
  const now = new Date().toISOString();
  return {
    info: { id: sessionId, cwd: input.cwd },
    session_summary: input.title,
    created_at: now,
    updated_at: now,
    last_active_at: now,
    num_messages: input.turns.length * 2,
    num_chat_messages: input.turns.length * 2,
    current_model_id: "grok-4.6",
    chat_format_version: 1,
    generated_title: input.title,
    title_is_manual: true,
  };
}

function updatesFor(
  turns: NativeGrokExportInput["turns"],
  sessionId: string,
): readonly Record<string, unknown>[] {
  const timestamp = Math.floor(Date.now() / 1_000);
  return turns.flatMap((turn, index) => [
    {
      timestamp,
      method: "session/update",
      params: {
        sessionId,
        update: {
          sessionUpdate: "user_message_chunk",
          content: { type: "text", text: turn.prompt },
          _meta: { promptIndex: index },
        },
      },
    },
    {
      timestamp,
      method: "session/update",
      params: {
        sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: turn.response },
        },
      },
    },
  ]);
}

async function sessionDirectory(
  home: string,
  sessionId: string,
  cwd: string,
): Promise<string | null> {
  const root = join(home, "sessions");
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const cwdEntry of entries) {
    if (!cwdEntry.isDirectory()) continue;
    const candidate = join(root, cwdEntry.name, sessionId);
    try {
      if (!(await stat(candidate)).isDirectory()) continue;
      const summary = summarySchema.safeParse(
        safeJson(await readFile(join(candidate, "summary.json"), "utf8")),
      );
      if (!summary.success) continue;
      if (summary.data.info.id === sessionId && summary.data.info.cwd === cwd) {
        return candidate;
      }
    } catch {
      continue;
    }
  }
  return null;
}

async function cleanup(
  client: GrokStdioClient,
  sessionId: string,
  cwd: string,
  home: string,
): Promise<void> {
  const deleted = deleteResultSchema.safeParse(
    await client.request("_x.ai/session/delete", {
      cwd,
      kind: "build",
      sessionId,
    }),
  );
  if (!deleted.success) {
    throw new Error(
      "Grok did not confirm deletion of the failed native session.",
    );
  }
  let stateError: unknown;
  try {
    await client.request("_x.ai/session/state", { sessionId, cwd });
  } catch (error) {
    stateError = error;
  }
  if (!isSessionNotFound(stateError)) {
    throw new Error(
      "Grok did not confirm deletion of the failed native session.",
    );
  }
  if ((await sessionDirectory(home, sessionId, cwd)) !== null) {
    throw new Error("Grok native session directory remains after deletion.");
  }
}

function isSessionNotFound(error: unknown): error is GrokRpcError {
  if (!(error instanceof GrokRpcError)) return false;
  const detail = [error.message, stringifyErrorData(error.data)]
    .join(" ")
    .toLowerCase();
  return detail.includes("session not found");
}

function stringifyErrorData(data: unknown): string {
  if (typeof data === "string") return data;
  try {
    return JSON.stringify(data);
  } catch {
    return "";
  }
}

async function verifyImportedUpdates(
  directory: string,
  expected: readonly Record<string, unknown>[],
): Promise<void> {
  const lines = (await readFile(join(directory, "updates.jsonl"), "utf8"))
    .split("\n")
    .filter((line) => line.trim() !== "");
  const actual = lines.map((line) =>
    updateEnvelopeSchema.parse(safeJson(line)),
  );
  const wanted = expected.map((item) => updateEnvelopeSchema.parse(item));
  if (JSON.stringify(actual) !== JSON.stringify(wanted)) {
    throw new Error(
      "Grok did not preserve the imported conversation updates exactly.",
    );
  }
}

export async function importGrokConversation(
  input: NativeGrokExportInput,
): Promise<{ sessionId: string }> {
  if (input.signal?.aborted) throw abortError();
  const home = nativeHome(input.env);
  const sessionId = randomUUID();
  const client = new GrokStdioClient(input);
  const updates = updatesFor(input.turns, sessionId);
  try {
    const initialize = initializeResultSchema.safeParse(
      await client.request("initialize", initializeParams, input.signal),
    );
    if (!initialize.success) {
      throw new Error("Grok did not negotiate ACP protocol version 1.");
    }
    const result = importResultSchema.safeParse(
      await client.request(
        "_x.ai/session/import",
        {
          sessionId,
          cwd: input.cwd,
          state: { summary: summaryFor(input, sessionId) },
          updates,
        },
        input.signal,
      ),
    );
    if (!result.success) {
      throw new Error("Grok did not confirm the native session import.");
    }
    const state = stateResultSchema.safeParse(
      await client.request(
        "_x.ai/session/state",
        { sessionId, cwd: input.cwd },
        input.signal,
      ),
    );
    if (!state.success)
      throw new Error("Grok did not return the imported session state.");
    const directory = await sessionDirectory(home, sessionId, input.cwd);
    if (directory === null) {
      throw new Error(
        "Grok imported the session but its native directory could not be confirmed.",
      );
    }
    await verifyImportedUpdates(directory, updates);
    if (input.signal?.aborted) throw abortError();
    return { sessionId };
  } catch (error) {
    try {
      await cleanup(client, sessionId, input.cwd, home);
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        "Grok import failed and cleanup did not complete.",
      );
    }
    throw error;
  } finally {
    await client.close();
  }
}
