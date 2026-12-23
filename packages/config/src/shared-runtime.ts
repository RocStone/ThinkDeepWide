import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, realpath } from "node:fs/promises";
import { connect, createServer, type Socket } from "node:net";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";

const runtimeSchema = z.object({
  protocol: z.literal(1),
  dataDir: z.string().min(1),
  serverPort: z.number().int().min(1).max(65535),
  hostDaemonPort: z.number().int().min(1).max(65535),
  appPort: z.number().int().min(1).max(65535),
});

export type SharedRuntimeInfo = z.infer<typeof runtimeSchema>;

export interface SharedRuntimeClient {
  kind: "client";
  info: SharedRuntimeInfo;
  closed: Promise<void>;
  close(): void;
}

export interface SharedRuntimeOwner {
  kind: "owner";
  info: SharedRuntimeInfo;
  close(): Promise<void>;
}

export function releaseSharedRuntimeOnShutdown(
  owner: SharedRuntimeOwner,
): void {
  let closing = false;
  const release = () => {
    if (closing) return;
    closing = true;
    void owner.close().catch((error: unknown) => console.error(error));
  };
  process.once("SIGINT", release);
  process.once("SIGTERM", release);
}

async function assertNoUnregisteredRuntime(dataDir: string): Promise<void> {
  const database = join(dataDir, "bb.db");
  if (process.platform !== "darwin" || !existsSync(database)) return;
  let pids: string;
  try {
    const result = await promisify(execFile)("/usr/sbin/lsof", [
      "-t",
      database,
      `${database}-wal`,
    ]);
    pids = result.stdout.trim();
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      error.code === 1 &&
      "stdout" in error &&
      error.stdout === ""
    )
      return;
    throw error;
  }
  if (pids.length > 0)
    throw new Error(
      `An older ThinkDeepWide runtime still uses ${dataDir}. Close or restart that runtime once before opening the updated apps. Your conversations are retained.`,
    );
}

async function runtimeAddress(dataDir: string) {
  const canonical = await realpath(dataDir).catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return resolve(dataDir);
    throw error;
  });
  const hash = createHash("sha256").update(canonical).digest();
  return {
    dataDir: canonical,
    host: "127.0.0.1",
    port: 53000 + (hash.readUInt32BE(0) % 10000),
  };
}

export async function connectSharedRuntime(
  dataDir: string,
): Promise<SharedRuntimeClient | null> {
  const address = await runtimeAddress(dataDir);
  return new Promise((resolveClient, reject) => {
    const socket = connect(address);
    let settled = false;
    let text = "";
    const closed = new Promise<void>((resolveClosed) =>
      socket.once("close", resolveClosed),
    );
    const timer = setTimeout(
      () =>
        fail(
          new Error(
            "The shared ThinkDeepWide runtime did not respond. No second runtime was started.",
          ),
        ),
      3000,
    );
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      reject(error);
    };
    socket.on("error", (error) => {
      if (!settled && "code" in error && error.code === "ECONNREFUSED") {
        settled = true;
        clearTimeout(timer);
        resolveClient(null);
      } else fail(error);
    });
    socket.once("close", () => {
      if (!settled)
        fail(new Error("The shared runtime closed before identifying itself."));
    });
    socket.on("data", (chunk: Buffer) => {
      if (settled) return;
      text += chunk.toString("utf8");
      if (text.length > 8192)
        return fail(new Error("Invalid shared runtime response."));
      if (!text.includes("\n")) return;
      try {
        const info = runtimeSchema.parse(
          JSON.parse(text.slice(0, text.indexOf("\n"))),
        );
        if (info.dataDir !== address.dataDir)
          throw new Error(
            "The shared runtime address belongs to another data directory. Close that runtime or use an isolated data directory.",
          );
        settled = true;
        clearTimeout(timer);
        resolveClient({
          kind: "client",
          info,
          closed,
          close: () => socket.destroy(),
        });
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)));
      }
    });
  });
}

export async function claimSharedRuntime(args: {
  dataDir: string;
  serverPort: number;
  hostDaemonPort: number;
  appPort: number;
  onIdle?: () => void;
  idleMs?: number;
  startupMs?: number;
}): Promise<SharedRuntimeClient | SharedRuntimeOwner> {
  await mkdir(args.dataDir, { recursive: true });
  const address = await runtimeAddress(args.dataDir);
  const info = runtimeSchema.parse({
    ...args,
    protocol: 1,
    dataDir: address.dataDir,
  });
  const sockets = new Set<Socket>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closing = false;
  const armIdle = (delay: number) => {
    clearTimeout(timer);
    if (args.onIdle)
      timer = setTimeout(() => {
        if (!closing && sockets.size === 0) args.onIdle?.();
      }, delay);
  };
  const server = createServer((socket) => {
    if (closing) return socket.destroy();
    clearTimeout(timer);
    sockets.add(socket);
    socket.on("error", () => socket.destroy());
    socket.once("close", () => {
      sockets.delete(socket);
      if (sockets.size === 0) armIdle(args.idleMs ?? 1500);
    });
    socket.write(`${JSON.stringify(info)}\n`);
  });
  try {
    await new Promise<void>((resolveListening, reject) => {
      server.once("error", reject);
      server.listen(address.port, address.host, () => {
        server.off("error", reject);
        resolveListening();
      });
    });
  } catch (error) {
    if (
      !(
        error instanceof Error &&
        "code" in error &&
        error.code === "EADDRINUSE"
      )
    )
      throw error;
    const client = await connectSharedRuntime(args.dataDir);
    if (client === null)
      throw new Error(
        "The shared runtime stopped during startup. Reopen ThinkDeepWide.",
      );
    return client;
  }
  try {
    await assertNoUnregisteredRuntime(address.dataDir);
  } catch (error) {
    closing = true;
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolveClosed) =>
      server.close(() => resolveClosed()),
    );
    throw error;
  }
  armIdle(args.startupMs ?? 60000);
  return {
    kind: "owner",
    info,
    async close() {
      closing = true;
      clearTimeout(timer);
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolveClosed, reject) =>
        server.close((error) => (error ? reject(error) : resolveClosed())),
      );
    },
  };
}
