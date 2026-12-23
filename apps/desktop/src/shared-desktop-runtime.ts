import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import {
  connectSharedRuntime,
  type SharedRuntimeClient,
} from "@bb/config/shared-runtime";
import {
  createBbAppProcessLaunch,
  resolveBbAppProcessRuntime,
} from "./bb-process.js";

export async function startSharedDesktopRuntime(args: {
  dataDir: string;
  bridgePath: string;
  env: NodeJS.ProcessEnv;
  isPackaged: boolean;
  processExecPath: string;
}): Promise<SharedRuntimeClient> {
  const existing = await connectSharedRuntime(args.dataDir);
  if (existing !== null) return existing;
  const logDir = join(args.dataDir, "logs");
  mkdirSync(logDir, { recursive: true });
  const logPath = join(logDir, "desktop-shared-runtime.log");
  const fd = openSync(logPath, "a", 0o600);
  const launch = createBbAppProcessLaunch({
    bridgePath: args.bridgePath,
    env: {
      ...args.env,
      BB_DATA_DIR: args.dataDir,
      BB_DESKTOP_SHARED_RUNTIME: "1",
    },
    runtime: resolveBbAppProcessRuntime({
      env: args.env,
      isPackaged: args.isPackaged,
      platform: process.platform,
      processExecPath: args.processExecPath,
    }),
  });
  let child;
  try {
    child = spawn(launch.executablePath, launch.args, {
      cwd: homedir(),
      detached: true,
      env: launch.env,
      stdio: ["ignore", fd, fd],
    });
  } finally {
    closeSync(fd);
  }
  let spawnError: Error | null = null;
  child.once("error", (error) => {
    spawnError = error;
  });
  child.unref();
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const client = await connectSharedRuntime(args.dataDir);
    if (client !== null) return client;
    if (spawnError !== null) throw spawnError;
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(
        `The shared runtime stopped during startup. ${readFileSync(logPath, "utf8").slice(-4000)}`,
      );
    }
    await new Promise<void>((resolveDelay) => setTimeout(resolveDelay, 100));
  }
  throw new Error(`The shared runtime did not start. See ${logPath}.`);
}
