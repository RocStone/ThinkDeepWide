import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createProviderMcpManager,
  type ProviderMcpConnection,
  type ProviderMcpManagementConnectionCallbacks,
  type ProviderMcpSession,
} from "./provider-mcp.js";

type Request = {
  method: string;
  params?: unknown;
};

class FakeAppServer implements ProviderMcpConnection {
  readonly requests: Request[] = [];

  exited = false;

  responseByMethod = new Map<string, unknown>();

  responsePromiseByMethod = new Map<string, Promise<unknown>>();

  requestErrorByMethod = new Map<string, Error>();

  async request<TResult>(args: {
    method: string;
    params?: unknown;
    resultSchema: { parse(value: unknown): TResult };
  }): Promise<TResult> {
    this.requests.push({ method: args.method, params: args.params });
    const requestError = this.requestErrorByMethod.get(args.method);
    if (requestError !== undefined) {
      this.requestErrorByMethod.delete(args.method);
      throw requestError;
    }
    const responsePromise = this.responsePromiseByMethod.get(args.method);
    if (responsePromise !== undefined) {
      this.responsePromiseByMethod.delete(args.method);
      return args.resultSchema.parse(await responsePromise);
    }
    const response = this.responseByMethod.get(args.method);
    return args.resultSchema.parse(response);
  }

  async kill(): Promise<void> {
    this.exited = true;
  }
}

function createHarness(options?: {
  sessions?: ProviderMcpSession[];
  maintenance?: ProviderMcpConnection[];
  now?: () => number;
}) {
  const sessions = options?.sessions ?? [];
  const maintenance = options?.maintenance ?? [];
  let managementCallbacks: ProviderMcpManagementConnectionCallbacks | null =
    null;
  const management = new FakeAppServer();
  const manager = createProviderMcpManager({
    findSession: (threadId) =>
      sessions.find((session) => session.bbThreadId === threadId),
    listSessions: () => sessions,
    listMaintenanceConnections: () => maintenance,
    createManagementConnection: async (callbacks) => {
      managementCallbacks = callbacks;
      return management;
    },
    ...(options?.now === undefined ? {} : { now: options.now }),
  });
  return {
    manager,
    management,
    getManagementCallbacks: () => managementCallbacks,
  };
}

