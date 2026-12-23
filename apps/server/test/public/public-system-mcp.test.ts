import { markThreadDeleted } from "@bb/db";
import type { HostDaemonOnlineRpcRequestMessage } from "@bb/host-daemon-contract";
import type {
  ProviderMcpListResult,
  ProviderMcpLoginResult,
  ProviderMcpOperationResult,
  ProviderMcpReloadResult,
} from "@bb/server-contract";
import { describe, expect, it } from "vitest";
import { registerHostRpcResponder } from "../helpers/host-rpc.js";
import { readJson } from "../helpers/json.js";
import { seedHost, seedHostSession, seedThreadFixture } from "../helpers/seed.js";
import { withTestHarness } from "../helpers/test-app.js";

const LIST_RESULT: ProviderMcpListResult = {
  supported: true,
  servers: [
    {
      name: "github",
      pluginId: "official-github",
      runtimeStatus: "connected",
      authStatus: "oAuth",
      toolNames: ["search"],
      resourceCount: 2,
      resourceTemplateCount: 1,
    },
  ],
  nextCursor: "next-page",
  operations: [],
};

const LOGIN_RESULT: ProviderMcpLoginResult = {
  supported: true,
  authorizationUrl: "https://oauth.example.test/authorize?state=test",
  operation: {
    id: "operation-login",
    serverName: "github",
    threadId: "thread-mcp",
    state: "pending",
    error: null,
    startedAt: 100,
    completedAt: null,
  },
};

const CANCEL_RESULT: ProviderMcpOperationResult = {
  supported: true,
  operation: {
    id: "operation-exact",
    serverName: "github",
    threadId: null,
    state: "cancelled",
    error: null,
    startedAt: 100,
    completedAt: 200,
  },
};

const RELOAD_RESULT: ProviderMcpReloadResult = {
  supported: true,
  reloadedThreadCount: 2,
};

function respondToMcpRequest(
  request: HostDaemonOnlineRpcRequestMessage,
): {
  ok: true;
  result:
    | ProviderMcpListResult
    | ProviderMcpLoginResult
    | ProviderMcpOperationResult
    | ProviderMcpReloadResult;
} {
  switch (request.command.type) {
    case "provider.mcp.list":
      return { ok: true, result: LIST_RESULT };
    case "provider.mcp.oauth.login":
      return { ok: true, result: LOGIN_RESULT };
    case "provider.mcp.oauth.cancel":
      return { ok: true, result: CANCEL_RESULT };
    case "provider.mcp.reload":
      return { ok: true, result: RELOAD_RESULT };
    default:
      throw new Error(`Unexpected command ${request.command.type}`);
  }
}

