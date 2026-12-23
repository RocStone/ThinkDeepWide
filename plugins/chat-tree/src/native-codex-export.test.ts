import {
  access,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { importCodexConversation } from "./native-codex-export.js";

const SESSION_ID = "1f1c0d66-30be-4ef7-9829-a8a0e34e5d59";
const PROJECT_ID = "ae283021-0154-4f8d-bc2a-dc5100c9ed19";
const homes: string[] = [];

const FAKE_CODEX_SERVER = String.raw`
import { appendFileSync } from "node:fs";

const config = JSON.parse(process.env.CHAT_TREE_FAKE_CODEX_CONFIG ?? "{}");
let buffer = "";
let importedTurns = [];
let cwd;
let projectId = null;
let projectPage = 0;
function respond(id, result) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
}
function handle(message) {
  if (typeof message.id !== "number") return;
  appendFileSync(process.env.CHAT_TREE_FAKE_CODEX_LOG, JSON.stringify({
    method: message.method,
    params: message.params,
  }) + "\n");
  if (message.method === "initialize") {
    respond(message.id, {});
    return;
  }
  if (message.method === "thread/import") {
    importedTurns = message.params.turns;
    cwd = message.params.cwd;
    respond(message.id, { threadId: config.sessionId });
    return;
  }
  if (message.method === "thread/read") {
    const turnCount = config.readTurnCount ?? importedTurns.length;
    respond(message.id, {
      thread: {
        id: config.sessionId,
        cwd,
        projectId,
        path: config.rolloutPath,
        preview: "Imported conversation",
        turns: importedTurns.slice(0, turnCount).map((turn, index) => {
          const mismatch = config.messageMismatch;
          const prompt = mismatch?.role === "user" && mismatch.turnIndex === index ? mismatch.text : turn.prompt;
          const response = mismatch?.role === "assistant" && mismatch.turnIndex === index ? mismatch.text : turn.response;
          return {
            items: [
              {
                type: "userMessage",
                id: "user-" + index,
                clientId: null,
                content: [{ type: "text", text: prompt, text_elements: [] }],
              },
              {
                type: "agentMessage",
                id: "agent-" + index,
                text: response,
                phase: "final_answer",
                memoryCitation: null,
                delivery: null,
                questions: null,
              },
            ],
          };
        }),
      },
    });
    return;
  }
  if (message.method === "project/list") {
    respond(message.id, config.projectPages?.[projectPage++] ?? {
      data: [{ id: config.projectId, roots: [{ path: cwd }] }], nextCursor: null,
    });
    return;
  }
  if (message.method === "project/create") {
    respond(message.id, { project: { id: config.projectId, roots: message.params.roots } });
    return;
  }
  if (message.method === "thread/metadata/update") {
    if (!config.ignoreProjectUpdate) projectId = message.params.projectId;
    respond(message.id, {});
    return;
  }
  if (message.method === "thread/list") {
    respond(message.id, { data: config.missingFromProjectList ? [] : [{ id: config.sessionId }] });
    return;
  }
  if (message.method === "thread/delete") {
    respond(message.id, {});
    return;
  }
  throw new Error("Unexpected fake Codex method: " + message.method);
}
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  for (;;) {
    const newline = buffer.indexOf("\n");
    if (newline < 0) return;
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    if (line.trim()) handle(JSON.parse(line));
  }
});
`;

afterEach(async () => {
  await Promise.all(
    homes.splice(0).map((home) => rm(home, { force: true, recursive: true })),
  );
});

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), "native-codex-export-"));
  homes.push(home);
  const exportDirectory = join(home, "export");
  const logPath = join(home, "requests.jsonl");
  const rolloutPath = join(home, "rollout.jsonl");
  const workspace = join(home, "workspace");
  await Promise.all([mkdir(exportDirectory), mkdir(workspace)]);
  return { exportDirectory, home, logPath, rolloutPath, workspace };
}

