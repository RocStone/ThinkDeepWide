import assert from "node:assert/strict";
import { createConnection } from "node:net";
import { execFileSync } from "node:child_process";
import { readFile, readdir, access, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export function inspectDesktopProcesses(lines, appPath, qaWorkspaces) {
  const binary = join(appPath, "Contents/MacOS/ThinkDeepWide");
  const processes = lines.flatMap((line) => {
    const match = line.trim().match(/^(\d+)\s+(.+)$/);
    return match ? [{ pid: Number(match[1]), command: match[2] }] : [];
  });
  const owned = processes.filter(
    (p) => p.command === binary || p.command.startsWith(binary + " "),
  );
  const testing = owned.filter((p) =>
    /(?:^|\s)--(?:inspect(?:-brk)?|remote-debugging-port|remote-debugging-pipe|use-mock-keychain|password-store|user-data-dir)(?:=|\s|$)/.test(
      p.command,
    ),
  );
  const normalMain = owned.filter((p) => p.command === binary);
  const qa = processes.filter((p) =>
    qaWorkspaces.some((root) => p.command.startsWith(root + "/")),
  );
  return {
    normalMainCount: normalMain.length,
    testProcessIds: testing.map((p) => p.pid),
    qaProcessIds: qa.map((p) => p.pid),
  };
}

export function assertPassedVerification(state, key) {
  assert.equal(
    state.runs?.at(-1)?.status,
    "passed",
    `Latest verification must pass: ${key}`,
  );
}

export function areDiagnosticsHidden(settings) {
  if (!settings?.schema || typeof settings.schema !== "object") return false;
  // Release runtimes do not register this development-only setting.
  return (
    !Object.hasOwn(settings.schema, "hideDiagnostics") ||
    settings.values?.hideDiagnostics === true
  );
}

export function isPortClosed(port) {
  return new Promise((resolve) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    const finish = (closed) => {
      socket.destroy();
      resolve(closed);
    };
    socket.setTimeout(1000, () => finish(false));
    socket.once("connect", () => finish(false));
    socket.once("error", (error) => finish(error.code === "ECONNREFUSED"));
  });
}

async function main() {
  const { values } = parseArgs({
    options: {
      "server-url": { type: "string", default: "http://127.0.0.1:38886" },
      "app-path": {
        type: "string",
        default: "/Applications/ThinkDeepWide.app",
      },
      "data-dir": {
        type: "string",
        default: join(homedir(), ".thinkdeepwide"),
      },
      "verify-key": { type: "string", multiple: true, default: [] },
      "qa-workspace": { type: "string", multiple: true, default: [] },
      "stopped-port": { type: "string", multiple: true, default: [] },
      "absent-path": { type: "string", multiple: true, default: [] },
      restore: { type: "boolean", default: false },
    },
  });
  const base = new URL(values["server-url"]);
  assert(
    base.protocol === "http:" &&
      base.hostname === "127.0.0.1" &&
      base.pathname === "/" &&
      !base.username &&
      !base.password &&
      !base.search &&
      !base.hash,
    "Only a loopback Server URL is allowed",
  );
  assert(
    values["verify-key"].length > 0,
    "Supply the passed verification keys for this handoff",
  );
  const gitDir = execFileSync(
    "git",
    ["rev-parse", "--git-path", "roc-verification"],
    { encoding: "utf8" },
  ).trim();
  for (const key of values["verify-key"]) {
    assert(/^[a-zA-Z0-9_-]+$/.test(key), "Invalid verification key");
    assertPassedVerification(
      JSON.parse(await readFile(join(gitDir, key, "state.json"), "utf8")),
      key,
    );
  }
  async function request(path, options) {
    const response = await fetch(new URL(path, base), {
      ...options,
      signal: AbortSignal.timeout(10000),
    });
    assert(response.ok, `Server request failed: ${response.status}`);
    return response.json();
  }
  const config = await request("/api/v1/system/config");
  assert.equal(
    await realpath(config.dataDir),
    await realpath(values["data-dir"]),
    "Server must use the intended normal data directory",
  );
  let settings = await request("/api/v1/plugins/chat-tree/settings");
  if (
    values.restore &&
    Object.hasOwn(settings.schema ?? {}, "hideDiagnostics")
  ) {
    await request("/api/v1/plugins/chat-tree/settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ values: { hideDiagnostics: true } }),
    });
    settings = await request("/api/v1/plugins/chat-tree/settings");
  }
  const appPath = resolve(values["app-path"]);
  const workspaces = values["qa-workspace"].map((p) => resolve(p));
  const processState = inspectDesktopProcesses(
    execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" }).split(
      "\n",
    ),
    appPath,
    workspaces,
  );
  const remainingWorkspaces = [];
  const expectedAbsent = [
    ...workspaces,
    ...values["absent-path"].map((p) => resolve(p)),
  ];
  for (const path of expectedAbsent) {
    try {
      await access(path);
      remainingWorkspaces.push(path);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  const installationResidue = (await readdir("/Applications")).filter((name) =>
    /^\.thinkdeepwide-(?:before-|.*stage)/.test(name),
  );
  const activeTestPorts = [];
  for (const value of values["stopped-port"]) {
    const port = Number(value);
    assert(
      Number.isInteger(port) && port > 0 && port <= 65535,
      "Invalid stopped port",
    );
    if (!(await isPortClosed(port))) activeTestPorts.push(port);
  }
  const checks = {
    activeTestPorts,
    diagnosticsHidden: areDiagnosticsHidden(settings),
    normalMainCount: processState.normalMainCount,
    testProcessIds: processState.testProcessIds,
    qaProcessIds: processState.qaProcessIds,
    remainingWorkspaces,
    installationResidue,
  };
  const passed =
    activeTestPorts.length === 0 &&
    checks.diagnosticsHidden &&
    checks.normalMainCount === 1 &&
    checks.testProcessIds.length === 0 &&
    checks.qaProcessIds.length === 0 &&
    remainingWorkspaces.length === 0 &&
    installationResidue.length === 0;
  console.log(
    JSON.stringify(
      {
        status: passed ? "passed" : "failed",
        checks,
        visualReviewRequired: true,
      },
      null,
      2,
    ),
  );
  if (!passed) process.exitCode = 1;
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
