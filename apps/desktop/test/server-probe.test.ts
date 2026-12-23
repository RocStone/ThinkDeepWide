import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  probeBbServer,
  waitForCompatibleServer,
  type ServerProbeFetch,
} from "../src/server-probe.js";

interface TestServer {
  close(): Promise<void>;
  url: string;
}

interface StartTestServerArgs {
  handler(request: IncomingMessage, response: ServerResponse): void;
}

const testServers: TestServer[] = [];

function writeJson(
  response: ServerResponse,
  status: number,
  body: string,
): void {
  response.writeHead(status, {
    "content-type": "application/json",
  });
  response.end(body);
}

async function startTestServer(args: StartTestServerArgs): Promise<TestServer> {
  const server = createServer(args.handler);
  await new Promise<void>((resolvePromise) => {
    server.listen(0, "127.0.0.1", resolvePromise);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Expected test server to listen on a TCP port");
  }
  const testServer: TestServer = {
    close: async () => {
      await new Promise<void>((resolvePromise, rejectPromise) => {
        server.close((error) => {
          if (error) {
            rejectPromise(error);
            return;
          }
          resolvePromise();
        });
      });
    },
    url: `http://127.0.0.1:${address.port}`,
  };
  testServers.push(testServer);
  return testServer;
}

afterEach(async () => {
  while (testServers.length > 0) {
    const testServer = testServers.pop();
    if (testServer !== undefined) {
      await testServer.close();
    }
  }
});

describe("probeBbServer", () => {
  it.each(["/health", "/api/v1/system/config"])(
    "keeps a timed-out %s distinct from an absent server",
    async (endpoint) => {
      const fetchImpl: ServerProbeFetch = async (url, init) => {
        if (new URL(url).pathname !== endpoint)
          return Response.json({ ok: true });
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => reject(init.signal?.reason),
            { once: true },
          );
        });
      };
      await expect(
        probeBbServer({
          fetchImpl,
          serverUrl: "http://127.0.0.1:38886",
          timeoutMs: 10,
        }),
      ).resolves.toMatchObject({ kind: "unresponsive" });
    },
  );

  it("waits for a busy server to become compatible", async () => {
    let healthRequests = 0;
    const testServer = await startTestServer({
      handler(request, response) {
        if (request.url === "/health") {
          if (++healthRequests <= 2) return;
          writeJson(response, 200, JSON.stringify({ ok: true }));
          return;
        }
        writeJson(
          response,
          200,
          JSON.stringify({
            hostDaemonPort: 38887,
            voiceTranscriptionEnabled: false,
          }),
        );
      },
    });
    await expect(
      waitForCompatibleServer({
        serverUrl: testServer.url,
        intervalMs: 20,
        timeoutMs: 2_000,
      }),
    ).resolves.toMatchObject({ kind: "compatible" });
    expect(healthRequests).toBeGreaterThanOrEqual(3);
  });

  it("does not report a persistently busy server as absent", async () => {
    const testServer = await startTestServer({ handler() {} });
    await expect(
      waitForCompatibleServer({
        serverUrl: testServer.url,
        intervalMs: 20,
        timeoutMs: 80,
      }),
    ).resolves.toMatchObject({ kind: "unresponsive" });
  });

  it("uses the provided authenticated fetch implementation", async () => {
    const fetchImpl = vi
      .fn<ServerProbeFetch>()
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockResolvedValueOnce(
        Response.json({
          hostDaemonPort: 4_242,
          voiceTranscriptionEnabled: false,
        }),
      );

    await expect(
      probeBbServer({
        fetchImpl,
        serverUrl: "https://studio.example",
        timeoutMs: 1_000,
      }),
    ).resolves.toEqual({
      dataDir: null,
      kind: "compatible",
      serverUrl: "https://studio.example",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("accepts a server with bb health and system config endpoints", async () => {
    const testServer = await startTestServer({
      handler(request, response) {
        if (request.url === "/health") {
          writeJson(response, 200, JSON.stringify({ ok: true }));
          return;
        }
        if (request.url === "/api/v1/system/config") {
          writeJson(
            response,
            200,
            JSON.stringify({
              hostDaemonPort: 38887,
              primaryHostPlatform: null,
              voiceTranscriptionEnabled: false,
            }),
          );
          return;
        }
        writeJson(response, 404, JSON.stringify({ message: "not found" }));
      },
    });

    await expect(
      probeBbServer({ serverUrl: testServer.url, timeoutMs: 500 }),
    ).resolves.toEqual({
      dataDir: null,
      kind: "compatible",
      serverUrl: testServer.url,
    });
  });

  it("reports the data directory the probed server declares", async () => {
    const fetchImpl = vi
      .fn<ServerProbeFetch>()
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockResolvedValueOnce(
        Response.json({
          dataDir: "/Users/example/.bb",
          hostDaemonPort: 4_242,
          voiceTranscriptionEnabled: false,
        }),
      );

    await expect(
      probeBbServer({
        fetchImpl,
        serverUrl: "https://studio.example",
        timeoutMs: 1_000,
      }),
    ).resolves.toEqual({
      dataDir: "/Users/example/.bb",
      kind: "compatible",
      serverUrl: "https://studio.example",
    });
  });

  it("rejects a health-only service as incompatible", async () => {
    const testServer = await startTestServer({
      handler(request, response) {
        if (request.url === "/health") {
          writeJson(response, 200, JSON.stringify({ ok: true }));
          return;
        }
        writeJson(response, 404, JSON.stringify({ message: "not found" }));
      },
    });

    const result = await probeBbServer({
      serverUrl: testServer.url,
      timeoutMs: 500,
    });

    expect(result.kind).toBe("incompatible");
  });

  it("does not depend on the production version endpoint for startup compatibility", async () => {
    let versionRequestCount = 0;
    const testServer = await startTestServer({
      handler(request, response) {
        if (request.url === "/health") {
          writeJson(response, 200, JSON.stringify({ ok: true }));
          return;
        }
        if (request.url === "/api/v1/system/config") {
          writeJson(
            response,
            200,
            JSON.stringify({
              hostDaemonPort: 38887,
              primaryHostPlatform: null,
              voiceTranscriptionEnabled: false,
            }),
          );
          return;
        }
        if (request.url === "/api/v1/system/version") {
          versionRequestCount += 1;
          writeJson(response, 500, JSON.stringify({ message: "unexpected" }));
          return;
        }
        writeJson(response, 404, JSON.stringify({ message: "not found" }));
      },
    });

    await expect(
      probeBbServer({ serverUrl: testServer.url, timeoutMs: 500 }),
    ).resolves.toEqual({
      dataDir: null,
      kind: "compatible",
      serverUrl: testServer.url,
    });
    expect(versionRequestCount).toBe(0);
  });

  it("reports unavailable when nothing is listening", async () => {
    const testServer = await startTestServer({
      handler(_request, response) {
        writeJson(response, 200, JSON.stringify({ ok: true }));
      },
    });
    const unavailableUrl = testServer.url;
    await testServer.close();
    testServers.pop();

    const result = await probeBbServer({
      serverUrl: unavailableUrl,
      timeoutMs: 500,
    });

    expect(result.kind).toBe("unavailable");
  });
});
