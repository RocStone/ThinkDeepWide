import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { createInterface } from "node:readline";
import { realpath, stat } from "node:fs/promises";
import { basename, join, normalize } from "node:path";
import { pathToFileURL } from "node:url";

const execFileAsync = promisify(execFile);

const repoRoot = normalize(new URL("../", import.meta.url).pathname);
const liveRoot = process.env.BB_LIVE_WORKSPACE_ROOT || "/tmp/thinkdeepwide-test-workspaces/";

function usage() {
  return `Usage:
  scripts/dev-node node --import tsx scripts/native-export-cli-recheck.mjs \\
    --workspace <live-workspace> \\
    --native-home <codex-home> \\
    --product-engine <codex-app-server> \\
    --official-cli <codex-cli>

  Cleanup after Desktop inspection:
  scripts/dev-node node --import tsx scripts/native-export-cli-recheck.mjs --cleanup \\
    --workspace <live-workspace> \\
    --native-home <codex-home> \\
    --official-cli <codex-cli> \\
    --session-id <session-id> \\
    --project-id <project-id>`;
}

function option(args, name) {
  const index = args.indexOf(name);
  if (index < 0 || !args[index + 1]) throw new Error(usage());
  return args[index + 1];
}

function assertPathInside(path, root, label) {
  const normalizedPath = normalize(path);
  const normalizedRoot = normalize(root).replace(/\/$/, "") + "/";
  if (!normalizedPath.startsWith(normalizedRoot)) {
    throw new Error(`${label} must be inside ${root}.`);
  }
  return normalizedPath;
}

function assertSafeNativeHome(path) {
  if (normalize(path) !== normalize(`${process.env.HOME}/.codex`)) {
    throw new Error(
      `This recheck intentionally writes only to ${process.env.HOME}/.codex.`,
    );
  }
  return normalize(path);
}

async function assertDirectory(path, label) {
  try {
    if (!(await stat(path)).isDirectory()) throw new Error();
  } catch {
    throw new Error(`${label} must be an existing directory: ${path}`);
  }
}

function processEnv(nativeHome) {
  const env = { ...process.env };
  env.CODEX_HOME = nativeHome;
  env.CODEX_SESSION_STATE_HOME = nativeHome;
  env.CODEX_SQLITE_HOME = nativeHome;
  delete env.CODEX_CHAT_TREE_INHERIT_FORK_SESSION_ID;
  return env;
}

function responseError(value) {
  if (!value || typeof value !== "object") return null;
  const error = value.error;
  if (!error || typeof error !== "object") return null;
  return typeof error.message === "string" ? error.message : "unknown error";
}