async function fakeCodexInput(
  local: Awaited<ReturnType<typeof fixture>>,
  options: {
    ignoreProjectUpdate?: boolean;
    missingFromProjectList?: boolean;
    projectPages?: {
      data: { id: string; roots: { path: string }[] }[];
      nextCursor: string | null;
    }[];
    messageMismatch?: {
      role: "assistant" | "user";
      text: string;
      turnIndex: number;
    };
    readTurnCount?: number;
    rolloutPath?: string;
  },
) {
  return {
    args: ["--input-type=module", "--eval", FAKE_CODEX_SERVER],
    command: process.execPath,
    env: {
      ...process.env,
      CHAT_TREE_FAKE_CODEX_CONFIG: JSON.stringify({
        ignoreProjectUpdate: options.ignoreProjectUpdate,
        missingFromProjectList: options.missingFromProjectList,
        projectPages: options.projectPages,
        projectId: PROJECT_ID,
        messageMismatch: options.messageMismatch,
        readTurnCount: options.readTurnCount,
        rolloutPath: options.rolloutPath ?? local.rolloutPath,
        sessionId: SESSION_ID,
      }),
      CHAT_TREE_FAKE_CODEX_LOG: local.logPath,
    },
  };
}

async function recordedRequests(logPath: string) {
  return (await readFile(logPath, "utf8"))
    .trim()
    .split("\n")
    .filter(Boolean)
    .map(
      (line) =>
        JSON.parse(line) as { method: string; params: Record<string, unknown> },
    );
}

