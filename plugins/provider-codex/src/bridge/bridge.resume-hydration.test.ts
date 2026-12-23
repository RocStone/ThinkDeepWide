import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createBridgeJsonRpcTestHarness } from "./test-harness.js";
import { handleLine } from "./bridge.js";

const THREAD_ID = "thr_resume_hydration";
const PROVIDER_THREAD_ID = "codex-resume-hydration";
const fakeAppServerPath = fileURLToPath(
  new URL("./fake-codex-app-server.mjs", import.meta.url),
);
const sessionOptions = {
  permissionMode: "full",
  permissionScope: "full",
  approvalReviewer: null,
  permissionEscalation: null,
} as const;

let harness: ReturnType<typeof createBridgeJsonRpcTestHarness>;
let workspaceDir: string;
let requestLogPath: string;

beforeEach(() => {
  workspaceDir = mkdtempSync(join(tmpdir(), "bb-codex-resume-hydration-"));
  requestLogPath = join(workspaceDir, "requests.jsonl");
  const scriptPath = join(workspaceDir, "script.json");
  writeFileSync(scriptPath, JSON.stringify({ requestLogPath }), "utf8");
  vi.stubEnv("BB_CODEX_BRIDGE_APP_SERVER_COMMAND", process.execPath);
  vi.stubEnv(
    "BB_CODEX_BRIDGE_APP_SERVER_ARGS",
    JSON.stringify([fakeAppServerPath, scriptPath]),
  );
  harness = createBridgeJsonRpcTestHarness(handleLine);
});

afterEach(async () => {
  const cleanupId = 993_001;
  harness.sendRequest(cleanupId, "thread/stop", {
    threadId: THREAD_ID,
    providerThreadId: PROVIDER_THREAD_ID,
    intent: "release",
    activeTurnId: null,
  });
  await harness.waitForResponse(cleanupId).catch(() => undefined);
  harness.restore();
  vi.unstubAllEnvs();
  rmSync(workspaceDir, { recursive: true, force: true });
});