function mcpServer(overrides: Record<string, unknown> = {}) {
  return {
    name: "docs",
    pluginId: null,
    runtimeStatus: null,
    authStatus: "unknown",
    tools: { search: {}, read: {} },
    resources: [{ uri: "docs://one" }],
    resourceTemplates: [],
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("Codex MCP provider bridge", () => {
  it("maps paginated MCP status while preserving a null runtime status", async () => {
    const harness = createHarness();
    harness.management.responseByMethod.set("mcpServerStatus/list", {
      data: [mcpServer()],
      nextCursor: "1",
    });

    await expect(
      harness.manager.list({
        providerId: "codex",
        cursor: "0",
        limit: 1,
      }),
    ).resolves.toEqual({
      supported: true,
      servers: [
        {
          name: "docs",
          pluginId: null,
          runtimeStatus: null,
          authStatus: "unknown",
          toolNames: ["search", "read"],
          resourceCount: 1,
          resourceTemplateCount: 0,
        },
      ],
      nextCursor: "1",
      operations: [],
    });
    expect(harness.management.requests).toEqual([
      {
        method: "mcpServerStatus/list",
        params: { cursor: "0", limit: 1, detail: "full" },
      },
    ]);
  });

  it("uses the existing thread app-server and rejects an unloaded thread", async () => {
    const connection = new FakeAppServer();
    connection.responseByMethod.set("mcpServerStatus/list", {
      data: [mcpServer({ runtimeStatus: "connected" })],
      nextCursor: null,
    });
    const session: ProviderMcpSession = {
      bbThreadId: "bb-thread",
      providerThreadId: "codex-thread",
      connection,
      closing: false,
    };
    const harness = createHarness({ sessions: [session] });

    await expect(
      harness.manager.list({ providerId: "codex", threadId: "bb-thread" }),
    ).resolves.toMatchObject({
      supported: true,
      servers: [{ runtimeStatus: "connected" }],
    });
    expect(connection.requests[0]).toEqual({
      method: "mcpServerStatus/list",
      params: { detail: "full", threadId: "codex-thread" },
    });
    await expect(
      harness.manager.list({ providerId: "codex", threadId: "not-loaded" }),
    ).rejects.toThrow("no active Codex session");
  });

  it("tracks OAuth pending to success and exposes operations without the URL", async () => {
    const harness = createHarness();
    harness.management.responseByMethod.set("mcpServer/oauth/login", {
      authorizationUrl: "https://auth.example.test/authorize?state=secret",
      loginId: "login-success",
    });
    harness.management.responseByMethod.set("mcpServerStatus/list", {
      data: [],
      nextCursor: null,
    });
    const started = await harness.manager.login({
      providerId: "codex",
      name: "docs",
    });
    expect(started).toMatchObject({
      supported: true,
      authorizationUrl: "https://auth.example.test/authorize?state=secret",
      operation: {
        id: "login-success",
        serverName: "docs",
        threadId: null,
        state: "pending",
        error: null,
        completedAt: null,
      },
    });
    const wait = harness.manager.wait({
      providerId: "codex",
      operationId: "login-success",
    });
    harness
      .getManagementCallbacks()
      ?.onNotification("mcpServer/oauthLogin/completed", {
        loginId: "login-success",
        name: "docs",
        threadId: null,
        success: true,
      });
    await expect(wait).resolves.toMatchObject({
      supported: true,
      operation: { id: "login-success", state: "succeeded", error: null },
    });
    const listed = await harness.manager.list({ providerId: "codex" });
    expect(listed).toMatchObject({
      operations: [
        {
          id: "login-success",
          state: "succeeded",
          threadId: null,
        },
      ],
    });
    expect(JSON.stringify(listed)).not.toContain("authorizationUrl");
  });

  it("matches a plugin-native completion with a null login id", async () => {
    const harness = createHarness();
    harness.management.responseByMethod.set("mcpServer/oauth/login", {
      authorizationUrl: "https://auth.example.test/authorize",
      loginId: "login-plugin-native",
    });
    await harness.manager.login({ providerId: "codex", name: "docs" });
    const wait = harness.manager.wait({
      providerId: "codex",
      operationId: "login-plugin-native",
    });
    harness
      .getManagementCallbacks()
      ?.onNotification("mcpServer/oauthLogin/completed", {
        loginId: null,
        name: "docs",
        success: true,
      });
    await expect(wait).resolves.toMatchObject({
      operation: { id: "login-plugin-native", state: "succeeded" },
    });
  });

  it("waits for an Engine cancellation notification and records cancelled", async () => {
    const harness = createHarness();
    harness.management.responseByMethod.set("mcpServer/oauth/login", {
      authorizationUrl: "https://auth.example.test/authorize",
      loginId: "login-cancel",
    });
    harness.management.responseByMethod.set("mcpServer/oauth/cancel", {
      status: "cancelled",
    });
    await harness.manager.login({ providerId: "codex", name: "docs" });
    const cancel = harness.manager.cancel({
      providerId: "codex",
      operationId: "login-cancel",
    });
    await Promise.resolve();
    expect(harness.management.requests).toContainEqual({
      method: "mcpServer/oauth/cancel",
      params: { loginId: "login-cancel" },
    });
    harness
      .getManagementCallbacks()
      ?.onNotification("mcpServer/oauthLogin/completed", {
        loginId: "login-cancel",
        name: "docs",
        threadId: null,
        success: false,
        error: "OAuth login cancelled",
      });
    await expect(cancel).resolves.toMatchObject({
      operation: {
        id: "login-cancel",
        state: "cancelled",
        error: "OAuth login cancelled",
      },
    });
  });

  it("uses the Engine cancellation response to classify a failure completion", async () => {
    const harness = createHarness();
    harness.management.responseByMethod.set("mcpServer/oauth/login", {
      authorizationUrl: "https://auth.example.test/authorize",
      loginId: "login-cancel-classification",
    });
    harness.management.responseByMethod.set("mcpServer/oauth/cancel", {
      status: "completed",
    });
    await harness.manager.login({ providerId: "codex", name: "docs" });

    const cancel = harness.manager.cancel({
      providerId: "codex",
      operationId: "login-cancel-classification",
    });
    harness
      .getManagementCallbacks()
      ?.onNotification("mcpServer/oauthLogin/completed", {
        loginId: "login-cancel-classification",
        name: "docs",
        threadId: null,
        success: false,
        error: "OAuth provider rejected the request",
      });
    await expect(cancel).resolves.toMatchObject({
      operation: {
        id: "login-cancel-classification",
        state: "failed",
        error: "OAuth provider rejected the request",
      },
    });
  });

  it("keeps a completion received before the cancel response authoritative", async () => {
    const harness = createHarness();
    harness.management.responseByMethod.set("mcpServer/oauth/login", {
      authorizationUrl: "https://auth.example.test/authorize",
      loginId: "login-completion-race",
    });
    harness.management.responseByMethod.set("mcpServerStatus/list", {
      data: [],
      nextCursor: null,
    });
    let resolveCancel!: (value: unknown) => void;
    harness.management.responsePromiseByMethod.set(
      "mcpServer/oauth/cancel",
      new Promise((resolve) => {
        resolveCancel = resolve;
      }),
    );
    await harness.manager.login({ providerId: "codex", name: "docs" });

    const cancel = harness.manager.cancel({
      providerId: "codex",
      operationId: "login-completion-race",
    });
    await Promise.resolve();
    harness
      .getManagementCallbacks()
      ?.onNotification("mcpServer/oauthLogin/completed", {
        loginId: "login-completion-race",
        name: "docs",
        threadId: null,
        success: false,
        error: "OAuth provider rejected the request",
      });
    await expect(
      harness.manager.list({ providerId: "codex" }),
    ).resolves.toMatchObject({
      operations: [
        {
          id: "login-completion-race",
          state: "pending",
          error: null,
        },
      ],
    });

    resolveCancel({ status: "completed" });
    await expect(cancel).resolves.toMatchObject({
      operation: {
        id: "login-completion-race",
        state: "failed",
        error: "OAuth provider rejected the request",
      },
    });
  });

  it("blocks same-scope concurrent OAuth logins for one server", async () => {
    const harness = createHarness();
    let resolveLogin!: (value: unknown) => void;
    harness.management.responsePromiseByMethod.set(
      "mcpServer/oauth/login",
      new Promise((resolve) => {
        resolveLogin = resolve;
      }),
    );
    const first = harness.manager.login({
      providerId: "codex",
      name: "docs",
    });
    await Promise.resolve();
    await expect(
      harness.manager.login({ providerId: "codex", name: "docs" }),
    ).rejects.toThrow('already in progress for "docs" in this scope');

    resolveLogin({
      authorizationUrl: "https://auth.example.test/authorize",
      loginId: "login-concurrent",
    });
    await expect(first).resolves.toMatchObject({
      operation: { id: "login-concurrent", state: "pending" },
    });
    harness.manager.shutdown();
  });

  it("allows cancellation to be retried after the cancel request fails", async () => {
    const harness = createHarness();
    harness.management.responseByMethod.set("mcpServer/oauth/login", {
      authorizationUrl: "https://auth.example.test/authorize",
      loginId: "login-cancel-retry",
    });
    harness.management.responseByMethod.set("mcpServer/oauth/cancel", {
      status: "cancelled",
    });
    harness.management.requestErrorByMethod.set(
      "mcpServer/oauth/cancel",
      new Error("cancel request failed"),
    );
    await harness.manager.login({ providerId: "codex", name: "docs" });

    await expect(
      harness.manager.cancel({
        providerId: "codex",
        operationId: "login-cancel-retry",
      }),
    ).rejects.toThrow("cancel request failed");

    const retry = harness.manager.cancel({
      providerId: "codex",
      operationId: "login-cancel-retry",
    });
    harness
      .getManagementCallbacks()
      ?.onNotification("mcpServer/oauthLogin/completed", {
        loginId: "login-cancel-retry",
        name: "docs",
        threadId: null,
        success: false,
        error: "OAuth login cancelled",
      });
    await expect(retry).resolves.toMatchObject({
      operation: { id: "login-cancel-retry", state: "cancelled" },
    });
    expect(
      harness.management.requests.filter(
        ({ method }) => method === "mcpServer/oauth/cancel",
      ),
    ).toHaveLength(2);
  });

  it("records an OAuth failure notification and lets completion win cancellation", async () => {
    const harness = createHarness();
    harness.management.responseByMethod.set("mcpServer/oauth/login", {
      authorizationUrl: "https://auth.example.test/authorize",
      loginId: "login-failure",
    });
    await harness.manager.login({ providerId: "codex", name: "docs" });
    const wait = harness.manager.wait({
      providerId: "codex",
      operationId: "login-failure",
    });
    harness
      .getManagementCallbacks()
      ?.onNotification("mcpServer/oauthLogin/completed", {
        loginId: "login-failure",
        name: "docs",
        threadId: null,
        success: false,
        error: "OAuth provider rejected the request",
      });
    await expect(wait).resolves.toMatchObject({
      operation: {
        id: "login-failure",
        state: "failed",
        error: "OAuth provider rejected the request",
      },
    });

    harness.management.responseByMethod.set("mcpServer/oauth/login", {
      authorizationUrl: "https://auth.example.test/authorize",
      loginId: "login-completed-before-cancel",
    });
    harness.management.responseByMethod.set("mcpServer/oauth/cancel", {
      status: "completed",
    });
    await harness.manager.login({ providerId: "codex", name: "other-docs" });
    const cancel = harness.manager.cancel({
      providerId: "codex",
      operationId: "login-completed-before-cancel",
    });
    await Promise.resolve();
    harness
      .getManagementCallbacks()
      ?.onNotification("mcpServer/oauthLogin/completed", {
        loginId: "login-completed-before-cancel",
        name: "other-docs",
        threadId: null,
        success: true,
      });
    await expect(cancel).resolves.toMatchObject({
      operation: {
        id: "login-completed-before-cancel",
        state: "succeeded",
        error: null,
      },
    });
  });

  it("marks pending OAuth interrupted when the owning connection exits", async () => {
    const connection = new FakeAppServer();
    connection.responseByMethod.set("mcpServer/oauth/login", {
      authorizationUrl: "https://auth.example.test/authorize",
      loginId: "login-interrupted",
    });
    const session: ProviderMcpSession = {
      bbThreadId: "bb-thread",
      providerThreadId: "codex-thread",
      connection,
      closing: false,
    };
    const harness = createHarness({ sessions: [session] });
    await harness.manager.login({
      providerId: "codex",
      threadId: "bb-thread",
      name: "docs",
    });
    const wait = harness.manager.wait({
      providerId: "codex",
      threadId: "bb-thread",
      operationId: "login-interrupted",
    });
    harness.manager.connectionExited(connection);
    await expect(wait).resolves.toMatchObject({
      operation: { state: "interrupted", completedAt: expect.any(Number) },
    });
  });

  it("keeps wait pending beyond the maintenance request timeout", async () => {
    vi.useFakeTimers();
    const harness = createHarness();
    harness.management.responseByMethod.set("mcpServer/oauth/login", {
      authorizationUrl: "https://auth.example.test/authorize",
      loginId: "login-long",
    });
    await harness.manager.login({ providerId: "codex", name: "docs" });
    let settled = false;
    const wait = harness.manager
      .wait({ providerId: "codex", operationId: "login-long" })
      .then(() => {
        settled = true;
      });
    await vi.advanceTimersByTimeAsync(60_001);
    expect(settled).toBe(false);
    harness
      .getManagementCallbacks()
      ?.onNotification("mcpServer/oauthLogin/completed", {
        loginId: "login-long",
        name: "docs",
        threadId: null,
        success: true,
      });
    await wait;
    expect(settled).toBe(true);
  });

  it("reloads each existing session and maintenance connection", async () => {
    const first = new FakeAppServer();
    const second = new FakeAppServer();
    const maintenance = new FakeAppServer();
    const sessions: ProviderMcpSession[] = [
      {
        bbThreadId: "one",
        providerThreadId: "codex-one",
        connection: first,
        closing: false,
      },
      {
        bbThreadId: "two",
        providerThreadId: "codex-two",
        connection: second,
        closing: false,
      },
    ];
    const harness = createHarness({ sessions, maintenance: [maintenance] });
    await expect(
      harness.manager.reload({ providerId: "codex" }),
    ).resolves.toEqual({ supported: true, reloadedThreadCount: 2 });
    expect(first.requests[0]?.method).toBe("config/mcpServer/reload");
    expect(second.requests[0]?.method).toBe("config/mcpServer/reload");
    expect(maintenance.requests[0]?.method).toBe("config/mcpServer/reload");
  });

  it("rejects an unknown operation id", async () => {
    const harness = createHarness();
    await expect(
      harness.manager.wait({
        providerId: "codex",
        operationId: "missing",
      }),
    ).rejects.toThrow('Unknown MCP OAuth operation "missing"');
  });

  it("requires operation requests to use the operation's exact thread scope", async () => {
    const threadConnection = new FakeAppServer();
    threadConnection.responseByMethod.set("mcpServer/oauth/login", {
      authorizationUrl: "https://auth.example.test/authorize",
      loginId: "thread-operation",
    });
    const harness = createHarness({
      sessions: [
        {
          bbThreadId: "bb-thread",
          providerThreadId: "codex-thread",
          connection: threadConnection,
          closing: false,
        },
      ],
    });
    harness.management.responseByMethod.set("mcpServer/oauth/login", {
      authorizationUrl: "https://auth.example.test/authorize",
      loginId: "global-operation",
    });
    await harness.manager.login({ providerId: "codex", name: "global" });
    await harness.manager.login({
      providerId: "codex",
      threadId: "bb-thread",
      name: "thread",
    });

    await expect(
      harness.manager.wait({
        providerId: "codex",
        threadId: "bb-thread",
        operationId: "global-operation",
      }),
    ).rejects.toThrow('does not belong to thread scope "bb-thread"');
    await expect(
      harness.manager.wait({
        providerId: "codex",
        operationId: "thread-operation",
      }),
    ).rejects.toThrow('does not belong to thread scope "global"');
    await expect(
      harness.manager.cancel({
        providerId: "codex",
        operationId: "thread-operation",
      }),
    ).rejects.toThrow('does not belong to thread scope "global"');

    harness.manager.shutdown();
  });

  it("bounds completed operation history and expires it after ten minutes", async () => {
    let now = 0;
    const harness = createHarness({ now: () => now });
    harness.management.responseByMethod.set("mcpServerStatus/list", {
      data: [],
      nextCursor: null,
    });
    for (let index = 0; index < 55; index += 1) {
      const loginId = `login-bounded-${index}`;
      harness.management.responseByMethod.set("mcpServer/oauth/login", {
        authorizationUrl: "https://auth.example.test/authorize",
        loginId,
      });
      await harness.manager.login({
        providerId: "codex",
        name: `docs-${index}`,
      });
      harness
        .getManagementCallbacks()
        ?.onNotification("mcpServer/oauthLogin/completed", {
          loginId,
          name: `docs-${index}`,
          threadId: null,
          success: true,
        });
    }

    const listed = await harness.manager.list({ providerId: "codex" });
    if (!listed.supported) {
      throw new Error("MCP list unexpectedly unsupported");
    }
    expect(listed.operations).toHaveLength(50);

    now = 10 * 60_000 + 1;
    const expired = await harness.manager.list({ providerId: "codex" });
    if (!expired.supported) {
      throw new Error("MCP list unexpectedly unsupported");
    }
    expect(expired.operations).toEqual([]);
  });
});