describe("importCodexConversation", () => {
  it("registers the existing native project and verifies membership without a portable export package", async () => {
    const local = await fixture();
    const turns = [
      { prompt: "First prompt", response: "First response" },
      { prompt: "Second prompt", response: "Second response" },
    ];
    const processInput = await fakeCodexInput(local, {});

    const result = await importCodexConversation({
      ...processInput,
      cwd: local.workspace,
      title: "Imported conversation",
      turns,
    });

    expect(result).toEqual({ sessionId: SESSION_ID });
    await expect(readdir(local.exportDirectory)).resolves.toEqual([]);
    const requests = await recordedRequests(local.logPath);
    expect(requests.map((request) => request.method)).toEqual([
      "initialize",
      "thread/import",
      "thread/read",
      "project/list",
      "thread/metadata/update",
      "thread/read",
      "thread/list",
    ]);
    expect(requests).toContainEqual({
      method: "thread/import",
      params: { cwd: local.workspace, title: "Imported conversation", turns },
    });
    expect(requests).toContainEqual({
      method: "thread/read",
      params: { includeTurns: true, threadId: SESSION_ID },
    });
    expect(requests).toContainEqual({
      method: "thread/metadata/update",
      params: { threadId: SESSION_ID, projectId: PROJECT_ID },
    });
    expect(requests).toContainEqual({
      method: "thread/list",
      params: {
        cwd: local.workspace,
        projectId: PROJECT_ID,
        limit: 100,
        sortKey: "created_at",
        archived: false,
        sourceKinds: [],
        useStateDbOnly: true,
      },
    });
    expect(requests.map((request) => request.method)).not.toContain(
      "turn/start",
    );
  });

  it("finds an exact project root on a later page instead of choosing its parent", async () => {
    const local = await fixture();
    const processInput = await fakeCodexInput(local, {
      projectPages: [
        {
          data: [{ id: "parent-project", roots: [{ path: local.home }] }],
          nextCursor: "next",
        },
        {
          data: [{ id: PROJECT_ID, roots: [{ path: local.workspace }] }],
          nextCursor: null,
        },
      ],
    });
    await importCodexConversation({
      ...processInput,
      cwd: local.workspace,
      title: "Imported",
      turns: [{ prompt: "Prompt", response: "Response" }],
    });
    const requests = await recordedRequests(local.logPath);
    expect(
      requests
        .filter((request) => request.method === "project/list")
        .map((request) => request.params.cursor),
    ).toEqual([null, "next"]);
    expect(
      requests.some((request) => request.method === "project/create"),
    ).toBe(false);
    expect(requests).toContainEqual({
      method: "thread/metadata/update",
      params: { threadId: SESSION_ID, projectId: PROJECT_ID },
    });
  });

  it("creates a project for a new directory using a stable idempotency key", async () => {
    const local = await fixture();
    const processInput = await fakeCodexInput(local, {
      projectPages: [{ data: [], nextCursor: null }],
    });
    const input = {
      ...processInput,
      cwd: local.workspace,
      title: "Imported",
      turns: [{ prompt: "Prompt", response: "Response" }],
    };
    await importCodexConversation(input);
    await importCodexConversation(input);
    const requests = await recordedRequests(local.logPath);
    const creates = requests.filter(
      (request) => request.method === "project/create",
    );
    expect(creates).toHaveLength(2);
    expect(creates[0]!.params).toEqual({
      name: "workspace",
      roots: [{ path: local.workspace }],
      idempotencyKey: expect.stringMatching(
        /^thinkdeepwide-native-export:[a-f0-9]{64}$/,
      ),
    });
    expect(creates[1]!.params).toEqual(creates[0]!.params);
  });

  it.each([
    { ignoreProjectUpdate: true },
    { missingFromProjectList: true },
    {
      projectPages: [
        { data: [], nextCursor: "same" },
        { data: [], nextCursor: "same" },
      ],
    },
  ])(
    "fails and deletes only its imported session when project registration cannot be verified: %j",
    async (options) => {
      const local = await fixture();
      const processInput = await fakeCodexInput(local, options);
      await expect(
        importCodexConversation({
          ...processInput,
          cwd: local.workspace,
          title: "Imported",
          turns: [{ prompt: "Prompt", response: "Response" }],
        }),
      ).rejects.toThrow();
      const requests = await recordedRequests(local.logPath);
      expect(requests.at(-1)).toEqual({
        method: "thread/delete",
        params: { threadId: SESSION_ID },
      });
      expect(
        requests.filter((request) => request.method === "thread/delete"),
      ).toHaveLength(1);
      expect(
        requests.some((request) => request.method === "project/delete"),
      ).toBe(false);
    },
  );

  it("deletes only the imported session when thread/read is incomplete", async () => {
    const local = await fixture();
    const turns = [
      { prompt: "First prompt", response: "First response" },
      { prompt: "Second prompt", response: "Second response" },
    ];
    const processInput = await fakeCodexInput(local, {
      readTurnCount: 1,
    });

    await expect(
      importCodexConversation({
        ...processInput,
        cwd: local.workspace,
        title: "Imported conversation",
        turns,
      }),
    ).rejects.toThrow(
      "Codex did not reconstruct every imported conversation turn.",
    );

    const requests = await recordedRequests(local.logPath);
    expect(requests.map((request) => request.method)).toEqual([
      "initialize",
      "thread/import",
      "thread/read",
      "thread/delete",
    ]);
    expect(requests.at(-1)).toEqual({
      method: "thread/delete",
      params: { threadId: SESSION_ID },
    });
    await expect(readdir(local.exportDirectory)).resolves.toEqual([]);
  });

  it("deletes the imported session when thread/read changes user or assistant text", async () => {
    const turns = [
      { prompt: "First prompt", response: "First response" },
      { prompt: "Second prompt", response: "Second response" },
    ];

    for (const messageMismatch of [
      { role: "user" as const, text: "Wrong user text", turnIndex: 1 },
      {
        role: "assistant" as const,
        text: "Wrong assistant text",
        turnIndex: 1,
      },
    ]) {
      const local = await fixture();
      const processInput = await fakeCodexInput(local, { messageMismatch });

      await expect(
        importCodexConversation({
          ...processInput,
          cwd: local.workspace,
          title: "Imported conversation",
          turns,
        }),
      ).rejects.toThrow(
        "Codex did not reconstruct imported message text for turn 2.",
      );

      const requests = await recordedRequests(local.logPath);
      expect(requests.map((request) => request.method)).toEqual([
        "initialize",
        "thread/import",
        "thread/read",
        "thread/delete",
      ]);
      expect(requests.at(-1)).toEqual({
        method: "thread/delete",
        params: { threadId: SESSION_ID },
      });
      await expect(readdir(local.exportDirectory)).resolves.toEqual([]);
    }
  });

  it("does not spawn or write when the caller has already aborted", async () => {
    const local = await fixture();
    const markerPath = join(local.home, "spawned");
    const controller = new AbortController();
    controller.abort();

    await expect(
      importCodexConversation({
        args: [
          "--eval",
          `require(\"node:fs\").writeFileSync(${JSON.stringify(markerPath)}, \"spawned\")`,
        ],
        command: "node",
        cwd: local.workspace,
        env: process.env,
        signal: controller.signal,
        title: "Imported conversation",
        turns: [{ prompt: "Prompt", response: "Response" }],
      }),
    ).rejects.toMatchObject({ name: "AbortError" });

    await expect(access(markerPath)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readdir(local.exportDirectory)).resolves.toEqual([]);
  });
});
