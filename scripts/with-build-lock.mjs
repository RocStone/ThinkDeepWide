import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const canonicalRepoRoot = await realpath(repoRoot).catch(() => repoRoot);
const repoKey = createHash("sha256")
  .update(canonicalRepoRoot)
  .digest("hex")
  .slice(0, 20);
const lockRoot = resolve(
  process.env.BB_BUILD_LOCK_DIR ?? join(tmpdir(), "bb-build-locks", repoKey),
);
const timeoutMs = Number(process.env.BB_BUILD_LOCK_TIMEOUT_MS ?? 10 * 60_000);
const staleMs = Number(process.env.BB_BUILD_LOCK_STALE_MS ?? 10 * 60_000);
const pollMs = Number(process.env.BB_BUILD_LOCK_POLL_MS ?? 100);

function usage() {
  return "Usage: node scripts/with-build-lock.mjs <name> -- <command> [args...]";
}

function parseArgs(argv) {
  const separator = argv.indexOf("--");
  const name = separator === 1 ? argv[0] : undefined;
  const command = separator >= 0 ? argv[separator + 1] : undefined;
  if (!name || !/^[a-zA-Z0-9._-]+$/u.test(name) || !command) {
    throw new Error(usage());
  }
  return { name, command, args: argv.slice(separator + 2) };
}

function isProcessAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

async function lockOwner(lockDir) {
  try {
    const parsed = JSON.parse(
      await readFile(join(lockDir, "owner.json"), "utf8"),
    );
    return typeof parsed?.pid === "number" ? parsed : null;
  } catch {
    return null;
  }
}

async function canRecoverLock(lockDir) {
  const owner = await lockOwner(lockDir);
  if (owner !== null) return !isProcessAlive(owner.pid);
  try {
    return Date.now() - (await stat(lockDir)).mtimeMs >= staleMs;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

async function recoverLock(lockDir) {
  const staleDir = `${lockDir}.stale-${process.pid}-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2)}`;
  try {
    await rename(lockDir, staleDir);
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }
  await rm(staleDir, { force: true, recursive: true });
}

async function acquireLock(name) {
  if (![timeoutMs, staleMs, pollMs].every((value) => value > 0)) {
    throw new Error("Build lock timing values must be positive numbers.");
  }
  await mkdir(lockRoot, { recursive: true });
  const lockDir = join(lockRoot, `${name}.lock`);
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      await mkdir(lockDir);
      await writeFile(
        join(lockDir, "owner.json"),
        `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })}\n`,
      );
      return lockDir;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
    if (await canRecoverLock(lockDir)) {
      await recoverLock(lockDir);
      continue;
    }
    if (Date.now() >= deadline) {
      const owner = await lockOwner(lockDir);
      throw new Error(
        `Timed out waiting for build lock ${name}${owner ? ` held by PID ${owner.pid}` : ""}.`,
      );
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, pollMs));
  }
}

function run(command, args) {
  const executable =
    process.platform === "win32" && command === "pnpm" ? "pnpm.cmd" : command;
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(executable, args, { stdio: "inherit" });
    const signals = ["SIGINT", "SIGTERM"];
    const signalHandlers = new Map(
      signals.map((signal) => [signal, () => child.kill(signal)]),
    );
    for (const [signal, handler] of signalHandlers) {
      process.once(signal, handler);
    }
    const cleanup = () => {
      for (const [signal, handler] of signalHandlers) {
        process.removeListener(signal, handler);
      }
    };
    child.once("error", (error) => {
      cleanup();
      rejectPromise(error);
    });
    child.once("exit", (code, signal) => {
      cleanup();
      if (signal) {
        rejectPromise(new Error(`${command} exited after signal ${signal}.`));
      } else if (code === 0) {
        resolvePromise();
      } else {
        rejectPromise(
          new Error(`${command} exited with code ${code ?? "unknown"}.`),
        );
      }
    });
  });
}

const { name, command, args } = parseArgs(process.argv.slice(2));
const lockDir = await acquireLock(name);
let released = false;
const releaseSync = () => {
  if (released) return;
  released = true;
  rmSync(lockDir, { force: true, recursive: true });
};
process.once("exit", releaseSync);
try {
  await run(command, args);
} finally {
  process.removeListener("exit", releaseSync);
  releaseSync();
}
