import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
import { access, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve, basename } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { importGrokConversation } from "../plugins/chat-tree/src/native-grok-export.ts";

const [workspaceArg, productArg, officialArg, cleanupMode, cleanupId] =
  process.argv.slice(2);
assert(
  cleanupMode === undefined ||
    (cleanupMode === "--cleanup-only" &&
      /^[0-9a-f-]{36}$/.test(cleanupId ?? "")),
);
assert(
  workspaceArg && productArg && officialArg,
  "Usage: node --import tsx scripts/native-grok-export-recheck.mjs <live-workspace> <product-engine> <official-cli>",
);
const workspace = execFileSync(
  resolve("scripts/live-workspace"),
  ["check", workspaceArg],
  { encoding: "utf8" },
).trim();
const cwd = join(workspace, "project");
await mkdir(cwd, { recursive: true });
const nativeHome = join(homedir(), ".grok");
const env = {
  ...process.env,
  GROK_HOME: nativeHome,
  GROK_SESSION_STATE_HOME: nativeHome,
};
const product = resolve(productArg);
const official = resolve(officialArg);
const turns = [
  {
    prompt: "Synthetic ThinkDeepWide export question one.",
    response: "Synthetic ThinkDeepWide export answer one.",
  },
  {
    prompt: "Synthetic ThinkDeepWide export question two.",
    response: "Synthetic ThinkDeepWide export answer two.",
  },
];
const expected = turns.flatMap((turn) => [turn.prompt, turn.response]);
const evidence = cleanupMode
  ? JSON.parse(
      await readFile(join(workspace, "grok-native-recheck.json"), "utf8"),
    )
  : {
      checkedAt: new Date().toISOString(),
      workspace,
      modelRequests: 0,
      checks: [],
      cleanup: {},
    };

function connect(command) {
  const child = spawn(command, ["agent", "stdio"], { cwd, env, stdio: "pipe" });
  child.stderr.resume();
  const closed = new Promise((resolve) =>
    child.once("close", (code, signal) => resolve({ code, signal })),
  );
  const pending = new Map();
  const replay = [];
  let nextId = 0;
  const lines = createInterface({ input: child.stdout });
  function fail(error) {
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    pending.clear();
  }
  child.once("error", fail);
  child.once("exit", () => fail(new Error("Grok exited before RPC completed")));
  lines.on("line", (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (
      message.method === "session/update" &&
      typeof message.params?.update?.content?.text === "string"
    )
      replay.push(message.params.update.content.text);
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    clearTimeout(request.timer);
    if (message.error) {
      const error = new Error(
        `Grok RPC ${message.error.code}: ${message.error.message}`,
      );
      error.rpcData = message.error.data;
      request.reject(error);
    } else request.resolve(message.result);
  });
  return {
    replay,
    call(method, params) {
      assert(
        [
          "initialize",
          "session/load",
          "session/list",
          "_x.ai/session/delete",
          "_x.ai/session/state",
        ].includes(method),
      );
      return new Promise((resolve, reject) => {
        const id = ++nextId;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`${method} timed out`));
        }, 30000);
        pending.set(id, { resolve, reject, timer });
        child.stdin.write(
          JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n",
        );
      });
    },
    async close() {
      fail(new Error("Grok recheck closed"));
      child.stdin.end();
      let timer;
      const result = await Promise.race([
        closed,
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(null), 2000);
        }),
      ]);
      clearTimeout(timer);
      if (!result) child.kill("SIGTERM");
      const exit = result ?? (await closed);
      lines.close();
      return exit;
    },
  };
}

const initialize = {
  protocolVersion: 1,
  clientInfo: { name: "thinkdeepwide-export-recheck", version: "1" },
  clientCapabilities: {
    fs: { readTextFile: false, writeTextFile: false },
    terminal: false,
  },
};
let sessionId = cleanupId;
try {
  if (cleanupMode) {
    assert.equal(evidence.workspace, workspace);
    assert.equal(evidence.sessionId, cleanupId);
    assert(
      evidence.checks.length === 2 &&
        evidence.checks.every(
          (check) => check.loaded && check.exactReplayMessages === 4,
        ),
    );
    evidence.cleanup = {};
  } else {
    const imported = await importGrokConversation({
      command: product,
      cwd,
      env,
      title: `ThinkDeepWide Grok export ${basename(workspace)}`,
      turns,
    });
    sessionId = imported.sessionId;
    evidence.sessionId = sessionId;
    for (const [kind, command] of [
      ["product", product],
      ["official", official],
    ]) {
      const rpc = connect(command);
      const check = {
        kind,
        command,
        version: execFileSync(command, ["--version"], {
          encoding: "utf8",
        }).trim(),
      };
      evidence.checks.push(check);
      try {
        const init = await rpc.call("initialize", initialize);
        assert.equal(init.protocolVersion, 1);
        check.authenticationMethodIds = (init.authMethods ?? []).map(
          (method) => method.id,
        );
        const result = await rpc.call("session/load", {
          sessionId,
          cwd,
          mcpServers: [],
        });
        assert(result && typeof result === "object");
        assert.deepEqual(
          rpc.replay.filter((text) => expected.includes(text)),
          expected,
        );
        check.loaded = true;
        check.exactReplayMessages = expected.length;
      } finally {
        check.processExit = await rpc.close();
      }
    }
  }
  evidence.passed = true;
} catch (error) {
  evidence.passed = false;
  evidence.error = error.message;
  process.exitCode = 1;
} finally {
  if (sessionId) {
    const rpc = connect(product);
    try {
      await rpc.call("initialize", initialize);
      if (!cleanupMode) {
        const deleted = await rpc.call("_x.ai/session/delete", {
          sessionId,
          cwd,
          kind: "build",
        });
        assert.equal(deleted.success, true);
      }
      await assert.rejects(
        rpc.call("_x.ai/session/state", { sessionId, cwd }),
        (error) =>
          /session not found/i.test(
            error.message + " " + JSON.stringify(error.rpcData),
          ),
      );
      for (const entry of await readdir(join(nativeHome, "sessions"), {
        withFileTypes: true,
      })) {
        if (entry.isDirectory())
          await assert.rejects(
            access(join(nativeHome, "sessions", entry.name, sessionId)),
            { code: "ENOENT" },
          );
      }
      const db = new DatabaseSync(
        join(nativeHome, "sessions", "session_search.sqlite"),
        {
          readOnly: true,
        },
      );
      try {
        assert.equal(
          db
            .prepare(
              "SELECT COUNT(*) AS n FROM session_docs WHERE session_id = ?",
            )
            .get(sessionId).n,
          0,
        );
      } finally {
        db.close();
      }
      evidence.cleanup.nativeSessionRemoved = true;
      evidence.cleanup.searchRows = 0;
    } catch (error) {
      evidence.cleanup.error = error.message;
      evidence.passed = false;
      process.exitCode = 1;
    } finally {
      evidence.cleanup.processExit = await rpc.close();
    }
  }
  await writeFile(
    join(workspace, "grok-native-recheck.json"),
    JSON.stringify(evidence, null, 2) + "\n",
  );
  console.log(JSON.stringify(evidence, null, 2));
}
