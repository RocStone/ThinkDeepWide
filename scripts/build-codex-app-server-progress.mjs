import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = join(repoRoot, "docs", "ENGINE_BUILD_MANIFEST.yaml");
const historyFileName = "codex-app-server-build-history.json";
const defaultExpectedDurationMs = {
  debug: 8 * 60_000,
  release: 20 * 60_000,
};

function usage() {
  return `Usage: node scripts/build-codex-app-server-progress.mjs [options]

Options:
  --release             Build the release artifact (default: debug)
  --engine-dir <path>   Codex checkout or codex-rs directory
  --target-dir <path>   Override CARGO_TARGET_DIR
  --expected-minutes N  First-build ETA baseline (history wins when available)
  --check-setup         Validate paths and Cargo metadata without building
  --help                Show this help`;
}

function parseArgs(argv) {
  const parsed = {
    profile: "debug",
    engineDir: undefined,
    targetDir: undefined,
    expectedMinutes: undefined,
    checkSetup: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--release") {
      parsed.profile = "release";
      continue;
    }
    if (arg === "--help") {
      console.log(usage());
      process.exit(0);
    }
    if (arg === "--check-setup") {
      parsed.checkSetup = true;
      continue;
    }
    if (["--engine-dir", "--target-dir", "--expected-minutes"].includes(arg)) {
      const value = argv[index + 1];
      if (!value) throw new Error(`${arg} requires a value.\n\n${usage()}`);
      index += 1;
      if (arg === "--engine-dir") parsed.engineDir = value;
      if (arg === "--target-dir") parsed.targetDir = value;
      if (arg === "--expected-minutes") {
        const minutes = Number(value);
        if (!Number.isFinite(minutes) || minutes <= 0) {
          throw new Error("--expected-minutes must be a positive number.");
        }
        parsed.expectedMinutes = minutes;
      }
      continue;
    }
    throw new Error(`Unknown argument: ${arg}\n\n${usage()}`);
  }
  return parsed;
}

async function manifestSourceCheckout() {
  const manifest = await readFile(manifestPath, "utf8");
  const match = manifest.match(/^\s*source_checkout:\s*(.+?)\s*$/mu);
  if (!match) {
    throw new Error(
      `No source_checkout is recorded in ${manifestPath}; pass --engine-dir.`,
    );
  }
  return match[1].replace(/^['"]|['"]$/gu, "");
}

async function resolveCodexRsDir(explicitDir) {
  const configured =
    explicitDir ??
    process.env.BB_CODEX_ENGINE_SOURCE_DIR ??
    (await manifestSourceCheckout());
  const absolute = resolve(configured);
  if (absolute.endsWith("/codex-rs")) return absolute;
  return join(absolute, "codex-rs");
}

function runCapture(command, args, options) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      ...options,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk) => {
      stderr += chunk;
    });
    child.once("error", rejectPromise);
    child.once("exit", (code, signal) => {
      if (code === 0) resolvePromise(stdout);
      else {
        rejectPromise(
          new Error(
            `${command} failed${signal ? ` after ${signal}` : ` with code ${code}`}\n${stderr.trim()}`,
          ),
        );
      }
    });
  });
}

async function rustHost(cwd, env) {
  const details = await runCapture("rustc", ["-vV"], { cwd, env });
  const host = details.match(/^host:\s*(\S+)$/mu)?.[1];
  if (!host) throw new Error("Could not determine the Rust host target.");
  return host;
}

async function dependencyClosure(cwd, env) {
  const host = await rustHost(cwd, env);
  const raw = await runCapture(
    "cargo",
    ["metadata", "--format-version=1", "--filter-platform", host],
    { cwd, env },
  );
  const metadata = JSON.parse(raw);
  const rootPackage = metadata.packages.find(
    (pkg) => pkg.name === "codex-app-server",
  );
  if (!rootPackage)
    throw new Error("codex-app-server is absent from Cargo metadata.");

  const nodes = new Map(metadata.resolve.nodes.map((node) => [node.id, node]));
  const seen = new Set();
  const pending = [rootPackage.id];
  while (pending.length > 0) {
    const packageId = pending.pop();
    if (seen.has(packageId)) continue;
    seen.add(packageId);
    const node = nodes.get(packageId);
    for (const dependency of node?.deps ?? []) {
      if (dependency.dep_kinds.some((kind) => kind.kind !== "dev")) {
        pending.push(dependency.pkg);
      }
    }
  }
  return seen;
}

