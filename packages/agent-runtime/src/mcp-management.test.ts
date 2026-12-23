import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAgentRuntime } from "./runtime.js";
import {
  createScriptedEchoLaunch,
  fullRuntimeOptions,
  waitForRuntimeState,
} from "./test/runtime-test-harness.js";
import type { AgentRuntime, AgentRuntimeBridgeLaunch } from "./types.js";

interface RecordedRequest {
  method: string;
  params?: unknown;
}

const testBridgeBundleDir = fileURLToPath(
  new URL("../dist/test-bridges/", import.meta.url),
);

const fakeMcpBridgeSource = String.raw`
import { appendFileSync } from "node:fs";

let pluginId = "";
let recordPath = "";
const waitCounts = new Map();

function objectOrEmpty(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value
    : {};
}

function writeMessage(message) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
}

function recordRequest(request) {
  if (!recordPath) return;
  const params = objectOrEmpty(request.params);
  const providerOptions = objectOrEmpty(
    params.providerOptions || objectOrEmpty(params.options).providerOptions,
  );
  if (typeof providerOptions.recordPath === "string") {
    recordPath = providerOptions.recordPath;
  }
  if (!recordPath) return;
  const entry = JSON.stringify({ method: request.method, params: request.params });
  appendFileSync(recordPath, entry + "\n");
}

function sendResult(id, result) {
  writeMessage({ id, result });
}

function operation(params, state) {
  const threadId = typeof params.threadId === "string" ? params.threadId : null;
  return {
    id: params.operationId,
    serverName: params.name || "server",
    threadId,
    state,
    error: null,
    startedAt: 1,
    completedAt: state === "pending" ? null : 2,
  };
}

function waitDelay(operationId, count) {
  if (operationId === "op-repeat") return count === 1 ? 20 : 300;
  return 200;
}

export const experimental_providerBridge = {
  experimental_apiVersion: 1,
  start(context) {
    pluginId = context.pluginId;
    recordPath = context.dataDir + "/requests.ndjson";
  },
  handleLine(line) {
    let request;
    try {
      request = JSON.parse(line);
    } catch {
      return;
    }
    recordRequest(request);
    const params = objectOrEmpty(request.params);
    switch (request.method) {
      case "initialize":
        sendResult(request.id, {
          protocolVersion: 2,
          capabilities: {
            grammarVersions: [2, 3],
            mcpManagement: pluginId !== "mcp-unsupported",
            sessionRestore: true,
          },
        });
        return;
      case "thread/start":
      case "thread/resume":
        sendResult(request.id, {
          providerThreadId: "provider-" + params.threadId,
          sessionRestorable: true,
        });
        return;
      case "thread/stop":
        sendResult(request.id, { providerCheckpointId: null });
        return;
      case "thread/archive":
      case "thread/delete":
      case "thread/unarchive":
        sendResult(request.id, {});
        return;
      case "provider/mcp/list":
        sendResult(request.id, {
          supported: true,
          servers: [
            {
              name: "server",
              pluginId: null,
              runtimeStatus: "connected",
              authStatus: "oAuth",
              toolNames: [],
              resourceCount: 0,
              resourceTemplateCount: 0,
            },
          ],
          nextCursor: null,
          operations: [],
        });
        return;
      case "provider/mcp/oauth/login":
        sendResult(request.id, {
          supported: true,
          authorizationUrl: "https://example.test/oauth",
          operation: {
            ...operation(
              {
                ...params,
                operationId: "op-" + params.name,
              },
              "pending",
            ),
            serverName: params.name,
          },
        });
        return;
      case "provider/mcp/oauth/cancel":
        sendResult(request.id, {
          supported: true,
          operation: operation(params, "cancelled"),
        });
        return;
      case "provider/mcp/oauth/wait": {
        const operationId = params.operationId;
        const count = (waitCounts.get(operationId) || 0) + 1;
        waitCounts.set(operationId, count);
        setTimeout(() => {
          sendResult(request.id, {
            supported: true,
            operation: operation(
              { ...params, operationId },
              "succeeded",
            ),
          });
        }, waitDelay(operationId, count));
        return;
      }
      case "provider/mcp/reload":
        sendResult(request.id, { supported: true, reloadedThreadCount: 0 });
        return;
      default:
        writeMessage({
          id: request.id,
          error: { code: -32601, message: "Method not found: " + request.method },
        });
    }
  },
};
`;

