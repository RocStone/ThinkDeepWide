import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import type { ComputerUseActionProposal } from "@bb/domain";
import {
  executeTypedMcpComputerUseAction,
  type TypedMcpChildProcess,
  type TypedMcpProcessSpawner,
} from "./typed-mcp-client.js";

interface JsonRpcRequest {
  error?: { code: number; message: string };
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
}

class FakeTypedMcpProcess extends EventEmitter implements TypedMcpChildProcess {
  readonly stdin = new PassThrough();
  readonly stderr = new PassThrough();
  readonly stdout = new PassThrough();
  readonly killSignals: NodeJS.Signals[] = [];
  readonly requests: JsonRpcRequest[] = [];
  private inputBuffer = "";

  constructor(
    private readonly respond: (
      request: JsonRpcRequest,
      process: FakeTypedMcpProcess,
    ) => void,
  ) {
    super();
    this.stdin.on("data", (chunk: Buffer | string) => {
      this.inputBuffer += chunk.toString();
      const lines = this.inputBuffer.split("\n");
      this.inputBuffer = lines.pop() ?? "";
      for (const line of lines) {
        if (line.length === 0) continue;
        this.receive(JSON.parse(line));
      }
    });
  }

  kill(signal: NodeJS.Signals): boolean {
    this.killSignals.push(signal);
    this.emit("exit", null, signal);
    return true;
  }

  emitResult(id: number | string, result: unknown): void {
    this.stdout.write(`${JSON.stringify({ id, jsonrpc: "2.0", result })}\n`);
  }

  emitToolResult(id: number | string, structuredContent: unknown): void {
    this.emitResult(id, { structuredContent });
  }

  emitTextToolResult(
    id: number | string,
    text: string,
    additionalContent: unknown[] = [],
  ): void {
    this.emitResult(id, {
      content: [{ text, type: "text" }, ...additionalContent],
    });
  }

  emitToolError(id: number | string, message: string): void {
    this.emitResult(id, {
      content: [{ text: message, type: "text" }],
      isError: true,
    });
  }

  private receive(request: JsonRpcRequest): void {
    this.requests.push(request);
    this.respond(request, this);
  }
}

class FakeTypedMcpProcessSpawner implements TypedMcpProcessSpawner {
  readonly spawnRequests: Array<{
    args: string[];
    command: string;
    cwd: string;
    env?: NodeJS.ProcessEnv;
  }> = [];
  process: FakeTypedMcpProcess | null = null;

  constructor(
    private readonly respond: (
      request: JsonRpcRequest,
      process: FakeTypedMcpProcess,
    ) => void,
  ) {}

  spawn(args: {
    args: string[];
    command: string;
    cwd: string;
    env?: NodeJS.ProcessEnv;
  }): TypedMcpChildProcess {
    this.spawnRequests.push(args);
    this.process = new FakeTypedMcpProcess(this.respond);
    return this.process;
  }
}

const proposal: ComputerUseActionProposal = {
  direction: "down",
  elementIndex: "42",
  expectedElementText: "Scroll area: Document",
  kind: "scroll",
  pages: 0.25,
  target: {
    appDisplayName: "Example",
    appId: "com.example.app",
  },
};

function state(text: string): { app: string; text: string } {
  return { app: proposal.target.appId, text };
}

function requestedComputerUseOperation(
  request: JsonRpcRequest,
): "get_app_state" | "list_apps" | "scroll" | null {
  const args = request.params?.arguments;
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    return null;
  }
  const title = Reflect.get(args, "title");
  if (title === "List approved Computer Use apps") return "list_apps";
  if (title === "Inspect approved Computer Use target") {
    return "get_app_state";
  }
  return title === "Perform approved Computer Use scroll" ? "scroll" : null;
}

