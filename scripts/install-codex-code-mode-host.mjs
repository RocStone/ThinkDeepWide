#!/usr/bin/env node
import { spawn } from "node:child_process";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = join(repoRoot, "docs", "ENGINE_BUILD_MANIFEST.yaml");
const COMPANION_NAME = "codex-code-mode-host";

export const OFFICIAL_CODE_MODE_HOST_TARGETS = {
  darwin: {
    arm64: "aarch64-apple-darwin",
    x64: "x86_64-apple-darwin",
  },
  linux: {
    arm64: "aarch64-unknown-linux-musl",
    x64: "x86_64-unknown-linux-musl",
  },
};

export function officialCodeModeHostArchiveUrl(version, target) {
  return `https://github.com/openai/codex/releases/download/rust-v${version}/codex-code-mode-host-${target}.tar.gz`;
}

export function companionPathForAppServer(appServerPath) {
  return join(dirname(appServerPath), COMPANION_NAME);
}

export function resolveOfficialCodeModeHostTarget(platform, arch) {
  const byArch = OFFICIAL_CODE_MODE_HOST_TARGETS[platform];
  const target = byArch?.[arch];
  if (!target) {
    throw new Error(
      `No official ${COMPANION_NAME} target for ${platform}/${arch}.`,
    );
  }
  return target;
}

function usage() {
  return `Usage: node scripts/install-codex-code-mode-host.mjs --app-server-path <path> [options]

Downloads the official exact-version ${COMPANION_NAME} and places it beside
the modified App Server. Do not pair a different Codex version helper.

Options:
  --app-server-path <path>  Required. Path to codex-app-server
  --version <version>       Official rust-v tag without prefix. Default: manifest artifact.version
  --target <triple>         Official asset triple. Default: this machine
  --print-plan              Print url, dest, and archive member without downloading
  --help                    Show this help`;
}

export function parseArgs(argv) {
  const parsed = {
    appServerPath: undefined,
    version: undefined,
    target: undefined,
    printPlan: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help") {
      return { ...parsed, help: true };
    }
    if (arg === "--print-plan") {
      parsed.printPlan = true;
      continue;
    }
    if (
      arg === "--app-server-path" ||
      arg === "--version" ||
      arg === "--target"
    ) {
      const value = argv[index + 1];
      if (!value) throw new Error(`${arg} requires a value.\n\n${usage()}`);
      index += 1;
      if (arg === "--app-server-path") parsed.appServerPath = value;
      if (arg === "--version") parsed.version = value;
      if (arg === "--target") parsed.target = value;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}\n\n${usage()}`);
  }
  return parsed;
}

export async function manifestEngineVersion() {
  const manifest = await readFile(manifestPath, "utf8");
  const match = manifest.match(/^\s*version:\s*(.+?)\s*$/mu);
  if (!match) {
    throw new Error(`No artifact.version is recorded in ${manifestPath}.`);
  }
  return match[1].replace(/^['"]|['"]$/gu, "");
}

export function buildInstallPlan(args) {
  const appServerPath = resolve(args.appServerPath);
  const dest = companionPathForAppServer(appServerPath);
  const url = officialCodeModeHostArchiveUrl(args.version, args.target);
  return {
    appServerPath,
    dest,
    url,
    version: args.version,
    target: args.target,
    archiveMember: `codex-code-mode-host-${args.target}`,
    versionMarker: `${dest}.version`,
  };
}

function run(command, argv, options = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, argv, {
      stdio: ["ignore", "pipe", "pipe"],
      ...options,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolvePromise({ stdout, stderr });
        return;
      }
      reject(
        new Error(
          `${command} ${argv.join(" ")} exited ${code}${stderr ? `: ${stderr.trim()}` : ""}`,
        ),
      );
    });
  });
}

async function installFromPlan(plan) {
  const appServer = await run("test", ["-x", plan.appServerPath]).then(
    () => true,
    () => false,
  );
  if (!appServer) {
    throw new Error(`App Server is missing or not executable: ${plan.appServerPath}`);
  }

  const downloadDir = (
    await run("mktemp", ["-d"])
  ).stdout.trim();
  try {
    const archive = join(downloadDir, `${plan.archiveMember}.tar.gz`);
    await run("curl", [
      "--fail",
      "--location",
      "--retry",
      "3",
      "--output",
      archive,
      plan.url,
    ]);
    await run("tar", ["-xzf", archive, "-C", downloadDir]);
    const extracted = join(downloadDir, plan.archiveMember);
    await run("install", ["-m", "755", extracted, plan.dest]);
    await chmod(plan.dest, 0o755);
    await writeFile(plan.versionMarker, `${plan.version}\n`);
  } finally {
    await run("rm", ["-rf", downloadDir]);
  }
}

async function main(argv = process.argv.slice(2)) {
  const parsed = parseArgs(argv);
  if (parsed.help) {
    console.log(usage());
    return;
  }
  if (!parsed.appServerPath) {
    throw new Error(`--app-server-path is required.\n\n${usage()}`);
  }
  const version = parsed.version ?? (await manifestEngineVersion());
  const target =
    parsed.target ??
    resolveOfficialCodeModeHostTarget(process.platform, process.arch);
  const plan = buildInstallPlan({
    appServerPath: parsed.appServerPath,
    version,
    target,
  });
  if (parsed.printPlan) {
    console.log(JSON.stringify(plan, null, 2));
    return;
  }
  console.log(`Code Mode host: ${plan.url}`);
  console.log(`Install beside: ${plan.appServerPath}`);
  await installFromPlan(plan);
  console.log(`Installed: ${plan.dest}`);
}

const invokedDirectly =
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
