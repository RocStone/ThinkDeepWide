import { EventEmitter } from "node:events";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const spawned: FakeGrokProcess[] = [];
let nextHandler: FakeGrokProcess["onRequest"] | null = null;
const requestSchema = z.object({
  id: z.number(),
  jsonrpc: z.literal("2.0"),
  method: z.enum([
    "initialize",
    "_x.ai/session/import",
    "_x.ai/session/state",
    "_x.ai/session/delete",
  ]),
  params: z.record(z.string(), z.unknown()),
});

vi.mock("node:child_process", () => ({
  spawn: vi.fn(() => {
    const child = new FakeGrokProcess();
    spawned.push(child);
    return child;
  }),
}));

import { importGrokConversation } from "./native-grok-export.js";

class FakeGrokProcess extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  exitCode: number | null = null;
  killed = false;
  readonly requests: Array<{
    id: number;
    method: string;
    params: Record<string, unknown>;
  }> = [];
  onRequest: (request: {
    id: number;
    method: string;
    params: Record<string, unknown>;
  }) => void = (request) => replySuccess(this, request);

  constructor() {
    super();
    let buffered = "";
    this.stdin.on("data", (data: Buffer) => {
      buffered += data.toString("utf8");
      for (;;) {
        const newline = buffered.indexOf("\n");
        if (newline < 0) return;
        const line = buffered.slice(0, newline);
        buffered = buffered.slice(newline + 1);
        const request = requestSchema.parse(JSON.parse(line));
        this.requests.push(request);
        this.onRequest(request);
      }
    });
    this.stdin.on("finish", () => {
      this.exitCode = 0;
      this.emit("exit", 0, null);
    });
    if (nextHandler) this.onRequest = nextHandler;
  }

  reply(id: number, result: unknown): void {
    this.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
  }

  fail(id: number, message: string, data: unknown = message): void {
    this.stdout.write(
      `${JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32602, data, message } })}\n`,
    );
  }

  kill(_signal?: NodeJS.Signals): boolean {
    this.killed = true;
    this.exitCode = 0;
    this.emit("exit", 0, null);
    return true;
  }
}

const homes: string[] = [];

afterEach(async () => {
  spawned.splice(0);
  nextHandler = null;
  await Promise.all(
    homes.splice(0).map((home) => rm(home, { force: true, recursive: true })),
  );
});

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), "native-grok-export-"));
  homes.push(home);
  const exportDirectory = join(home, "export");
  await mkdir(exportDirectory);
  return {
    cwd: "/workspace/project",
    env: { GROK_SESSION_STATE_HOME: home },
    exportDirectory,
    home,
  };
}

async function persistImportedSession(
  home: string,
  params: Record<string, unknown>,
): Promise<void> {
  const sessionId = String(params.sessionId);
  const cwd = String(params.cwd);
  const summary = (params.state as { summary: unknown }).summary;
  const directory = join(home, "sessions", "encoded-workspace", sessionId);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "summary.json"), JSON.stringify(summary));
  await writeFile(
    join(directory, "updates.jsonl"),
    z
      .array(z.unknown())
      .parse(params.updates)
      .map((item) => JSON.stringify(item))
      .join("\n") + "\n",
  );
  expect(cwd).toBe("/workspace/project");
}

function replySuccess(
  child: FakeGrokProcess,
  request: { id: number; method: string },
): void {
  if (request.method === "initialize") {
    child.reply(request.id, { protocolVersion: 1 });
    return;
  }
  if (request.method === "_x.ai/session/delete") {
    child.reply(request.id, { success: true });
    return;
  }
  child.reply(request.id, { summary: {} });
}