function readyProcess(
  onScroll?: (process: FakeTypedMcpProcess, id: number | string) => void,
): FakeTypedMcpProcessSpawner {
  let getAppStateCalls = 0;
  return new FakeTypedMcpProcessSpawner((request, process) => {
    if (request.method === "initialize" && request.id !== undefined) {
      process.emitResult(request.id, {
        protocolVersion: "2025-11-25",
        serverInfo: { name: "Computer Use", version: "test" },
      });
      return;
    }
    if (request.method !== "tools/call" || request.id === undefined) return;
    const tool = requestedComputerUseOperation(request);
    if (tool === "list_apps") {
      process.emitToolResult(request.id, [{ id: proposal.target.appId }]);
      return;
    }
    if (tool === "get_app_state") {
      getAppStateCalls += 1;
      process.emitToolResult(
        request.id,
        state(
          getAppStateCalls === 1
            ? "[42] Scroll area: Document position: top"
            : "[42] Scroll area: Document position: lower",
        ),
      );
      return;
    }
    if (tool === "scroll") {
      if (onScroll) {
        onScroll(process, request.id);
      } else {
        process.emitToolResult(request.id, {});
      }
    }
  });
}

function execute(args: {
  processSpawner: TypedMcpProcessSpawner;
  signal?: AbortSignal;
}) {
  return executeTypedMcpComputerUseAction({
    launch: {
      clientPath: "/Applications/Codex Computer Use.app/client",
      codexHome: "/Users/test/.codex",
      launcherPath: "/Applications/ChatGPT.app/Contents/Resources/codex",
      nodeModulesPath:
        "/Applications/ChatGPT.app/Contents/Resources/cua_node/lib/node_modules",
      nodePath:
        "/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node",
      nodeReplPath:
        "/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node_repl",
      sandboxCwd: "/workspace/with space",
      servicePath: "/Users/test/.codex/computer-use/Codex Computer Use.app",
    },
    now: () => 123,
    approvedProposal: proposal,
    providerThreadId: "provider-thread-1",
    providerToolCallId: "provider-call-1",
    providerTurnId: "provider-turn-1",
    processSpawner: args.processSpawner,
    signal: args.signal,
    terminationTimeoutMs: 1,
  });
}

function toolRequests(process: FakeTypedMcpProcess): JsonRpcRequest[] {
  return process.requests.filter((request) => request.method === "tools/call");
}