describe("system MCP management routes", () => {
  it("lists with a thread environment and transparently forwards pagination", async () => {
    await withTestHarness(async (harness) => {
      const fixture = seedThreadFixture(harness, {
        session: { id: "session-mcp" },
        thread: { providerId: "codex" },
      });
      const responder = registerHostRpcResponder(harness, {
        hostId: fixture.host.id,
        sessionId: fixture.session.id,
        handle: respondToMcpRequest,
      });

      const response = await harness.app.request(
        `/api/v1/system/mcp-servers?hostId=${fixture.host.id}&providerId=codex&threadId=${fixture.thread.id}&cursor=page-2&limit=2`,
      );

      expect(response.status).toBe(200);
      expect(await readJson(response)).toEqual(LIST_RESULT);
      expect(responder.requests).toHaveLength(1);
      const command = responder.requests[0]?.command;
      expect(command).toMatchObject({
        type: "provider.mcp.list",
        providerId: "codex",
        threadId: fixture.thread.id,
        environmentId: fixture.environment.id,
        cursor: "page-2",
        limit: 2,
      });
    });
  });

  it("uses maintenance scope without creating or selecting a thread", async () => {
    await withTestHarness(async (harness) => {
      const { host, session } = seedHostSession(harness.deps, {
        id: "host-maintenance",
        name: "maintenance",
      });
      const responder = registerHostRpcResponder(harness, {
        hostId: host.id,
        sessionId: session.id,
        handle: respondToMcpRequest,
      });

      const response = await harness.app.request(
        `/api/v1/system/mcp-servers?hostId=${host.id}&providerId=codex`,
      );

      expect(response.status).toBe(200);
      expect(await readJson(response)).toEqual(LIST_RESULT);
      expect(responder.requests[0]?.command).toMatchObject({
        type: "provider.mcp.list",
        providerId: "codex",
      });
      expect(responder.requests[0]?.command).not.toHaveProperty("threadId");
      expect(responder.requests[0]?.command).not.toHaveProperty(
        "environmentId",
      );
    });
  });

  it("returns OAuth URL, cancels the exact operation, and reports reload confirmation", async () => {
    await withTestHarness(async (harness) => {
      const fixture = seedThreadFixture(harness, {
        session: { id: "session-mcp-mutations" },
        thread: { providerId: "codex" },
      });
      const responder = registerHostRpcResponder(harness, {
        hostId: fixture.host.id,
        sessionId: fixture.session.id,
        handle: respondToMcpRequest,
      });

      const loginResponse = await harness.app.request(
        "/api/v1/system/mcp-servers/oauth",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            hostId: fixture.host.id,
            providerId: "codex",
            threadId: fixture.thread.id,
            name: "github",
          }),
        },
      );
      expect(loginResponse.status).toBe(200);
      expect(await readJson(loginResponse)).toEqual(LOGIN_RESULT);

      const cancelResponse = await harness.app.request(
        "/api/v1/system/mcp-servers/oauth/cancel",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            hostId: fixture.host.id,
            providerId: "codex",
            threadId: fixture.thread.id,
            operationId: "operation-exact",
          }),
        },
      );
      expect(cancelResponse.status).toBe(200);
      expect(await readJson(cancelResponse)).toEqual(CANCEL_RESULT);

      const reloadResponse = await harness.app.request(
        "/api/v1/system/mcp-servers/reload",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            hostId: fixture.host.id,
            providerId: "codex",
          }),
        },
      );
      expect(reloadResponse.status).toBe(200);
      expect(await readJson(reloadResponse)).toEqual(RELOAD_RESULT);

      expect(
        responder.requests.map((request) => request.command.type),
      ).toEqual([
        "provider.mcp.oauth.login",
        "provider.mcp.oauth.cancel",
        "provider.mcp.reload",
      ]);
      expect(responder.requests[0]?.command).toMatchObject({
        name: "github",
        threadId: fixture.thread.id,
        environmentId: fixture.environment.id,
      });
      expect(responder.requests[1]?.command).toMatchObject({
        operationId: "operation-exact",
      });
      expect(responder.requests[2]?.command).not.toHaveProperty("threadId");
    });
  });

  it("preserves unsupported status from the provider bridge", async () => {
    await withTestHarness(async (harness) => {
      const { host, session } = seedHostSession(harness.deps, {
        id: "host-mcp-unsupported",
      });
      const responder = registerHostRpcResponder(harness, {
        hostId: host.id,
        sessionId: session.id,
        handle: () => ({ ok: true, result: { supported: false } }),
      });

      const response = await harness.app.request(
        `/api/v1/system/mcp-servers?hostId=${host.id}&providerId=codex`,
      );

      expect(response.status).toBe(200);
      expect(await readJson(response)).toEqual({ supported: false });
      expect(responder.requests).toHaveLength(1);
    });
  });

  it("rejects deleted, cross-provider, and cross-host thread targets", async () => {
    await withTestHarness(async (harness) => {
      const fixture = seedThreadFixture(harness, {
        session: { id: "session-mcp-target" },
        thread: { providerId: "codex" },
      });
      const other = seedHostSession(harness.deps, { id: "host-mcp-other" });
      const responder = registerHostRpcResponder(harness, {
        hostId: fixture.host.id,
        sessionId: fixture.session.id,
        handle: respondToMcpRequest,
      });

      const providerMismatch = await harness.app.request(
        `/api/v1/system/mcp-servers?hostId=${fixture.host.id}&providerId=claude-code&threadId=${fixture.thread.id}`,
      );
      expect(providerMismatch.status).toBe(409);
      expect(await readJson(providerMismatch)).toMatchObject({
        code: "invalid_request",
      });

      const hostMismatch = await harness.app.request(
        `/api/v1/system/mcp-servers?hostId=${other.host.id}&providerId=codex&threadId=${fixture.thread.id}`,
      );
      expect(hostMismatch.status).toBe(409);
      expect(await readJson(hostMismatch)).toMatchObject({
        code: "invalid_request",
      });

      markThreadDeleted(harness.deps.db, harness.deps.hub, {
        threadId: fixture.thread.id,
        deletedAt: 123,
      });
      const deleted = await harness.app.request(
        `/api/v1/system/mcp-servers?hostId=${fixture.host.id}&providerId=codex&threadId=${fixture.thread.id}`,
      );
      expect(deleted.status).toBe(404);
      expect(await readJson(deleted)).toMatchObject({
        code: "thread_not_found",
      });
      expect(responder.requests).toHaveLength(0);
    });
  });

  it("reports an offline host accurately and does not retry mutations", async () => {
    await withTestHarness(async (harness) => {
      const host = seedHost(harness.deps, { id: "host-mcp-offline" });
      const offline = await harness.app.request(
        `/api/v1/system/mcp-servers?hostId=${host.id}&providerId=codex`,
      );
      expect(offline.status).toBe(502);
      expect(await readJson(offline)).toMatchObject({
        code: "host_unavailable",
      });
    });

    await withTestHarness(async (harness) => {
      const { host, session } = seedHostSession(harness.deps, {
        id: "host-mcp-failure",
      });
      const responder = registerHostRpcResponder(harness, {
        hostId: host.id,
        sessionId: session.id,
        handle: () => ({
          ok: false,
          errorCode: "oauth_failed",
          errorMessage: "OAuth failed",
        }),
      });
      const response = await harness.app.request(
        "/api/v1/system/mcp-servers/oauth/cancel",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            hostId: host.id,
            providerId: "codex",
            operationId: "operation-exact",
          }),
        },
      );
      expect(response.status).toBe(502);
      expect(await readJson(response)).toMatchObject({
        code: "oauth_failed",
        message: "OAuth failed",
      });
      expect(responder.requests).toHaveLength(1);
    });
  });
});
