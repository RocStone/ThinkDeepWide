import { createServer } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { probeDesktopPage } from "../src/desktop-page-probe.js";
const servers: ReturnType<typeof createServer>[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
async function start(
  page: { status: number; type: string; body: string },
  asset = {
    status: 200,
    type: "text/javascript",
    body: "console.log('ready')",
  },
) {
  const server = createServer((req, res) => {
    const value = req.url?.startsWith("/assets/") ? asset : page;
    res.writeHead(value.status, { "content-type": value.type });
    res.end(value.body);
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw Error("No port");
  return `http://127.0.0.1:${addr.port}`;
}
const html = {
  status: 200,
  type: "text/html",
  body: '<!doctype html><div id="root"></div><script type="module" src="/assets/main.js"></script>',
};
describe("desktop page readiness", () => {
  it("accepts the HTML shell only when its entry script is served", async () => {
    expect(
      await probeDesktopPage({ url: await start(html), timeoutMs: 1000 }),
    ).toEqual({ ok: true });
  });
  it.each([500, 503])(
    "rejects a running backend whose page returns HTTP %s",
    async (status) => {
      const result = await probeDesktopPage({
        url: await start({
          status,
          type: "application/json",
          body: '{"code":"internal_error"}',
        }),
        timeoutMs: 1000,
      });
      expect(result).toMatchObject({
        ok: false,
        reason: expect.stringContaining(`HTTP ${status}`),
      });
    },
  );
  it("rejects JSON even when a route incorrectly returns HTTP 200", async () => {
    expect(
      await probeDesktopPage({
        url: await start({ status: 200, type: "application/json", body: "{}" }),
        timeoutMs: 1000,
      }),
    ).toMatchObject({ ok: false });
  });
  it("rejects a generic HTML error page", async () => {
    expect(
      await probeDesktopPage({
        url: await start({ ...html, body: "<html>Something failed</html>" }),
        timeoutMs: 1000,
      }),
    ).toMatchObject({ ok: false });
  });
  it.each([
    { status: 404, type: "text/plain", body: "missing" },
    { status: 200, type: "text/html", body: html.body },
  ])(
    "rejects a missing or HTML-fallback entry script ($status)",
    async (asset) => {
      expect(
        await probeDesktopPage({
          url: await start(html, asset),
          timeoutMs: 1000,
        }),
      ).toMatchObject({
        ok: false,
        reason: expect.stringContaining("/assets/main.js"),
      });
    },
  );
  it("checks the entry stylesheet as well as JavaScript", async () => {
    const url = await start({
      ...html,
      body: html.body + '<link rel="stylesheet" href="/assets/main.css">',
    });
    // The fixture serves JavaScript at this stylesheet address: HTTP 200 alone is insufficient.
    expect(await probeDesktopPage({ url, timeoutMs: 1000 })).toMatchObject({
      ok: false,
      reason: expect.stringContaining("main.css"),
    });
  });

  it("bounds a page that never responds", async () => {
    const server = createServer(() => {});
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw Error();
    expect(
      await probeDesktopPage({
        url: `http://127.0.0.1:${addr.port}`,
        timeoutMs: 30,
      }),
    ).toMatchObject({ ok: false, reason: expect.stringContaining("in time") });
  });
});

describe("cold desktop page readiness", () => {
  it.each(["page", "entry"])(
    "recovers when the first %s request times out during warmup",
    async (phase) => {
      vi.useFakeTimers();
      let delayed = false;
      const request = vi.fn(async (url: string, init?: RequestInit) => {
        const isEntry = url.endsWith("main.js");
        if (!delayed && (phase === "entry" ? isEntry : !isEntry)) {
          delayed = true;
          return await new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener(
              "abort",
              () => reject(new Error("warmup interrupted")),
              { once: true },
            );
          });
        }
        return new Response(isEntry ? "export {}" : html.body, {
          headers: {
            "content-type": isEntry ? "text/javascript" : "text/html",
          },
        });
      });
      const args = {
        url: "http://127.0.0.1:3000",
        timeoutMs: 40,
        maxAttempts: 3 as const,
        retryDelayMs: 1,
        fetchImpl: request,
      };
      const result = probeDesktopPage(args);
      await vi.runAllTimersAsync();
      expect(await result).toEqual({ ok: true });
      expect(request).toHaveBeenCalledTimes(phase === "page" ? 3 : 4);
    },
  );

  it("still stops after three timeouts", async () => {
    vi.useFakeTimers();
    const startedAt = Date.now();
    const request = vi.fn(
      async (_url: string, init?: RequestInit) =>
        await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => reject(new Error("unresponsive")),
            { once: true },
          );
        }),
    );
    const args = {
      url: "http://127.0.0.1:3000",
      timeoutMs: 30,
      maxAttempts: 3 as const,
      retryDelayMs: 1,
      fetchImpl: request,
    };
    const result = probeDesktopPage(args);
    await vi.runAllTimersAsync();
    expect(await result).toMatchObject({
      ok: false,
      reason: expect.stringContaining("in time"),
    });
    expect(request).toHaveBeenCalledTimes(3);
    expect(Date.now() - startedAt).toBe(92);
  });

  it("does not retry a missing entry as a cold start", async () => {
    const request = vi.fn(async (url: string) =>
      url.endsWith("main.js")
        ? new Response("missing", { status: 404 })
        : new Response(html.body, { headers: { "content-type": "text/html" } }),
    );
    const args = {
      url: "http://127.0.0.1:3000",
      timeoutMs: 1000,
      maxAttempts: 3 as const,
      retryDelayMs: 1,
      fetchImpl: request,
    };
    expect(await probeDesktopPage(args)).toMatchObject({
      ok: false,
      reason: expect.stringContaining("HTTP 404"),
    });
    expect(request).toHaveBeenCalledTimes(2);
  });
});
