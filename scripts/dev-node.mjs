#!/usr/bin/env node

import { accessSync, constants, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDirectory, "..");

// cross-spawn turns a Windows pnpm.cmd shim into a cmd.exe invocation while
// preserving argument boundaries. The dependency is owned by process-utils,
// so this standalone entry resolves it from that workspace package instead of
// adding another root dependency just for the launcher.
const processUtilsRequire = createRequire(
  new URL("../packages/process-utils/package.json", import.meta.url),
);
const crossSpawn = processUtilsRequire("cross-spawn");

const NODE_VERSION_EXPRESSION = "process.versions.node";

function formatError(error) {
  return error instanceof Error ? error.message : String(error);
}

function parseVersion(value, label) {
  const match = String(value)
    .trim()
    .replace(/^v/u, "")
    .match(/^(\d+)\.(\d+)\.(\d+)(?:$|[-+])/u);
  if (!match) {
    throw new Error(`${label} must be a complete Node version, got ${value}`);
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function readNodePin(root = repoRoot) {
  const raw = readFileSync(join(root, ".nvmrc"), "utf8")
    .trim()
    .replace(/^v/u, "");
  if (raw.length === 0) {
    throw new Error(".nvmrc is empty");
  }
  parseVersion(raw, ".nvmrc");
  return raw;
}

export function isSupportedNodeVersion(version, pin) {
  const [versionMajor, versionMinor, versionPatch] = parseVersion(
    version,
    "Node version",
  );
  const [pinMajor, pinMinor, pinPatch] = parseVersion(pin, ".nvmrc");
  if (versionMajor !== pinMajor) {
    return false;
  }
  if (versionMinor !== pinMinor) {
    return versionMinor > pinMinor;
  }
  return versionPatch >= pinPatch;
}

function isNodePath(pathValue) {
  try {
    accessSync(pathValue, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

function resolveOverrideNodePath(nodeBinDir, platform) {
  const candidates = platform === "win32" ? ["node.exe", "node"] : ["node"];
  for (const candidate of candidates) {
    const pathValue = resolve(nodeBinDir, candidate);
    if (isNodePath(pathValue)) {
      return pathValue;
    }
  }
  return resolve(nodeBinDir, candidates[0]);
}

function readNodeVersion(nodePath, spawnSyncImpl) {
  const result = spawnSyncImpl(nodePath, ["-p", NODE_VERSION_EXPRESSION], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  if (result.error || result.status !== 0) {
    return null;
  }
  const version = String(result.stdout ?? "").trim();
  return version.length > 0 ? version : null;
}

export function resolveNodeRuntime({
  env = process.env,
  currentNodePath = process.execPath,
  currentNodeVersion = process.versions.node,
  platform = process.platform,
  pin = readNodePin(),
  spawnSyncImpl = crossSpawn.sync,
} = {}) {
  const rawOverride = env.BB_DEV_NODE_BIN_DIR?.trim() ?? "";
  const nodePath =
    rawOverride.length > 0
      ? resolveOverrideNodePath(rawOverride, platform)
      : currentNodePath;
  if (rawOverride.length > 0 && !isNodePath(nodePath)) {
    throw new Error(
      `BB_DEV_NODE_BIN_DIR=${rawOverride} does not contain a Node executable`,
    );
  }

  const nodeVersion =
    rawOverride.length > 0
      ? readNodeVersion(nodePath, spawnSyncImpl)
      : currentNodeVersion;
  if (nodeVersion === null) {
    throw new Error(`Unable to read Node version from ${nodePath}`);
  }
  if (!isSupportedNodeVersion(nodeVersion, pin)) {
    throw new Error(
      `Node ${pin} or newer in major ${pin.split(".")[0]} is required; found ${nodeVersion} at ${nodePath}`,
    );
  }
  return { nodePath, nodeVersion, pin };
}

export function resolveForwardedCommand(command, platform = process.platform) {
  if (platform === "win32" && command.toLowerCase() === "pnpm") {
    return "pnpm.cmd";
  }
  return command;
}

function createChildEnvironment(env, nodePath) {
  const nodeDirectory = dirname(nodePath);
  const pathValue = env.PATH ?? env.Path ?? "";
  const childEnv = { ...env };
  for (const key of Object.keys(childEnv)) {
    if (key.toUpperCase() === "PATH") delete childEnv[key];
  }
  childEnv.PATH = [nodeDirectory, pathValue].filter(Boolean).join(delimiter);
  return childEnv;
}

export function spawnForwardedCommand({
  command,
  args,
  cwd = process.cwd(),
  env,
  platform = process.platform,
  spawnImpl = crossSpawn,
}) {
  return spawnImpl(resolveForwardedCommand(command, platform), args, {
    cwd,
    env,
    shell: false,
    stdio: "inherit",
    windowsHide: true,
  });
}

export function waitForChild(child) {
  return new Promise((resolvePromise, rejectPromise) => {
    child.once("error", rejectPromise);
    child.once("exit", (code, signal) => {
      resolvePromise({ code: code ?? 1, signal });
    });
  });
}

export async function runDevNode({
  args = process.argv.slice(2),
  cwd = process.cwd(),
  env = process.env,
  platform = process.platform,
  currentNodePath = process.execPath,
  currentNodeVersion = process.versions.node,
  pin,
  spawnImpl = crossSpawn,
  spawnSyncImpl = crossSpawn.sync,
  writeOutput = (message) => process.stdout.write(message),
} = {}) {
  const runtime = resolveNodeRuntime({
    currentNodePath,
    currentNodeVersion,
    env,
    pin: pin ?? readNodePin(),
    platform,
    spawnSyncImpl,
  });
  if (args.length === 0 || args[0] === "--print") {
    writeOutput(
      `${runtime.nodeVersion.startsWith("v") ? "" : "v"}${runtime.nodeVersion} ${runtime.nodePath}\n`,
    );
    return 0;
  }

  const [command, ...commandArgs] = args;
  if (!command) {
    throw new Error("A command is required");
  }
  const child = spawnForwardedCommand({
    args: commandArgs,
    command,
    cwd,
    env: createChildEnvironment(env, runtime.nodePath),
    platform,
    spawnImpl,
  });
  const result = await waitForChild(child);
  return result.signal === null ? result.code : 1;
}

export async function main(args = process.argv.slice(2)) {
  return runDevNode({ args });
}

const isMainModule =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      process.stderr.write(`scripts/dev-node.mjs: ${formatError(error)}\n`);
      process.exitCode = 1;
    },
  );
}
