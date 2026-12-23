import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, expect, it } from "vitest";
import type { SharedRuntimeClient } from "@bb/config/shared-runtime";
import { startSharedDesktopRuntime } from "../src/shared-desktop-runtime.js";

const directories: string[] = [];
const clients: SharedRuntimeClient[] = [];
const children = new Set<number>();
async function unusedPort() {
  const listener = createServer();
  await new Promise<void>((done) => listener.listen(0, "127.0.0.1", done));
  const address = listener.address();
  if (!address || typeof address === "string")
    throw new Error("Missing address");
  await new Promise<void>((done) => listener.close(() => done()));
  return address.port;
}
afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  for (const pid of children) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }
  children.clear();
  await Promise.all(
    directories
      .splice(0)
      .map((path) => rm(path, { recursive: true, force: true })),
  );
});

it("keeps a detached backend alive after the launching client quits and stops after the last client", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "tdw-shared-desktop-"));
  directories.push(dataDir);
  const port = await unusedPort();
  const bridgePath = join(dataDir, "bridge.mjs");
  const moduleUrl = pathToFileURL(
    resolve("../../packages/config/src/shared-runtime.ts"),
  ).href;
  await writeFile(
    bridgePath,
    `
import { claimSharedRuntime, releaseSharedRuntimeOnShutdown } from ${JSON.stringify(moduleUrl)};
import { createServer } from 'node:http';
const runtime = await claimSharedRuntime({ dataDir: process.env.BB_DATA_DIR, serverPort: ${port}, hostDaemonPort: ${port}, appPort: ${port}, idleMs: 100, onIdle: () => process.kill(process.pid, 'SIGTERM') });
if (runtime.kind === 'owner') {
 releaseSharedRuntimeOnShutdown(runtime);
 const server = createServer((req, res) => { res.end(String(process.pid)); });
 server.listen(${port}, '127.0.0.1');
 process.on('SIGTERM', () => { server.close(); server.closeAllConnections(); });
} else runtime.close();
`,
  );
  const args = {
    dataDir,
    bridgePath,
    env: { ...process.env, BB_DESKTOP_NODE_EXEC_PATH: process.execPath },
    isPackaged: false,
    processExecPath: process.execPath,
  };
  const first = await startSharedDesktopRuntime(args);
  clients.push(first);
  const second = await startSharedDesktopRuntime(args);
  clients.push(second);
  const url = `http://127.0.0.1:${port}`;
  let pid = 0;
  await expect
    .poll(async () => {
      try {
        pid = Number(await (await fetch(url)).text());
        return pid;
      } catch {
        return 0;
      }
    })
    .toBeGreaterThan(0);
  children.add(pid);
  first.close();
  await first.closed;
  await new Promise((done) => setTimeout(done, 250));
  expect(Number(await (await fetch(url)).text())).toBe(pid);
  second.close();
  await second.closed;
  await expect
    .poll(async () => {
      try {
        await fetch(url);
        return false;
      } catch {
        return true;
      }
    })
    .toBe(true);
  children.delete(pid);
  await expect
    .poll(() => {
      try {
        process.kill(pid, 0);
        return false;
      } catch {
        return true;
      }
    })
    .toBe(true);
  const restarted = await startSharedDesktopRuntime(args);
  clients.push(restarted);
  await expect
    .poll(async () => {
      try {
        const nextPid = Number(await (await fetch(url)).text());
        children.add(nextPid);
        return nextPid !== pid;
      } catch {
        return false;
      }
    })
    .toBe(true);
});
