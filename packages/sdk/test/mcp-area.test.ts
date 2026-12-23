import { describe, expect, it } from "vitest";
import { createBbSdk } from "../src/core.js";
import { createHttpTransport } from "../src/transport-http.js";
import type { FetchImplementation } from "../src/response.js";

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

describe("@bb/sdk mcp area", () => {
  it("maps all MCP operations to the public API and forwards signals", async () => {
    const requests: Array<{ body?: string; method: string; url: string }> = [];
    const responses = [
      {
        supported: true,
        servers: [],
        nextCursor: "next",
        operations: [],
      },
      {
        supported: true,
        authorizationUrl: "https://oauth.example.test/authorize",
        operation: {
          id: "op-login",
          serverName: "github",
          threadId: null,
          state: "pending",
          error: null,
          startedAt: 1,
          completedAt: null,
        },
      },
      {
        supported: true,
        operation: {
          id: "op-cancel",
          serverName: "github",
          threadId: null,
          state: "cancelled",
          error: null,
          startedAt: 1,
          completedAt: 2,
        },
      },
      { supported: true, reloadedThreadCount: 1 },
    ];
    let receivedSignal: AbortSignal | undefined;
    const fetch: FetchImplementation = async (input, init) => {
      requests.push({
        body: typeof init?.body === "string" ? init.body : undefined,
        method: init?.method ?? "GET",
        url: String(input),
      });
      receivedSignal = init?.signal ?? undefined;
      const response = responses.shift();
      if (response === undefined) throw new Error("No SDK test response");
      return jsonResponse(response);
    };
    const sdk = createBbSdk({
      transport: createHttpTransport({
        baseUrl: "http://bb.test",
        fetch,
        runtime: "node",
      }),
    });
    const controller = new AbortController();

    await expect(
      sdk.mcp.list({
        hostId: "host-1",
        providerId: "codex",
        threadId: "thread-1",
        cursor: "cursor-1",
        limit: 2,
        signal: controller.signal,
      }),
    ).resolves.toMatchObject({ nextCursor: "next" });
    await expect(
      sdk.mcp.login({
        hostId: "host-1",
        providerId: "codex",
        name: "github",
      }),
    ).resolves.toMatchObject({ authorizationUrl: expect.any(String) });
    await expect(
      sdk.mcp.cancel({
        hostId: "host-1",
        providerId: "codex",
        operationId: "op-cancel",
      }),
    ).resolves.toMatchObject({ operation: { id: "op-cancel" } });
    await expect(
      sdk.mcp.reload({ hostId: "host-1", providerId: "codex" }),
    ).resolves.toEqual({ supported: true, reloadedThreadCount: 1 });

    expect(receivedSignal).toBeUndefined();
    expect(requests).toEqual([
      {
        body: undefined,
        method: "GET",
        url: "http://bb.test/api/v1/system/mcp-servers?hostId=host-1&providerId=codex&threadId=thread-1&cursor=cursor-1&limit=2",
      },
      {
        body: JSON.stringify({
          hostId: "host-1",
          providerId: "codex",
          name: "github",
        }),
        method: "POST",
        url: "http://bb.test/api/v1/system/mcp-servers/oauth",
      },
      {
        body: JSON.stringify({
          hostId: "host-1",
          providerId: "codex",
          operationId: "op-cancel",
        }),
        method: "POST",
        url: "http://bb.test/api/v1/system/mcp-servers/oauth/cancel",
      },
      {
        body: JSON.stringify({ hostId: "host-1", providerId: "codex" }),
        method: "POST",
        url: "http://bb.test/api/v1/system/mcp-servers/reload",
      },
    ]);
  });
});
