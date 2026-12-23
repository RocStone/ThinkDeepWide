import { mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  claimSharedRuntime,
  connectSharedRuntime,
  type SharedRuntimeClient,
  type SharedRuntimeOwner,
} from "../src/shared-runtime.js";

const directories: string[] = [];
const runtimes: (SharedRuntimeOwner | SharedRuntimeClient)[] = [];
async function directory() {
  const path = await mkdtemp(join(tmpdir(), "tdw-runtime-"));
  directories.push(path);
  return path;
}
async function claim(
  dataDir: string,
  extra: { onIdle?: () => void; idleMs?: number; startupMs?: number } = {},
) {
  const runtime = await claimSharedRuntime({
    dataDir,
    serverPort: 38886,
    hostDaemonPort: 38887,
    appPort: 38886,
    ...extra,
  });
  runtimes.push(runtime);
  return runtime;
}
async function client(dataDir: string) {
  const runtime = await connectSharedRuntime(dataDir);
  expect(runtime).not.toBeNull();
  if (!runtime) throw new Error("Missing runtime");
  runtimes.push(runtime);
  return runtime;
}
afterEach(async () => {
  for (const runtime of runtimes.splice(0).reverse()) await runtime.close();
  await Promise.all(
    directories
      .splice(0)
      .map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe("shared Desktop and Dev runtime", () => {
  it("rejects an unrelated listener or incompatible protocol without starting another backend", async () => {
    const dataDir = await realpath(await directory());
    const hash = createHash("sha256").update(dataDir).digest();
    const port = 53000 + (hash.readUInt32BE(0) % 10000);
    let response = {
      protocol: 1,
      dataDir: `${dataDir}/other`,
      serverPort: 38886,
      hostDaemonPort: 38887,
      appPort: 38886,
    };
    const server = createServer((socket) =>
      socket.end(`${JSON.stringify(response)}\n`),
    );
    await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
    try {
      await expect(claim(dataDir)).rejects.toThrow("another data directory");
      response = { ...response, dataDir, protocol: 2 };
      await expect(claim(dataDir)).rejects.toThrow();
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
    }
  });
  it("selects exactly one owner during simultaneous launches", async () => {
    const dataDir = await directory();
    const results = await Promise.all(
      Array.from({ length: 16 }, () => claim(dataDir)),
    );
    expect(results.filter((runtime) => runtime.kind === "owner")).toHaveLength(
      1,
    );
    expect(results.filter((runtime) => runtime.kind === "client")).toHaveLength(
      15,
    );
    expect(new Set(results.map((runtime) => runtime.info.serverPort))).toEqual(
      new Set([38886]),
    );
  });

  it("keeps the backend alive until both release and Dev disconnect", async () => {
    const dataDir = await directory();
    let idle = 0;
    await claim(dataDir, { onIdle: () => idle++, idleMs: 20, startupMs: 500 });
    const release = await client(dataDir);
    const dev = await client(dataDir);
    release.close();
    await release.closed;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(idle).toBe(0);
    dev.close();
    await dev.closed;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(idle).toBe(1);
  });

  it("reuses the original owner's ports regardless of the second entrypoint defaults", async () => {
    const dataDir = await directory();
    const source = await claimSharedRuntime({
      dataDir,
      serverPort: 26634,
      hostDaemonPort: 34634,
      appPort: 18634,
    });
    runtimes.push(source);
    expect((await claim(dataDir)).info).toEqual(source.info);
  });

  it("releases the operating system lock on shutdown and permits a new owner", async () => {
    const dataDir = await directory();
    const first = await claim(dataDir);
    const attached = await client(dataDir);
    await first.close();
    runtimes.splice(runtimes.indexOf(first), 1);
    await attached.closed;
    expect(await connectSharedRuntime(dataDir)).toBeNull();
    expect((await claim(dataDir)).kind).toBe("owner");
  });

  it("uses the same coordinator through a symlink but isolates unrelated data", async () => {
    const root = await directory();
    const dataDir = join(root, "data");
    const owner = await claim(dataDir);
    const alias = join(root, "alias");
    await symlink(dataDir, alias);
    expect((await client(alias)).info).toEqual(owner.info);
    expect((await claim(join(root, "other"))).kind).toBe("owner");
  });
});