it("excludes turn history when it resumes a Codex thread", async () => {
  harness.sendRequest(1, "thread/resume", {
    threadId: THREAD_ID,
    providerThreadId: PROVIDER_THREAD_ID,
    cwd: workspaceDir,
    instructionMode: "append",
    options: { ...sessionOptions },
  });
  expect((await harness.waitForResponse(1)).error).toBeUndefined();

  const requests = readFileSync(requestLogPath, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(requests).toContainEqual({
    method: "thread/resume",
    params: expect.objectContaining({ excludeTurns: true }),
  });
});

it("excludes turn history when it forks a Codex thread", async () => {
  harness.sendRequest(2, "thread/fork", {
    threadId: THREAD_ID,
    sourceProviderThreadId: PROVIDER_THREAD_ID,
    cwd: workspaceDir,
    instructionMode: "append",
    options: { ...sessionOptions },
  });
  expect((await harness.waitForResponse(2)).error).toBeUndefined();

  const requests = readFileSync(requestLogPath, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(requests).toContainEqual({
    method: "thread/fork",
    params: expect.objectContaining({ excludeTurns: true }),
  });
});

it("does not fabricate a backend session for start, resume, or fork", async () => {
  const operations = [
    {
      method: "thread/start",
      params: {
        threadId: "thr_identity_start",
        cwd: workspaceDir,
        instructionMode: "append",
        options: { ...sessionOptions },
      },
    },
    {
      method: "thread/resume",
      params: {
        threadId: "thr_identity_resume",
        providerThreadId: "codex-resume-without-backend-session",
        cwd: workspaceDir,
        instructionMode: "append",
        options: { ...sessionOptions },
      },
    },
    {
      method: "thread/fork",
      params: {
        threadId: "thr_identity_fork",
        sourceProviderThreadId: "codex-fork-without-backend-session",
        cwd: workspaceDir,
        instructionMode: "append",
        options: { ...sessionOptions },
      },
    },
  ] as const;

  for (const [index, operation] of operations.entries()) {
    const requestId = 100 + index;
    harness.sendRequest(requestId, operation.method, operation.params);
    const response = await harness.waitForResponse(requestId);
    expect(response.error).toBeUndefined();
    expect(
      (response.result as { providerSessionId?: unknown } | undefined)
        ?.providerSessionId,
    ).toBeUndefined();

    const identity = harness.messages.find(
      (message) =>
        message.method === "thread/identity" &&
        (message.params as { threadId?: string } | undefined)?.threadId ===
          operation.params.threadId,
    );
    expect(identity?.params).toEqual(
      expect.objectContaining({
        threadId: operation.params.threadId,
        sessionRestorable: true,
      }),
    );
    expect(
      (identity?.params as { providerSessionId?: unknown } | undefined)
        ?.providerSessionId,
    ).toBeUndefined();

    const providerThreadId = (
      response.result as { providerThreadId?: string } | undefined
    )?.providerThreadId;
    if (typeof providerThreadId !== "string") {
      throw new Error(
        `Missing provider thread identity for ${operation.method}`,
      );
    }
    const releaseId = 200 + index;
    harness.sendRequest(releaseId, "thread/stop", {
      threadId: operation.params.threadId,
      providerThreadId,
      intent: "release",
      activeTurnId: null,
    });
    expect((await harness.waitForResponse(releaseId)).error).toBeUndefined();
  }
});

it("forwards native backend sessions for start, resume, and fork", async () => {
  writeFileSync(
    join(workspaceDir, "script.json"),
    JSON.stringify({
      nativeSessionIds: {
        start: "backend-session-start",
        resume: "backend-session-resume",
        fork: "backend-session-fork",
      },
      requestLogPath,
    }),
    "utf8",
  );
  const operations = [
    {
      method: "thread/start",
      params: {
        threadId: "thr_native_session_start",
        cwd: workspaceDir,
        instructionMode: "append",
        options: { ...sessionOptions },
      },
      providerSessionId: "backend-session-start",
    },
    {
      method: "thread/resume",
      params: {
        threadId: "thr_native_session_resume",
        providerThreadId: "codex-resume-with-native-session",
        cwd: workspaceDir,
        instructionMode: "append",
        options: { ...sessionOptions },
      },
      providerSessionId: "backend-session-resume",
    },
    {
      method: "thread/fork",
      params: {
        threadId: "thr_native_session_fork",
        sourceProviderThreadId: "codex-fork-with-native-session",
        cwd: workspaceDir,
        instructionMode: "append",
        options: { ...sessionOptions },
      },
      providerSessionId: "backend-session-fork",
    },
  ] as const;

  for (const [index, operation] of operations.entries()) {
    const requestId = 300 + index;
    harness.sendRequest(requestId, operation.method, operation.params);
    const response = await harness.waitForResponse(requestId);
    expect(response.error).toBeUndefined();
    expect(response.result).toMatchObject({
      providerSessionId: operation.providerSessionId,
      sessionRestorable: true,
    });

    const identities = harness.messages
      .filter(
        (message) =>
          message.method === "thread/identity" &&
          (message.params as { threadId?: string } | undefined)?.threadId ===
            operation.params.threadId,
      )
      .map((message) => message.params);
    expect(identities.at(-1)).toEqual(
      expect.objectContaining({
        threadId: operation.params.threadId,
        providerSessionId: operation.providerSessionId,
        sessionRestorable: true,
      }),
    );

    if (operation.method === "thread/resume") {
      expect(identities).toHaveLength(2);
      expect(identities[0]).not.toHaveProperty("providerSessionId");
    } else {
      expect(identities).toHaveLength(1);
    }

    const providerThreadId = (
      response.result as { providerThreadId?: string } | undefined
    )?.providerThreadId;
    if (typeof providerThreadId !== "string") {
      throw new Error(
        `Missing provider thread identity for ${operation.method}`,
      );
    }
    const releaseId = 400 + index;
    harness.sendRequest(releaseId, "thread/stop", {
      threadId: operation.params.threadId,
      providerThreadId,
      intent: "release",
      activeTurnId: null,
    });
    expect((await harness.waitForResponse(releaseId)).error).toBeUndefined();
  }
});
