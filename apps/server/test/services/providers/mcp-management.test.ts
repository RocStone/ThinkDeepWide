import type { HostDaemonOnlineRpcRequestMessage } from "@bb/host-daemon-contract";
import { describe, expect, it } from "vitest";
import {
  cancelMcpOperation,
  listMcpServers,
} from "../../../src/services/providers/mcp-management.js";
import { registerHostRpcResponder } from "../../helpers/host-rpc.js";
import { seedHostSession, seedThreadFixture } from "../../helpers/seed.js";
import { withTestHarness } from "../../helpers/test-app.js";

function supportedListResult() {
  return {
    supported: true as const,
    servers: [],
    nextCursor: null,
    operations: [],
  };
}

function handleList(request: HostDaemonOnlineRpcRequestMessage) {
  if (request.command.type !== "provider.mcp.list") {
    throw new Error(`Unexpected command ${request.command.type}`);
  }
  return { ok: true as const, result: supportedListResult() };
}

describe("MCP provider management service", () => {
  it("resolves a thread's environment and host scope before listing", async () => {
    await withTestHarness(async (harness) => {
      const fixture = seedThreadFixture(harness, {
        session: { id: "session-mcp-service" },
        thread: { providerId: "codex" },
      });
      const responder = registerHostRpcResponder(harness, {
        hostId: fixture.host.id,
        sessionId: fixture.session.id,
        handle: handleList,
      });

      await expect(
        listMcpServers(harness.deps, {
          hostId: fixture.host.id,
          providerId: "codex",
          threadId: fixture.thread.id,
          cursor: "cursor-1",
          limit: 10,
        }),
      ).resolves.toEqual(supportedListResult());

      expect(responder.requests[0]?.command).toMatchObject({
        environmentId: fixture.environment.id,
        threadId: fixture.thread.id,
        cursor: "cursor-1",
        limit: 10,
      });
    });
  });

  it("rejects a thread whose provider or host does not match the target", async () => {
    await withTestHarness(async (harness) => {
      const fixture = seedThreadFixture(harness, {
        session: { id: "session-mcp-service-mismatch" },
        thread: { providerId: "codex" },
      });
      const other = seedHostSession(harness.deps, { id: "host-mcp-service-other" });

      await expect(
        listMcpServers(harness.deps, {
          hostId: fixture.host.id,
          providerId: "claude-code",
          threadId: fixture.thread.id,
        }),
      ).rejects.toMatchObject({
        status: 409,
        body: { code: "invalid_request" },
      });

      await expect(
        listMcpServers(harness.deps, {
          hostId: other.host.id,
          providerId: "codex",
          threadId: fixture.thread.id,
        }),
      ).rejects.toMatchObject({
        status: 409,
        body: { code: "invalid_request" },
      });
    });
  });

  it("does not retry a failed OAuth cancellation", async () => {
    await withTestHarness(async (harness) => {
      const { host, session } = seedHostSession(harness.deps, {
        id: "host-mcp-service-failure",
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

      await expect(
        cancelMcpOperation(harness.deps, {
          hostId: host.id,
          providerId: "codex",
          operationId: "operation-exact",
        }),
      ).rejects.toMatchObject({
        status: 502,
        body: { code: "oauth_failed" },
      });
      expect(responder.requests).toHaveLength(1);
      expect(responder.requests[0]?.command).toMatchObject({
        operationId: "operation-exact",
      });
    });
  });
});