function packageName(packageId) {
  const fragment = packageId.split("#").at(-1) ?? packageId;
  return fragment.split("@")[0];
}

function stripAnsi(value) {
  return value.replace(/\u001b\[[0-?]*[ -/]*[@-~]/gu, "");
}

function formatDuration(milliseconds) {
  const totalSeconds = Math.max(0, Math.round(milliseconds / 1_000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0
    ? `${minutes}m${String(seconds).padStart(2, "0")}s`
    : `${seconds}s`;
}

function progressBar(percent, width = 24) {
  const completed = Math.round((percent / 100) * width);
  return `${"█".repeat(completed)}${"░".repeat(width - completed)}`;
}

async function readHistory(path, profile) {
  try {
    const parsed = JSON.parse(await readFile(path, "utf8"));
    const durations = parsed.runs
      .filter((run) => run.profile === profile && run.durationMs >= 30_000)
      .slice(-8)
      .map((run) => run.durationMs);
    if (durations.length === 0) return undefined;
    return durations.reduce((sum, value) => sum + value, 0) / durations.length;
  } catch (error) {
    if (error?.code === "ENOENT" || error instanceof SyntaxError)
      return undefined;
    throw error;
  }
}

async function recordHistory(path, profile, durationMs) {
  if (durationMs < 30_000) return;
  let runs = [];
  try {
    runs = JSON.parse(await readFile(path, "utf8")).runs ?? [];
  } catch (error) {
    if (error?.code !== "ENOENT" && !(error instanceof SyntaxError))
      throw error;
  }
  runs.push({ profile, durationMs, finishedAt: new Date().toISOString() });
  await mkdir(dirname(path), { recursive: true });
  await writeFile(
    path,
    `${JSON.stringify({ runs: runs.slice(-20) }, null, 2)}\n`,
  );
}

function createDashboard({ totalPackages, expectedDurationMs, profile }) {
  const startedAt = Date.now();
  const completedPackages = new Set();
  const activePackages = new Set();
  let currentPackage = "准备 Cargo";
  let lastRenderAt = 0;
  let statusVisible = false;

  const clear = () => {
    if (statusVisible && process.stderr.isTTY)
      process.stderr.write("\r\u001b[2K");
    statusVisible = false;
  };

  const render = (force = false) => {
    const now = Date.now();
    const intervalMs = process.stderr.isTTY ? 1_000 : 15_000;
    if (!force && now - lastRenderAt < intervalMs) return;
    lastRenderAt = now;
    const rawPercent = (completedPackages.size / totalPackages.size) * 100;
    const percent = Math.min(99, Math.max(0, Math.floor(rawPercent)));
    const elapsedMs = now - startedAt;
    const remainingMs = expectedDurationMs - elapsedMs;
    const phase =
      percent >= 90 && activePackages.has("codex_app_server")
        ? "release 优化/链接"
        : `编译 ${currentPackage}`;
    const estimate =
      remainingMs >= 0
        ? `预计剩余 ~${formatDuration(remainingMs)}`
        : `已超出估算 ${formatDuration(-remainingMs)}，进程仍在活跃`;
    const line = `[${progressBar(percent)}] ${String(percent).padStart(2)}%  ${completedPackages.size}/${totalPackages.size} crates  ${phase}  已用 ${formatDuration(elapsedMs)}  ${estimate}`;
    clear();
    process.stderr.write(process.stderr.isTTY ? line : `${line}\n`);
    statusVisible = process.stderr.isTTY;
  };

  const noteCompiling = (name) => {
    currentPackage = name.replaceAll("-", "_");
    activePackages.add(currentPackage);
    render(true);
  };

  const noteArtifact = (packageId) => {
    const id = packageId;
    const name = packageName(id).replaceAll("-", "_");
    if (totalPackages.has(id)) completedPackages.add(id);
    activePackages.delete(name);
    render();
  };

  const finish = (success) => {
    clear();
    const durationMs = Date.now() - startedAt;
    const label = success ? "完成" : "失败";
    process.stderr.write(
      `[${success ? "█".repeat(24) : "!".repeat(24)}] ${label}  ${profile} codex-app-server  总耗时 ${formatDuration(durationMs)}\n`,
    );
    return durationMs;
  };

  return { clear, finish, noteArtifact, noteCompiling, render };
}

function forwardSignals(child) {
  const handlers = new Map(
    ["SIGINT", "SIGTERM"].map((signal) => [signal, () => child.kill(signal)]),
  );
  for (const [signal, handler] of handlers) process.once(signal, handler);
  return () => {
    for (const [signal, handler] of handlers)
      process.removeListener(signal, handler);
  };
}

const args = parseArgs(process.argv.slice(2));
const codexRsDir = await resolveCodexRsDir(args.engineDir);
const targetDir = resolve(
  args.targetDir ?? process.env.CARGO_TARGET_DIR ?? join(codexRsDir, "target"),
);
const env = { ...process.env, CARGO_TARGET_DIR: targetDir };
const historyPath = join(targetDir, ".roc-build-progress", historyFileName);
const totalPackages = await dependencyClosure(codexRsDir, env);
if (args.checkSetup) {
  console.log(
    `Setup OK: ${codexRsDir}; target=${targetDir}; dependency crates=${totalPackages.size}`,
  );
  process.exit(0);
}
const historicalDurationMs = await readHistory(historyPath, args.profile);
const expectedDurationMs =
  historicalDurationMs ??
  (args.expectedMinutes
    ? args.expectedMinutes * 60_000
    : defaultExpectedDurationMs[args.profile]);

console.error(
  `构建 codex-app-server (${args.profile})；依赖约 ${totalPackages.size} 个 crates；预计 ${formatDuration(expectedDurationMs)}${historicalDurationMs ? "（本机历史平均）" : "（首次基准）"}`,
);

const dashboard = createDashboard({
  totalPackages,
  expectedDurationMs,
  profile: args.profile,
});
const cargoArgs = [
  "build",
  "-p",
  "codex-app-server",
  "--bin",
  "codex-app-server",
  "--message-format=json-render-diagnostics",
];
if (args.profile === "release") cargoArgs.push("--release");

const cargo = spawn("cargo", cargoArgs, {
  cwd: codexRsDir,
  env,
  stdio: ["inherit", "pipe", "pipe"],
});
const removeSignalHandlers = forwardSignals(cargo);
const ticker = setInterval(() => dashboard.render(), 1_000);

createInterface({ input: cargo.stdout }).on("line", (line) => {
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    dashboard.clear();
    process.stdout.write(`${line}\n`);
    return;
  }
  if (event.reason === "compiler-artifact") {
    dashboard.noteArtifact(event.package_id);
  } else if (event.reason === "compiler-message" && event.message?.rendered) {
    dashboard.clear();
    process.stderr.write(event.message.rendered);
  }
});

createInterface({ input: cargo.stderr }).on("line", (line) => {
  const plain = stripAnsi(line);
  const compiling = plain.match(/^\s*(?:Compiling|Checking)\s+(\S+)/u);
  if (compiling) {
    dashboard.noteCompiling(compiling[1]);
    return;
  }
  dashboard.clear();
  process.stderr.write(`${line}\n`);
});

const outcome = await new Promise((resolvePromise, rejectPromise) => {
  cargo.once("error", rejectPromise);
  cargo.once("exit", (code, signal) => resolvePromise({ code, signal }));
});
clearInterval(ticker);
removeSignalHandlers();
const success = outcome.code === 0;
const durationMs = dashboard.finish(success);
if (success) await recordHistory(historyPath, args.profile, durationMs);
if (outcome.signal) {
  console.error(`Cargo stopped by ${outcome.signal}.`);
  process.exitCode = 1;
} else {
  process.exitCode = outcome.code ?? 1;
}