describe("importGrokConversation", () => {
  it("imports only completed text updates without loading a runtime and discovers the actual directory", async () => {
    const { cwd, env, exportDirectory, home } = await fixture();
    nextHandler = async function (request) {
      const child = spawned[0]!;
      if (request.method === "_x.ai/session/import") {
        await persistImportedSession(home, request.params);
        child.reply(request.id, { imported: true });
        return;
      }
      replySuccess(child, request);
    };
    const result = await importGrokConversation({
      command: "/trusted/grok",
      cwd,
      env,
      title: "Imported conversation",
      turns: [
        { prompt: "First prompt", response: "First response" },
        { prompt: "Second prompt", response: "Second response" },
      ],
    });
    const child = spawned[0]!;
    const sessionDirectory = join(
      home,
      "sessions",
      "encoded-workspace",
      result.sessionId,
    );
    const imported = child.requests.find(
      (request) => request.method === "_x.ai/session/import",
    )!;
    const updates = imported.params.updates as Array<Record<string, unknown>>;
    expect(child.requests.map((request) => request.method)).toEqual([
      "initialize",
      "_x.ai/session/import",
      "_x.ai/session/state",
    ]);
    expect(child.requests[0]!.params).toEqual({
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      },
      clientInfo: { name: "thinkdeepwide-chat-tree", title: null, version: "1" },
      protocolVersion: 1,
    });
    expect(result.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(result).toEqual({ sessionId: result.sessionId });
    expect(
      JSON.parse(
        await readFile(join(sessionDirectory, "summary.json"), "utf8"),
      ),
    ).toMatchObject({ info: { id: result.sessionId } });
    await expect(
      readFile(join(sessionDirectory, "updates.jsonl"), "utf8"),
    ).resolves.toContain("user_message_chunk");
    await expect(
      readFile(join(sessionDirectory, "chat_history.jsonl"), "utf8"),
    ).rejects.toMatchObject({ code: "ENOENT" });
    await expect(
      readFile(join(exportDirectory, "summary.json"), "utf8"),
    ).rejects.toMatchObject({ code: "ENOENT" });
    await expect(
      readFile(join(exportDirectory, "updates.jsonl"), "utf8"),
    ).rejects.toMatchObject({ code: "ENOENT" });
    await expect(
      readFile(join(exportDirectory, "session.json"), "utf8"),
    ).rejects.toMatchObject({ code: "ENOENT" });
    expect(imported.params.state).toMatchObject({
      summary: {
        info: { id: result.sessionId, cwd },
        generated_title: "Imported conversation",
        current_model_id: "grok-4.6",
        num_messages: 4,
        num_chat_messages: 4,
      },
    });
    expect(updates).toEqual([
      expect.objectContaining({
        method: "session/update",
        params: {
          sessionId: result.sessionId,
          update: {
            sessionUpdate: "user_message_chunk",
            content: { type: "text", text: "First prompt" },
            _meta: { promptIndex: 0 },
          },
        },
      }),
      expect.objectContaining({
        params: {
          sessionId: result.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "First response" },
          },
        },
      }),
      expect.objectContaining({
        params: {
          sessionId: result.sessionId,
          update: {
            sessionUpdate: "user_message_chunk",
            content: { type: "text", text: "Second prompt" },
            _meta: { promptIndex: 1 },
          },
        },
      }),
      expect.objectContaining({
        params: {
          sessionId: result.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "Second response" },
          },
        },
      }),
    ]);
    expect(JSON.stringify(imported.params)).not.toContain("tool_call");
    expect(JSON.stringify(imported.params)).not.toContain("reasoning");
    expect(child.requests.map((request) => request.method)).not.toContain(
      "session/prompt",
    );
    expect(child.requests.map((request) => request.method)).not.toContain(
      "model/request",
    );
  });

  it("deletes the exact generated session after a malformed agent response", async () => {
    const { cwd, env } = await fixture();
    nextHandler = function (request) {
      const child = spawned[0]!;
      if (request.method === "initialize") {
        child.stdout.write("not json\n");
        return;
      }
      if (request.method === "_x.ai/session/state") {
        child.fail(request.id, "session not found");
        return;
      }
      replySuccess(child, request);
    };

    await expect(
      importGrokConversation({
        command: "/trusted/grok",
        cwd,
        env,
        title: "Imported conversation",
        turns: [{ prompt: "prompt", response: "response" }],
      }),
    ).rejects.toThrow("malformed JSON-RPC");

    const child = spawned[0]!;
    const cleanup = child.requests.find(
      (request) => request.method === "_x.ai/session/delete",
    )!;
    expect(cleanup.params.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(cleanup.params.cwd).toBe(cwd);
  });

  it("cleans up the generated session when the caller aborts", async () => {
    const { cwd, env } = await fixture();
    const controller = new AbortController();
    nextHandler = function (request) {
      const child = spawned[0]!;
      if (request.method === "initialize") {
        controller.abort();
        return;
      }
      if (request.method === "_x.ai/session/state") {
        child.fail(request.id, "session not found");
        return;
      }
      replySuccess(child, request);
    };

    await expect(
      importGrokConversation({
        command: "/trusted/grok",
        cwd,
        env,
        title: "Imported conversation",
        turns: [{ prompt: "prompt", response: "response" }],
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });

    const child = spawned[0]!;
    const cleanup = child.requests.find(
      (request) => request.method === "_x.ai/session/delete",
    )!;
    expect(cleanup.params.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(cleanup.params.cwd).toBe(cwd);
  });
});
