import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ExperimentalHostWorkerLease } from "@get-bb/plugin-sdk/host";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GrokAuthController } from "./grok-auth-session.js";

const FAKE_ENGINE_SOURCE = `#!/usr/bin/env node
const fs = require("node:fs");
const readline = require("node:readline");

const marker = process.env.GROK_FAKE_MARKER;
const delay = (name) => Number(process.env[name] ?? "0");
function mark(value) {
  if (marker) fs.appendFileSync(marker, value + "\\n");
}
function respond(id, result) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
}

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "initialize") {
    mark("initialize");
    setTimeout(() => respond(message.id, {
      protocolVersion: 1,
      authMethods: [{ id: "grok.com" }],
    }), delay("GROK_FAKE_INITIALIZE_DELAY_MS"));
    return;
  }
  if (message.method === "authenticate") return;
  if (!message.method?.startsWith("_x.ai/auth/")) return;
  if (
    message.params !== null &&
    typeof message.params === "object" &&
    "method" in message.params
  ) {
    return;
  }
  const method = message.method.slice(1);
  if (method === "x.ai/auth/info") {
    mark("info");
    setTimeout(() => respond(message.id, {
      methodId: null,
      email: null,
    }), delay("GROK_FAKE_INFO_DELAY_MS"));
    return;
  }
  if (method === "x.ai/auth/get_url") {
    respond(message.id, {
      auth_url: "https://auth.example.test/device", mode: "device_code",
    });
    return;
  }
  if (method === "x.ai/auth/cancel") {
    respond(message.id, { cancelled: true });
    return;
  }
  if (method === "x.ai/auth/logout") {
    respond(message.id, { ok: true });
  }
});
`;

function createLease() {
  let disposeCount = 0;
  const lease: ExperimentalHostWorkerLease = {
    async dispose() {
      disposeCount += 1;
    },
  };
  return {
    lease,
    get disposeCount() {
      return disposeCount;
    },
  };
}

async function waitForMarker(
  markerPath: string,
  expected: string,
): Promise<void> {
  const deadline = Date.now() + 3_000;
  while (Date.now() < deadline) {
    const contents = await readFile(markerPath, "utf8");
    if (contents.split("\n").includes(expected)) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for fake Grok marker ${expected}`);
}

describe("GrokAuthController concurrency", () => {
  let fixtureDir: string;
  let enginePath: string;
  let markerPath: string;
  const originalCliPath = process.env.BB_GROK_CLI_PATH;

  beforeEach(async () => {
    fixtureDir = await mkdtemp(path.join(os.tmpdir(), "bb-grok-auth-test-"));
    enginePath = path.join(fixtureDir, "xai-grok-pager");
    markerPath = path.join(fixtureDir, "markers.log");
    await writeFile(enginePath, FAKE_ENGINE_SOURCE, { mode: 0o755 });
    await writeFile(markerPath, "");
    process.env.BB_GROK_CLI_PATH = enginePath;
    process.env.GROK_FAKE_MARKER = markerPath;
    delete process.env.GROK_FAKE_INFO_DELAY_MS;
    delete process.env.GROK_FAKE_INITIALIZE_DELAY_MS;
  });

  afterEach(async () => {
    if (originalCliPath === undefined) delete process.env.BB_GROK_CLI_PATH;
    else process.env.BB_GROK_CLI_PATH = originalCliPath;
    delete process.env.GROK_FAKE_MARKER;
    delete process.env.GROK_FAKE_INFO_DELAY_MS;
    delete process.env.GROK_FAKE_INITIALIZE_DELAY_MS;
    await rm(fixtureDir, { recursive: true, force: true });
  });

  it("does not let a fresh status probe overwrite a login that starts while it is waiting", async () => {
    process.env.GROK_FAKE_INFO_DELAY_MS = "250";
    const dataDir = path.join(fixtureDir, "data");
    const controller = new GrokAuthController();
    const probe = controller.status(dataDir);
    await waitForMarker(markerPath, "info");

    const loginLease = createLease();
    await expect(
      controller.start(dataDir, 1, loginLease.lease),
    ).resolves.toMatchObject({
      state: "authorizing",
    });
    await expect(probe).resolves.toMatchObject({ state: "authorizing" });
    await expect(controller.status(dataDir)).resolves.toMatchObject({
      state: "authorizing",
    });

    await controller.cancel();
    expect(loginLease.disposeCount).toBe(1);
  });

  it("releases a lease passed to a duplicate start while the first start is launching", async () => {
    process.env.GROK_FAKE_INITIALIZE_DELAY_MS = "250";
    const dataDir = path.join(fixtureDir, "data");
    const controller = new GrokAuthController();
    const firstLease = createLease();
    const firstStart = controller.start(dataDir, 1, firstLease.lease);
    await waitForMarker(markerPath, "initialize");

    const duplicateLease = createLease();
    await expect(
      controller.start(dataDir, 2, duplicateLease.lease),
    ).resolves.toMatchObject({
      state: "authorizing",
    });
    expect(duplicateLease.disposeCount).toBe(1);
    await expect(firstStart).resolves.toMatchObject({ state: "authorizing" });

    await controller.cancel();
    expect(firstLease.disposeCount).toBe(1);
  });

  it.each(["cancel", "dispose"] as const)(
    "does not attach a connection when %s interrupts launch",
    async (action) => {
      process.env.GROK_FAKE_INITIALIZE_DELAY_MS = "500";
      const dataDir = path.join(fixtureDir, "data");
      const controller = new GrokAuthController();
      const loginLease = createLease();
      const start = controller.start(dataDir, 1, loginLease.lease);
      await waitForMarker(markerPath, "initialize");

      if (action === "cancel") await controller.cancel();
      else controller.dispose();

      await expect(start).resolves.toMatchObject({
        state: action === "cancel" ? "unauthenticated" : "authorizing",
      });
      expect(loginLease.disposeCount).toBe(1);
      await expect(controller.submitCode("stale-code")).resolves.toMatchObject({
        message: "There is no active Grok login.",
      });
    },
  );
});