function spawnRpc(command, args, env, cwd, label) {
  const child = spawn(command, args, {
    cwd,
    env,
    shell: false,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const reader = createInterface({ input: child.stdout });
  const pending = new Map();
  let nextId = 1;
  let closed = false;
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
    if (stderr.length > 8_000) stderr = stderr.slice(-8_000);
  });
  child.on("error", (error) => {
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  });
  child.on("exit", (code, signal) => {
    if (closed) return;
    const error = new Error(
      `${label} exited before completing RPC (${code ?? signal ?? "unknown"}).`,
    );
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  });
  reader.on("line", (line) => {
    let value;
    try {
      value = JSON.parse(line);
    } catch {
      return;
    }
    if (!Number.isInteger(value?.id)) return;
    const request = pending.get(value.id);
    if (!request) return;
    pending.delete(value.id);
    clearTimeout(request.timer);
    const error = responseError(value);
    if (error) request.reject(new Error(`${label} RPC error: ${error}`));
    else request.resolve(value.result);
  });
  const call = (method, params) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${label} RPC ${method} timed out.`));
      }, 30_000);
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`,
      );
    });
  const notify = (method, params) => {
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`,
    );
  };
  const close = async () => {
    closed = true;
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(new Error(`${label} closed.`));
    }
    pending.clear();
    reader.close();
    child.stdin.end();
    if (child.exitCode !== null || child.signalCode !== null) return;
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        child.kill("SIGTERM");
        resolve();
      }, 2_000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  };
  return { call, close, getStderr: () => stderr, notify };
}

function assertUuid(value, label) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error(`${label} must be a UUID.`);
  }
  return value;
}

async function listProjects(rpc) {
  let cursor = null;
  const cursors = new Set();
  const projects = [];
  do {
    const page = await rpc.call("project/list", { cursor, limit: 100 });
    projects.push(...(page?.data ?? []));
    cursor = page?.nextCursor ?? null;
    if (cursor !== null) {
      if (cursors.has(cursor)) throw new Error("Cleanup saw a repeated project list cursor.");
      cursors.add(cursor);
    }
  } while (cursor !== null);
  return projects;
}

async function cleanupOfficialExport({
  cwd,
  nativeHome,
  officialCli,
  sessionId,
  projectId,
  expectedTitle,
}) {
  const rpc = spawnRpc(
    officialCli,
    [
      "-c",
      `sqlite_home=${JSON.stringify(nativeHome)}`,
      "app-server",
      "--stdio",
    ],
    processEnv(nativeHome),
    cwd,
    "official Codex CLI app-server cleanup",
  );
  try {
    await rpc.call("initialize", {
      clientInfo: { name: "thinkdeepwide-native-export-cli-cleanup", version: "1" },
      capabilities: { experimentalApi: true },
    });
    rpc.notify("initialized", {});
    const project = (await listProjects(rpc)).find((entry) => entry?.id === projectId);
    if (!project || !(project.roots ?? []).some((root) => root?.path === cwd)) {
      throw new Error("Cleanup refused: the project id is not registered for this workspace.");
    }
    const read = await rpc.call("thread/read", { threadId: sessionId, includeTurns: false });
    const thread = read?.thread;
    if (
      !thread ||
      thread.id !== sessionId ||
      thread.cwd !== cwd ||
      (thread.name ?? thread.preview) !== expectedTitle
    ) {
      throw new Error("Cleanup refused: the session identity does not match this recheck.");
    }
    await rpc.call("thread/delete", { threadId: sessionId });
    await rpc.call("project/delete", { projectId });
    if ((await listProjects(rpc)).some((entry) => entry?.id === projectId)) {
      throw new Error("Cleanup did not remove the temporary project.");
    }
    const threadsAfter = await rpc.call("thread/list", {
      cwd,
      limit: 100,
      sortKey: "created_at",
      archived: false,
      sourceKinds: [],
      useStateDbOnly: true,
    });
    if ((threadsAfter?.data ?? []).some((entry) => entry?.id === sessionId)) {
      throw new Error("Cleanup did not remove the temporary session.");
    }
    return { status: "cleaned", sessionId, projectId, cwd };
  } finally {
    await rpc.close();
  }
}

async function readOfficialSession({
  cwd,
  nativeHome,
  officialCli,
  sessionId,
  expectedTurns,
}) {
  const rpc = spawnRpc(
    officialCli,
    [
      "-c",
      `sqlite_home=${JSON.stringify(nativeHome)}`,
      "app-server",
      "--stdio",
    ],
    processEnv(nativeHome),
    cwd,
    "official Codex CLI app-server",
  );
  try {
    await rpc.call("initialize", {
      clientInfo: { name: "thinkdeepwide-native-export-cli-recheck", version: "1" },
      capabilities: { experimentalApi: true },
    });
    rpc.notify("initialized", {});
    const read = await rpc.call("thread/read", {
      threadId: sessionId,
      includeTurns: true,
    });
    const thread = read?.thread;
    if (!thread || thread.id !== sessionId) throw new Error("Official CLI read returned the wrong session.");
    if (thread.cwd !== cwd) throw new Error("Official CLI read returned the wrong cwd.");
    if (!Array.isArray(thread.turns) || thread.turns.length !== expectedTurns.length) {
      throw new Error("Official CLI read returned the wrong turn count.");
    }
    const turns = thread.turns.map((turn, index) => {
      const user = (turn.items ?? []).find((item) => item?.type === "userMessage");
      const agent = (turn.items ?? []).find((item) => item?.type === "agentMessage");
      const prompt = user?.content?.find((item) => item?.type === "text")?.text;
      const response = agent?.text;
      if (prompt !== expectedTurns[index].prompt || response !== expectedTurns[index].response) {
        throw new Error(`Official CLI read returned different text for turn ${index + 1}.`);
      }
      return { promptLength: prompt.length, responseLength: response.length };
    });
    const projects = await listProjects(rpc);
    const project = projects.find((entry) =>
      (entry.roots ?? []).some((root) => root?.path === cwd),
    );
    if (!project?.id) throw new Error("Official CLI did not list the exported project.");
    const listing = await rpc.call("thread/list", {
      cwd,
      projectId: project.id,
      limit: 100,
      sortKey: "created_at",
      archived: false,
      sourceKinds: [],
      useStateDbOnly: true,
    });
    if (!(listing?.data ?? []).some((entry) => entry?.id === sessionId)) {
      throw new Error("Official CLI did not list the exported session in the project.");
    }
    return {
      projectId: project.id,
      sessionId,
      title: thread.name ?? thread.preview ?? null,
      cwd,
      turns,
      listCount: (listing.data ?? []).length,
      appServerVersion: (await execFileAsync(officialCli, ["--version"])).stdout.trim(),
    };
  } finally {
    await rpc.close();
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help")) {
    console.log(usage());
    return;
  }
  const cleanup = args.includes("--cleanup");
  const workspace = assertPathInside(
    await realpath(option(args, "--workspace")),
    liveRoot,
    "workspace",
  );
  if (normalize(workspace).slice(normalize(liveRoot).length).includes("/")) {
    throw new Error("workspace must be a direct child of the live workspace root.");
  }
  const project = assertPathInside(await realpath(join(workspace, "project")), workspace, "project");
  await assertDirectory(project, "workspace/project");
  const nativeHome = assertSafeNativeHome(option(args, "--native-home"));
  const officialCli = option(args, "--official-cli");
  await assertDirectory(workspace, "workspace");
  const title = `ThinkDeepWide native export CLI recheck ${basename(workspace)}`;
  if (cleanup) {
    const result = await cleanupOfficialExport({
      cwd: project,
      nativeHome,
      officialCli,
      sessionId: assertUuid(option(args, "--session-id"), "session-id"),
      projectId: assertUuid(option(args, "--project-id"), "project-id"),
      expectedTitle: title,
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  const productEngine = option(args, "--product-engine");
  const turns = [
    {
      prompt: "TDW CLI recheck synthetic question one.",
      response: "TDW CLI recheck synthetic answer one.",
    },
    {
      prompt: "TDW CLI recheck synthetic question two.",
      response: "TDW CLI recheck synthetic answer two.",
    },
  ];
  const { importCodexConversation } = await import(
    pathToFileURL(join(repoRoot, "plugins/chat-tree/src/native-codex-export.ts")).href
  );
  const imported = await importCodexConversation({
    command: productEngine,
    args: ["-c", `sqlite_home=${JSON.stringify(nativeHome)}`],
    cwd: project,
    title,
    turns,
    env: processEnv(nativeHome),
  });
  const official = await readOfficialSession({
    cwd: project,
    nativeHome,
    officialCli,
    sessionId: imported.sessionId,
    expectedTurns: turns,
  });
  console.log(
    JSON.stringify(
      {
        status: "passed",
        sideEffects: {
          modelCalls: 0,
          promptSends: 0,
          importedSessionRetained: true,
          projectRetained: true,
        },
        workspace,
        project,
        nativeHome: "~/.codex",
        title,
        sessionId: imported.sessionId,
        projectId: official.projectId,
        official,
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
