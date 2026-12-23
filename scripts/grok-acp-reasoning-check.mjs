import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const { z } = createRequire(
  new URL("../packages/provider-bridge-acp/package.json", import.meta.url),
)("zod");
import { KNOWN_ACP_AGENTS } from "../plugins/provider-acp/src/known-agents.ts";
import { handleLine } from "../packages/provider-bridge-acp/src/bridge/bridge.ts";
import { createAcpAgentConnection } from "../packages/provider-bridge-acp/src/bridge/agent-connection.ts";
import { PROVIDER_BRIDGE_PROTOCOL_VERSION } from "../packages/provider-bridge-protocol/src/index.ts";
import {
  assembleCapturedThreadEvents,
  captureBridgeJsonRpcOutput,
} from "../packages/provider-bridge-protocol/src/testing/index.ts";

const args = process.argv.slice(2);
const workspaceArg = args[args.indexOf("--workspace") + 1];
const engineArg = args[args.indexOf("--engine") + 1];
assert(
  args.includes("--workspace") && args.includes("--engine"),
  "Usage: scripts/dev-node node --conditions=source --import tsx scripts/grok-acp-reasoning-check.mjs --workspace <live-workspace> --engine <modified-grok-binary> [--no-send]",
);
const noSend = args.includes("--no-send");
const workspace = execFileSync(
  resolve("scripts/live-workspace"),
  ["check", workspaceArg],
  { encoding: "utf8" },
).trim();
const engine = resolve(engineArg);
const cwd = join(workspace, "project");
const stateHome = join(workspace, "grok-session-state");
await mkdir(cwd, { recursive: true });
await mkdir(stateHome, { recursive: true });
const env = {
  GROK_HOME: process.env.GROK_HOME || join(homedir(), ".grok"),
  GROK_SESSION_STATE_HOME: stateHome,
  GROK_WORKSPACE_HOME: join(workspace, "grok-workspace"),
  GROK_WORKSPACE_EVENTS_ENABLED: "true",
};
const grok = KNOWN_ACP_AGENTS.find((agent) => agent.id === "grok");
assert(grok);
const launch = { ...grok.launch, command: engine };
const options = (reasoningLevel, model = "grok-4.6") => ({
  permissionMode: "full",
  permissionScope: "full",
  approvalReviewer: null,
  permissionEscalation: null,
  model,
  reasoningLevel,
  envVars: env,
  providerOptions: { acpDialect: "grok", acpLaunchSpec: launch },
});
const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));
const readJsonl = async (file) =>
  (await readFile(file, "utf8"))
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
async function waitFor(read, description, timeout = 45_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await read();
    if (value !== undefined) return value;
    await new Promise((done) => setTimeout(done, 50));
  }
  throw new Error(`Timed out: ${description}`);
}
function ownedChildren() {
  return execFileSync("ps", ["-axo", "pid=,ppid=,command="], {
    encoding: "utf8",
  })
    .split("\n")
    .filter((line) => {
      const match = line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/);
      return (
        match && Number(match[2]) === process.pid && match[3].startsWith(engine)
      );
    });
}
async function cleanupNative(sessionId) {
  const connection = createAcpAgentConnection({
    command: engine,
    args: ["agent", "stdio"],
    cwd,
    env: { ...process.env, ...env },
    recordThreadId: null,
    onNotification() {},
    onRequest(_method, _params, responder) {
      responder.error(-32601, "Unavailable");
    },
    onExit() {},
  });
  async function call(method, params) {
    let settled = false;
    let result;
    let error;
    connection.request({ method, params, resultSchema: z.unknown() }).then(
      (value) => {
        result = value;
        settled = true;
      },
      (caught) => {
        error = caught;
        settled = true;
      },
    );
    await waitFor(() => (settled ? true : undefined), method);
    if (error) throw error;
    return result;
  }
  try {
    await call("initialize", {
      protocolVersion: 1,
      clientInfo: { name: "tdw-reasoning-check", version: "1" },
      clientCapabilities: {},
    });
    const deleted = await call("_x.ai/session/delete", {
      sessionId,
      cwd,
      kind: "build",
    });
    assert.equal(deleted.success, true);
  } finally {
    connection.kill();
    await waitFor(
      () => (connection.exited ? true : undefined),
      "cleanup child exit",
      10_000,
    );
  }
}
const output = captureBridgeJsonRpcOutput();
let serial = 0;
const threadId = `grok-check-${process.pid}`;
let sessionId;
let sessionDir;
let failure;
const evidence = {
  checkedAt: new Date().toISOString(),
  mode: noSend ? "no-send" : "send",
  engineVersion: execFileSync(engine, ["--version"], {
    encoding: "utf8",
  }).trim(),
  checks: {},
  cleanup: {},
};
async function send(method, params) {
  const id = ++serial;
  handleLine(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
  const response = await waitFor(
    () => output.messages.find((message) => message.id === id),
    method,
  );
  assert(!response.error, `${method}: ${JSON.stringify(response.error)}`);
  return response.result;
}
async function stop() {
  await send("thread/stop", {
    threadId,
    providerThreadId: sessionId,
    intent: "release",
    activeTurnId: null,
  });
  await waitFor(
    () => (ownedChildren().length === 0 ? true : undefined),
    "bridge child exit",
    10_000,
  );
}
try {
  await send("initialize", {
    protocolVersion: PROVIDER_BRIDGE_PROTOCOL_VERSION,
    client: { name: "tdw-reasoning-check", version: "1" },
  });
  const started = await send("thread/start", {
    threadId,
    cwd,
    instructionMode: "append",
    options: options(noSend ? "high" : "low", noSend ? "grok-4.5" : "grok-4.6"),
  });
  sessionId = started.providerThreadId;
  assert.equal(typeof sessionId, "string");
  evidence.sessionId = sessionId;
  sessionDir = join(stateHome, "sessions", encodeURIComponent(cwd), sessionId);
  const summaryPath = join(sessionDir, "summary.json");
  await waitFor(
    () => (existsSync(summaryPath) ? true : undefined),
    "native summary",
  );
  const summary = await waitFor(
    async () => {
      const value = await readJson(summaryPath);
      return value.current_model_id === (noSend ? "grok-4.5" : "grok-4.6") &&
        value.reasoning_effort === (noSend ? "high" : "low")
        ? value
        : undefined;
    },
    "persisted new-session selection",
    5_000,
  );
  assert.equal(summary.current_model_id, noSend ? "grok-4.5" : "grok-4.6");
  assert.equal(summary.reasoning_effort, noSend ? "high" : "low");
  evidence.checks.newSession = {
    model: summary.current_model_id,
    reasoning: summary.reasoning_effort,
  };
  if (noSend) {
    await stop();
    await writeFile(
      summaryPath,
      `${JSON.stringify({ ...summary, reasoning_effort: "xhigh" })}\n`,
    );
    const resumed = await send("thread/resume", {
      threadId,
      cwd,
      instructionMode: "append",
      providerThreadId: sessionId,
      options: options("low"),
    });
    assert.equal(resumed.providerThreadId, sessionId);
    const restored = await waitFor(async () => {
      const value = await readJson(summaryPath);
      return value.current_model_id === "grok-4.6" &&
        value.reasoning_effort === "low"
        ? value
        : undefined;
    }, "restored model and effort");
    evidence.checks.resume = {
      before: { model: "grok-4.5", reasoning: "xhigh" },
      after: {
        model: restored.current_model_id,
        reasoning: restored.reasoning_effort,
      },
    };
  } else {
    const start = Date.now();
    await send("turn/start", {
      threadId,
      providerThreadId: sessionId,
      clientRequestId: "creq_abcdefghjk",
      options: options("low"),
      input: [{ type: "text", text: "1", mentions: [] }],
    });
    const completed = await waitFor(
      () =>
        assembleCapturedThreadEvents(output.messages, "grok").find(
          (event) => event.type === "turn/completed",
        ),
      "turn completed",
      180_000,
    );
    assert.equal(completed.status, "completed");
    evidence.turnDurationMs = Date.now() - start;
    const chat = await readJsonl(join(sessionDir, "chat_history.jsonl"));
    const assistants = chat.filter((item) => item.type === "assistant");
    assert(assistants.length > 0);
    assert(
      assistants.every(
        (item) =>
          item.model_id === "grok-4.6-build" && item.reasoning_effort === "low",
      ),
    );
    const events = await readJsonl(join(sessionDir, "events.jsonl"));
    evidence.checks.response = {
      model: "grok-4.6-build",
      reasoning: "low",
      assistantCalls: assistants.length,
      toolCalls: events.filter((item) => item.type === "tool_started").length,
    };
    const finalSummary = await readJson(summaryPath);
    assert.equal(finalSummary.reasoning_effort, "low");
    assert.equal(finalSummary.current_model_id, "grok-4.6");
  }
} catch (error) {
  failure = error;
} finally {
  try {
    if (sessionId) {
      await stop();
      await cleanupNative(sessionId);
      assert(!existsSync(sessionDir));
      const indexPath = join(stateHome, "sessions", "session_search.sqlite");
      let indexRows = 0;
      if (existsSync(indexPath)) {
        const db = new DatabaseSync(indexPath, { readOnly: true });
        try {
          indexRows = Number(
            db
              .prepare(
                "SELECT COUNT(*) AS n FROM session_docs WHERE session_id = ?",
              )
              .get(sessionId).n,
          );
        } finally {
          db.close();
        }
      }
      assert.equal(indexRows, 0);
      await waitFor(
        () => (ownedChildren().length === 0 ? true : undefined),
        "all owned children exit",
        10_000,
      );
      evidence.cleanup = {
        nativeDirectory: false,
        indexRows,
        childProcesses: 0,
      };
    }
  } catch (error) {
    evidence.cleanup.error = error.message;
    failure ??= error;
  }
  output.restore();
  evidence.status = failure ? "failed" : "passed";
  if (failure) {
    evidence.error = failure.message;
    evidence.warnings = output.messages
      .filter((message) => message.method?.includes("warning"))
      .map((message) => message.params);
  }
  await writeFile(
    join(workspace, `grok-acp-${noSend ? "preflight" : "send"}.json`),
    `${JSON.stringify(evidence, null, 2)}\n`,
  );
  console.log(JSON.stringify(evidence, null, 2));
}
if (failure) process.exitCode = 1;