function readRecordedRequests(path: string): RecordedRequest[] {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    return [];
  }
  return raw
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as RecordedRequest);
}

async function waitForRecordedMethod(
  path: string,
  method: string,
  count = 1,
): Promise<void> {
  await waitForRuntimeState({
    label: `${method} request ${count}`,
    predicate: () =>
      readRecordedRequests(path).filter((request) => request.method === method)
        .length >= count,
    timeoutMs: 5_000,
  });
}

describe("AgentRuntime MCP management", () => {
  let tmpDir: string;
  const runtimes: AgentRuntime[] = [];
  const dataDirs: string[] = [];

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "bb-runtime-mcp-test-"));
  });

  afterEach(async () => {
    for (const runtime of runtimes.splice(0)) {
      await runtime.shutdown();
    }
    for (const dataDir of dataDirs.splice(0)) {
      rmSync(dataDir, { recursive: true, force: true });
    }
    rmSync(tmpDir, { recursive: true, force: true });
  });

  function createRuntime(): AgentRuntime {
    const runtime = createAgentRuntime({
      bridgeBundleDir: testBridgeBundleDir,
      onEvent: () => undefined,
      onToolCall: async () => ({ contentItems: [], success: true }),
      workspacePath: tmpDir,
    });
    runtimes.push(runtime);
    return runtime;
  }

  function createLaunch(mcpManagement = true): AgentRuntimeBridgeLaunch {
    const launch = createScriptedEchoLaunch({
      modulePath: join(tmpDir, "fake-mcp-bridge.mjs"),
      pluginId: mcpManagement ? "mcp-supported" : "mcp-unsupported",
    });
    if (!dataDirs.includes(launch.dataDir)) {
      dataDirs.push(launch.dataDir);
    }
    writeFileSync(launch.source.artifactPath, fakeMcpBridgeSource);
    return launch;
  }

  async function startThread(
    runtime: AgentRuntime,
    launch: AgentRuntimeBridgeLaunch,
    threadId: string,
  ): Promise<string> {
    const result = await runtime.startThread({
      bridgeLaunch: launch,
      environmentId: "env-1",
      projectId: "project-1",
      providerId: "fake",
      options: fullRuntimeOptions,
      threadId,
    });
    return result.providerThreadId;
  }

  it("uses host maintenance directly and uses only a loaded thread for thread scope", async () => {
    const runtime = createRuntime();
    const launch = createLaunch();
    const recordPath = join(launch.dataDir, "requests.ndjson");

    await expect(
      runtime.providerMcpList({ bridgeLaunch: launch, providerId: "fake" }),
    ).resolves.toMatchObject({ supported: true });
    expect(runtime.hasThread("thread-1")).toBe(false);
    await expect(
      runtime.providerMcpList({
        bridgeLaunch: launch,
        providerId: "fake",
        threadId: "not-loaded",
      }),
    ).rejects.toThrow('No provider associated with thread "not-loaded"');

    await startThread(runtime, launch, "thread-1");
    await expect(
      runtime.providerMcpList({
        bridgeLaunch: launch,
        providerId: "fake",
        threadId: "thread-1",
      }),
    ).resolves.toMatchObject({ supported: true });

    const methods = readRecordedRequests(recordPath).map(
      (request) => request.method,
    );
    expect(methods.slice(0, 2)).toEqual(["initialize", "provider/mcp/list"]);
    expect(methods).toContain("thread/start");
    expect(methods.filter((method) => method === "thread/resume")).toHaveLength(
      0,
    );
    expect(
      methods.filter((method) => method === "provider/mcp/list"),
    ).toHaveLength(2);
  });

  it("returns unsupported when the bridge does not advertise MCP management", async () => {
    const runtime = createRuntime();
    const launch = createLaunch(false);
    const recordPath = join(launch.dataDir, "requests.ndjson");

    await expect(
      runtime.providerMcpList({ bridgeLaunch: launch, providerId: "fake" }),
    ).resolves.toEqual({ supported: false });
    expect(
      readRecordedRequests(recordPath).map((request) => request.method),
    ).toEqual(["initialize"]);
  });

  it("counts a global wait as open work until the operation finishes", async () => {
    const runtime = createRuntime();
    const launch = createLaunch();
    const recordPath = join(launch.dataDir, "requests.ndjson");
    const login = await runtime.providerMcpLogin({
      bridgeLaunch: launch,
      name: "global",
      providerId: "fake",
    });
    if (!login.supported) {
      throw new Error("Expected the fake MCP bridge to support management");
    }

    const waiting = runtime.providerMcpWait({
      bridgeLaunch: launch,
      operationId: login.operation.id,
      providerId: "fake",
    });
    await waitForRecordedMethod(recordPath, "provider/mcp/oauth/wait");
    expect(runtime.hasOpenBackgroundWork()).toBe(true);

    await expect(waiting).resolves.toMatchObject({
      supported: true,
      operation: { id: login.operation.id, state: "succeeded" },
    });
    expect(runtime.hasOpenBackgroundWork()).toBe(false);
  });

  it("keeps an idle thread while its MCP wait is pending, then releases it", async () => {
    const runtime = createRuntime();
    const launch = createLaunch();
    const recordPath = join(launch.dataDir, "requests.ndjson");
    await startThread(runtime, launch, "thread-slow");
    const login = await runtime.providerMcpLogin({
      bridgeLaunch: launch,
      name: "slow",
      providerId: "fake",
      threadId: "thread-slow",
    });
    if (!login.supported) {
      throw new Error("Expected the fake MCP bridge to support management");
    }

    const waiting = runtime.providerMcpWait({
      bridgeLaunch: launch,
      operationId: login.operation.id,
      providerId: "fake",
      threadId: "thread-slow",
    });
    await waitForRecordedMethod(recordPath, "provider/mcp/oauth/wait");
    expect(runtime.hasOpenBackgroundWork()).toBe(true);

    await expect(
      runtime.reapIdleProviderSessions({
        idleForMs: 0,
        nowMs: Date.now() + 1_000,
      }),
    ).resolves.toEqual({ reapedSessions: [] });
    expect(runtime.hasThread("thread-slow")).toBe(true);

    await waiting;
    expect(runtime.hasOpenBackgroundWork()).toBe(false);
    await expect(
      runtime.reapIdleProviderSessions({
        idleForMs: 0,
        nowMs: Date.now() + 1_000,
      }),
    ).resolves.toMatchObject({
      reapedSessions: [expect.objectContaining({ threadId: "thread-slow" })],
    });
    expect(runtime.hasThread("thread-slow")).toBe(false);
  });

  it("keeps an idle thread while any repeated wait remains pending", async () => {
    const runtime = createRuntime();
    const launch = createLaunch();
    const recordPath = join(launch.dataDir, "requests.ndjson");
    await startThread(runtime, launch, "thread-repeat");
    const login = await runtime.providerMcpLogin({
      bridgeLaunch: launch,
      name: "repeat",
      providerId: "fake",
      threadId: "thread-repeat",
    });
    if (!login.supported) {
      throw new Error("Expected the fake MCP bridge to support management");
    }

    const firstWait = runtime.providerMcpWait({
      bridgeLaunch: launch,
      operationId: login.operation.id,
      providerId: "fake",
      threadId: "thread-repeat",
    });
    const secondWait = runtime.providerMcpWait({
      bridgeLaunch: launch,
      operationId: login.operation.id,
      providerId: "fake",
      threadId: "thread-repeat",
    });
    await waitForRecordedMethod(recordPath, "provider/mcp/oauth/wait", 2);

    await firstWait;
    expect(runtime.hasOpenBackgroundWork()).toBe(true);
    await expect(
      runtime.reapIdleProviderSessions({
        idleForMs: 0,
        nowMs: Date.now() + 1_000,
      }),
    ).resolves.toEqual({ reapedSessions: [] });
    expect(runtime.hasThread("thread-repeat")).toBe(true);

    await secondWait;
    expect(runtime.hasOpenBackgroundWork()).toBe(false);
    await expect(
      runtime.reapIdleProviderSessions({
        idleForMs: 0,
        nowMs: Date.now() + 1_000,
      }),
    ).resolves.toMatchObject({
      reapedSessions: [expect.objectContaining({ threadId: "thread-repeat" })],
    });
    expect(runtime.hasThread("thread-repeat")).toBe(false);
  });
});