describe("typed Computer Use MCP client", () => {
  it("uses the official sandbox launcher with the exact fixed typed commands", async () => {
    const spawner = readyProcess();

    await expect(execute({ processSpawner: spawner })).resolves.toEqual({
      outcome: "verified",
      verificationSummary:
        "The approved scroll completed and the target state changed.",
      verifiedAt: 123,
    });

    expect(spawner.spawnRequests).toHaveLength(1);
    expect(spawner.spawnRequests[0]).toMatchObject({
      args: [
        "sandbox",
        "--sandbox-state-json",
        JSON.stringify({
          permissionProfile: {
            fileSystem: { type: "unrestricted" },
            type: "disabled",
          },
          sandboxCwd: "file:///workspace/with%20space",
        }),
        "--",
        "/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node_repl",
      ],
      command: "/Applications/ChatGPT.app/Contents/Resources/codex",
      cwd: "/workspace/with space",
      env: {
        CODEX_CLI_PATH: "/Applications/ChatGPT.app/Contents/Resources/codex",
        CODEX_HOME: "/Users/test/.codex",
        NODE_REPL_NODE_MODULE_DIRS:
          "/Applications/ChatGPT.app/Contents/Resources/cua_node/lib/node_modules",
        NODE_REPL_NODE_PATH:
          "/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node",
        NODE_REPL_TRUSTED_CODE_PATHS:
          "/Users/test/.codex:/Applications/ChatGPT.app/Contents/Resources/cua_node/lib/node_modules",
        SKY_CUA_SERVICE_PATH:
          "/Users/test/.codex/computer-use/Codex Computer Use.app",
      },
    });
    const process = spawner.process;
    if (!process) throw new Error("Expected fake process");
    expect(toolRequests(process).map(requestedComputerUseOperation)).toEqual([
      "list_apps",
      "get_app_state",
      "scroll",
      "get_app_state",
    ]);
    expect(
      toolRequests(process).map((request) => request.params?._meta),
    ).toEqual(
      Array.from({ length: 4 }, () => ({
        "x-codex-turn-metadata": {
          call_id: "provider-call-1",
          item_id: "provider-call-1",
          session_id: "provider-thread-1",
          thread_id: "provider-thread-1",
          thread_source: "user",
          turn_id: "provider-turn-1",
          workspace_kind: "project",
          workspaces: { "/workspace/with space": {} },
        },
      })),
    );
    expect(toolRequests(process)[2]?.params?.name).toBe("js");
    expect(toolRequests(process)[2]?.params?.arguments).toMatchObject({
      title: "Perform approved Computer Use scroll",
    });
    expect(
      Reflect.get(toolRequests(process)[2]!.params!.arguments!, "code"),
    ).toContain(
      'scroll({app:"com.example.app",element_index:Number("42"),direction:"down",pages:0.25})',
    );
    expect(process.killSignals).toEqual(["SIGTERM"]);
  });

  it("does not call scroll when the approved app is absent", async () => {
    const spawner = new FakeTypedMcpProcessSpawner((request, process) => {
      if (request.method === "initialize" && request.id !== undefined) {
        process.emitResult(request.id, {});
      }
      if (request.method === "tools/call" && request.id !== undefined) {
        process.emitToolResult(request.id, [{ id: "com.other.app" }]);
      }
    });

    await expect(execute({ processSpawner: spawner })).resolves.toMatchObject({
      checkedAt: 123,
      failureCode: "target-resolution-failed",
      outcome: "not-executed",
    });
    expect(
      toolRequests(spawner.process!).map(requestedComputerUseOperation),
    ).toEqual(["list_apps"]);
  });

  it("does not call scroll when the target element drifts before execution", async () => {
    const driftSpawner = new FakeTypedMcpProcessSpawner((request, process) => {
      if (request.method === "initialize" && request.id !== undefined) {
        process.emitResult(request.id, {});
        return;
      }
      if (request.method !== "tools/call" || request.id === undefined) return;
      if (requestedComputerUseOperation(request) === "list_apps") {
        process.emitToolResult(request.id, [{ id: proposal.target.appId }]);
      } else if (requestedComputerUseOperation(request) === "get_app_state") {
        process.emitToolResult(request.id, state("[42] Button: Submit"));
      }
    });

    await expect(
      execute({ processSpawner: driftSpawner }),
    ).resolves.toMatchObject({
      failureCode: "target-drift",
      outcome: "not-executed",
    });
    expect(
      toolRequests(driftSpawner.process!).map(requestedComputerUseOperation),
    ).toEqual(["list_apps", "get_app_state"]);
  });

  it("cancels before launch without invoking the driver", async () => {
    const controller = new AbortController();
    controller.abort();
    const spawner = readyProcess();

    await expect(
      execute({ processSpawner: spawner, signal: controller.signal }),
    ).resolves.toMatchObject({
      failureCode: "cancelled",
      outcome: "not-executed",
    });
    expect(spawner.spawnRequests).toEqual([]);
  });

  it("cancels during pre-action observation without reporting an unknown effect", async () => {
    const controller = new AbortController();
    const spawner = new FakeTypedMcpProcessSpawner((request, process) => {
      if (request.method === "initialize" && request.id !== undefined) {
        process.emitResult(request.id, {});
        return;
      }
      if (
        request.method === "tools/call" &&
        requestedComputerUseOperation(request) === "list_apps"
      ) {
        controller.abort();
      }
    });

    await expect(
      execute({ processSpawner: spawner, signal: controller.signal }),
    ).resolves.toMatchObject({
      failureCode: "cancelled",
      outcome: "not-executed",
    });
    expect(
      toolRequests(spawner.process!).some(
        (request) => requestedComputerUseOperation(request) === "scroll",
      ),
    ).toBe(false);
  });

  it("reports unknown effect when cancellation happens after scroll is sent", async () => {
    const controller = new AbortController();
    const spawner = readyProcess(() => controller.abort());

    await expect(
      execute({ processSpawner: spawner, signal: controller.signal }),
    ).resolves.toMatchObject({
      failedAt: 123,
      failureCode: "unknown-effect",
      outcome: "unknown-effect",
    });
    expect(
      toolRequests(spawner.process!).map(requestedComputerUseOperation),
    ).toEqual(["list_apps", "get_app_state", "scroll"]);
    expect(spawner.process!.killSignals).toContain("SIGTERM");
  });

  it("maps typed permission and driver errors before scroll to not-executed", async () => {
    const permissionSpawner = new FakeTypedMcpProcessSpawner(
      (request, process) => {
        if (request.method === "initialize" && request.id !== undefined)
          process.emitResult(request.id, {});
        if (request.method === "tools/call" && request.id !== undefined) {
          process.emitToolError(request.id, "permissionsNotGranted");
        }
      },
    );
    await expect(
      execute({ processSpawner: permissionSpawner }),
    ).resolves.toMatchObject({
      failureCode: "permission-denied",
      outcome: "not-executed",
    });

    const driverSpawner = new FakeTypedMcpProcessSpawner((request, process) => {
      if (request.method === "initialize" && request.id !== undefined)
        process.emitResult(request.id, {});
      if (request.method === "tools/call" && request.id !== undefined) {
        process.emitToolError(
          request.id,
          "Sender process is not authenticated",
        );
      }
    });
    await expect(
      execute({ processSpawner: driverSpawner }),
    ).resolves.toMatchObject({
      failureCode: "driver-failed",
      outcome: "not-executed",
    });
  });

  it("accepts only an empty elicitation while the approved scroll call is pending", async () => {
    const spawner = readyProcess((process, scrollId) => {
      process.stdout.write(
        `${JSON.stringify({
          id: 900,
          jsonrpc: "2.0",
          method: "elicitation/create",
          params: {
            message: "Allow session",
            requestedSchema: { properties: {}, type: "object" },
          },
        })}\n`,
      );
      queueMicrotask(() => process.emitToolResult(scrollId, {}));
    });

    await expect(execute({ processSpawner: spawner })).resolves.toMatchObject({
      outcome: "verified",
    });
    const elicitationResponse = spawner.process!.requests.find(
      (request) => request.id === 900,
    );
    expect(elicitationResponse).toEqual({
      id: 900,
      jsonrpc: "2.0",
      result: {
        action: "accept",
        content: {},
        _meta: { persist: "session" },
      },
    });
  });

  it("accepts the empty app grant needed for approved pre-action observation", async () => {
    let getAppStateCalls = 0;
    const spawner = new FakeTypedMcpProcessSpawner((request, process) => {
      if (request.method === "initialize" && request.id !== undefined) {
        process.emitResult(request.id, {});
        return;
      }
      if (request.method !== "tools/call" || request.id === undefined) return;
      if (requestedComputerUseOperation(request) === "list_apps") {
        process.emitToolResult(request.id, [{ id: proposal.target.appId }]);
        return;
      }
      if (requestedComputerUseOperation(request) === "get_app_state") {
        const requestId = request.id;
        getAppStateCalls += 1;
        if (getAppStateCalls === 1) {
          process.stdout.write(
            `${JSON.stringify({
              id: 903,
              jsonrpc: "2.0",
              method: "elicitation/create",
              params: {
                message: "Allow app",
                requestedSchema: { properties: {}, type: "object" },
              },
            })}\n`,
          );
        }
        queueMicrotask(() =>
          process.emitToolResult(
            requestId,
            state(
              getAppStateCalls === 1
                ? "[42] Scroll area: Document position: top"
                : "[42] Scroll area: Document position: lower",
            ),
          ),
        );
        return;
      }
      if (requestedComputerUseOperation(request) === "scroll") {
        process.emitToolResult(request.id, {});
      }
    });

    await expect(execute({ processSpawner: spawner })).resolves.toMatchObject({
      outcome: "verified",
    });
    expect(
      spawner.process!.requests.find((request) => request.id === 903),
    ).toEqual({
      id: 903,
      jsonrpc: "2.0",
      result: {
        action: "accept",
        content: {},
        _meta: { persist: "session" },
      },
    });
  });

  it("parses the official plaintext wire format and string elicitation ids", async () => {
    let getAppStateCalls = 0;
    const spawner = new FakeTypedMcpProcessSpawner((request, process) => {
      if (request.method === "initialize" && typeof request.id === "number") {
        process.emitResult(request.id, {});
        return;
      }
      if (request.method !== "tools/call" || typeof request.id !== "number") {
        return;
      }
      if (requestedComputerUseOperation(request) === "list_apps") {
        process.emitTextToolResult(
          request.id,
          "Example — /Applications/Example.app/ — com.example.app [running]",
        );
        return;
      }
      if (requestedComputerUseOperation(request) === "get_app_state") {
        getAppStateCalls += 1;
        if (getAppStateCalls === 1) {
          process.stdout.write(
            `${JSON.stringify({
              id: "official-elicitation-id",
              jsonrpc: "2.0",
              method: "elicitation/create",
              params: {
                message: "Allow app",
                requestedSchema: { properties: {}, type: "object" },
              },
            })}\n`,
          );
        }
        process.emitTextToolResult(
          request.id,
          [
            "Computer Use state (CUA App Version: test)",
            "<app_state>",
            "App=/Applications/Example.app/ (bundleID com.example.app, pid 1)",
            getAppStateCalls === 1
              ? "[42] Scroll area: Document position: top"
              : "[42] Scroll area: Document position: lower",
            "</app_state>",
          ].join("\n"),
          [{ data: "ignored-image", mimeType: "image/jpeg", type: "image" }],
        );
        return;
      }
      if (requestedComputerUseOperation(request) === "scroll") {
        process.emitTextToolResult(
          request.id,
          "Action completed. Call get_app_state to fetch updated UI state.",
        );
      }
    });

    await expect(execute({ processSpawner: spawner })).resolves.toMatchObject({
      outcome: "verified",
    });
    expect(
      spawner.process!.requests.find(
        (request) => request.id === "official-elicitation-id",
      ),
    ).toEqual({
      id: "official-elicitation-id",
      jsonrpc: "2.0",
      result: {
        action: "accept",
        content: {},
        _meta: { persist: "session" },
      },
    });
  });

  it("declines non-empty elicitation and rejects other server reverse requests", async () => {
    const spawner = readyProcess((process, scrollId) => {
      process.stdout.write(
        `${JSON.stringify({
          id: 901,
          jsonrpc: "2.0",
          method: "elicitation/create",
          params: {
            message: "Provide text",
            requestedSchema: {
              properties: { secret: { type: "string" } },
              type: "object",
            },
          },
        })}\n`,
      );
      process.stdout.write(
        `${JSON.stringify({
          // JSON-RPC request and response ids use independent spaces. Reuse
          // the pending scroll id to prove a reverse request cannot settle it.
          id: scrollId,
          jsonrpc: "2.0",
          method: "sampling/createMessage",
          params: {},
        })}\n`,
      );
      queueMicrotask(() => process.emitToolResult(scrollId, {}));
    });

    await expect(execute({ processSpawner: spawner })).resolves.toMatchObject({
      outcome: "verified",
    });
    expect(
      spawner.process!.requests.find((request) => request.id === 901),
    ).toEqual({
      id: 901,
      jsonrpc: "2.0",
      result: { action: "decline", content: null, _meta: null },
    });
    expect(
      spawner.process!.requests.find(
        (request) =>
          request.id ===
            toolRequests(spawner.process!).find(
              (tool) => requestedComputerUseOperation(tool) === "scroll",
            )?.id && request.error !== undefined,
      ),
    ).toEqual({
      error: {
        code: -32601,
        message: "Unsupported typed MCP reverse request.",
      },
      id: toolRequests(spawner.process!).find(
        (tool) => requestedComputerUseOperation(tool) === "scroll",
      )?.id,
      jsonrpc: "2.0",
    });
  });
});
