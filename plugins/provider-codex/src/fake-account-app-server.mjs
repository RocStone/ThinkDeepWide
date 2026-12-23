import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

if (process.env.BB_FAKE_CODEX_ACCOUNT_ENV_FILE) {
  appendFileSync(
    process.env.BB_FAKE_CODEX_ACCOUNT_ENV_FILE,
    JSON.stringify({
      argv: process.argv.slice(2),
      codexHome: process.env.CODEX_HOME,
      sqliteHome: process.env.CODEX_SQLITE_HOME,
      sessionStateHome: process.env.CODEX_SESSION_STATE_HOME,
    }) + "\n",
  );
}

function send(message) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
}

const lines = createInterface({ input: process.stdin, terminal: false });
lines.on("line", (line) => {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  if (message.method === "initialize") {
    send({ id: message.id, result: {} });
  } else if (message.method === "account/read") {
    if (process.env.BB_FAKE_CODEX_EMIT_STARTUP_ACCOUNT_UPDATED === "1") {
      send({
        method: "account/updated",
        params: {
          authMode: "chatgpt",
          planType: "plus",
          reason: "workspaceRoutingReady",
        },
      });
      send({
        id: message.id,
        result: {
          account: {
            type: "chatgpt",
            email: "person@example.com",
            planType: "plus",
          },
          requiresOpenaiAuth: true,
        },
      });
      return;
    }
    send({
      id: message.id,
      result: { account: null, requiresOpenaiAuth: true },
    });
  } else if (message.method === "account/login/start") {
    send({
      id: message.id,
      result: {
        type: "chatgpt",
        authUrl: "https://auth.example.test/authorize?code=opaque",
        loginId: "fake-login-1",
      },
    });
    if (process.env.BB_FAKE_CODEX_EMIT_LOGIN_ACCOUNT_UPDATED === "1") {
      send({
        method: "account/updated",
        params: {
          authMode: "chatgpt",
          planType: "plus",
          reason: null,
        },
      });
    }
  } else if (message.method === "account/login/cancel") {
    send({ id: message.id, result: { status: "canceled" } });
  } else if (message.method === "account/logout") {
    send({ id: message.id, result: {} });
  }
});
