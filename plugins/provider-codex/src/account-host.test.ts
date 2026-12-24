import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createCodexAccountHost,
  resolveCodexAccountLaunch,
} from "./account-host.js";

const fakeServer = new URL("./fake-account-app-server.mjs", import.meta.url);
const temporaryDirectories: string[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => fs.rm(directory, { recursive: true, force: true })),
  );
});

function context(
  dataDir: string,
  emitted: Array<{ signal: string; payload: unknown }>,
) {
  const lifecycle = new AbortController();
  return {
    signal: new AbortController().signal,
    lifecycle: { signal: lifecycle.signal },
    experimental_paths: { dataDir },
    experimental_retainWorker: () => ({ dispose: async () => {} }),
    experimental_emitSignal: async (signal: string, payload: unknown) => {
      emitted.push({ signal, payload });
    },
  } as never;
}

describe("Codex account host", () => {
  it("keeps a managed app-server direct and puts the CLI subcommand after config", () => {
    expect(
      resolveCodexAccountLaunch(
        { BB_CODEX_APP_SERVER_PATH: "/opt/bb/codex-app-server" },
        "/tmp/bb/sqlite",
      ),
    ).toEqual({
      command: "/opt/bb/codex-app-server",
      args: ["-c", 'sqlite_home="/tmp/bb/sqlite"'],
    });
    expect(resolveCodexAccountLaunch({}, "/tmp/bb/sqlite")).toEqual({
      command: "codex",
      args: ["-c", 'sqlite_home="/tmp/bb/sqlite"', "app-server"],
    });
  });

  it("serializes login starts while parallel status reads preserve the pending login", async () => {
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), "thinkdeepwide-codex-account-race-"),
    );
    temporaryDirectories.push(root);
    vi.stubEnv("BB_CODEX_BRIDGE_APP_SERVER_COMMAND", process.execPath);
    vi.stubEnv(
      "BB_CODEX_BRIDGE_APP_SERVER_ARGS",
      JSON.stringify([fakeServer.pathname]),
    );
    const accountHost = createCodexAccountHost();
    const hostContext = context(root, []);
    try {
      await Promise.all([
        accountHost.handlers["account/read"]({}, hostContext),
        accountHost.handlers["account/read"]({}, hostContext),
      ]);
      const first = accountHost.handlers["account/login/start"](
        { type: "chatgpt" },
        hostContext,
      );
      await expect(
        accountHost.handlers["account/login/start"](
          { type: "chatgpt" },
          hostContext,
        ),
      ).rejects.toThrow("already in progress");
      await first;
      const statuses = await Promise.all([
        accountHost.handlers["account/read"]({}, hostContext),
        accountHost.handlers["account/read"]({}, hostContext),
      ]);
      for (const status of statuses)
        expect(status.pendingLogin).toMatchObject({
          loginId: "fake-login-1",
          authUrl: "https://auth.example.test/authorize?code=opaque",
          expiresAt: expect.any(Number),
        });
      await expect(
        accountHost.handlers["account/login/cancel"](
          { loginId: "fake-login-1" },
          hostContext,
        ),
      ).resolves.toEqual({ status: "canceled" });
    } finally {
      await accountHost.dispose();
    }
  });

  it("uses native account RPC and isolates session and SQLite state per Host worker", async () => {
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), "bb-codex-account-host-"),
    );
    temporaryDirectories.push(root);
    const envFile = path.join(root, "launch.jsonl");
    const sharedHome = path.join(root, "shared-codex-home");
    vi.stubEnv("CODEX_HOME", sharedHome);
    vi.stubEnv("BB_CODEX_BRIDGE_APP_SERVER_COMMAND", process.execPath);
    vi.stubEnv(
      "BB_CODEX_BRIDGE_APP_SERVER_ARGS",
      JSON.stringify([fakeServer.pathname]),
    );
    vi.stubEnv("BB_FAKE_CODEX_ACCOUNT_ENV_FILE", envFile);

    const emitted: Array<{ signal: string; payload: unknown }> = [];
    const accountHost = createCodexAccountHost();
    const hostContext = context(root, emitted);

    await expect(
      accountHost.handlers["account/read"]({}, hostContext),
    ).resolves.toEqual({ account: null, requiresOpenaiAuth: true });
    await expect(
      accountHost.handlers["account/login/start"](
        { type: "chatgpt" },
        hostContext,
      ),
    ).resolves.toMatchObject({
      type: "chatgpt",
      loginId: "fake-login-1",
    });
    await expect(
      accountHost.handlers["account/login/cancel"](
        { loginId: "fake-login-1" },
        hostContext,
      ),
    ).resolves.toEqual({ status: "canceled" });
    await accountHost.dispose();

    const launch = JSON.parse(
      (await fs.readFile(envFile, "utf8")).split("\n")[0] ?? "",
    ) as {
      argv: string[];
      codexHome: string;
      sqliteHome: string;
      sessionStateHome: string;
    };
    expect(launch.codexHome).toBe(path.resolve(sharedHome));
    expect(launch.sqliteHome).toContain(
      path.join(root, "account-runtime", "sqlite"),
    );
    expect(launch.sessionStateHome).toContain(
      path.join(root, "account-runtime", "session-state"),
    );
    expect(
      launch.argv.some((argument) => argument.startsWith('sqlite_home="')),
    ).toBe(true);
    expect(emitted).toEqual([]);
  });

  it("suppresses startup workspaceRoutingReady account/updated signals during one-shot account/read", async () => {
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), "thinkdeepwide-codex-account-startup-"),
    );
    temporaryDirectories.push(root);
    vi.stubEnv("BB_CODEX_BRIDGE_APP_SERVER_COMMAND", process.execPath);
    vi.stubEnv(
      "BB_CODEX_BRIDGE_APP_SERVER_ARGS",
      JSON.stringify([fakeServer.pathname]),
    );
    vi.stubEnv("BB_FAKE_CODEX_EMIT_STARTUP_ACCOUNT_UPDATED", "1");

    const emitted: Array<{ signal: string; payload: unknown }> = [];
    const accountHost = createCodexAccountHost();
    const hostContext = context(root, emitted);
    try {
      await expect(
        accountHost.handlers["account/read"]({}, hostContext),
      ).resolves.toEqual({
        account: {
          type: "chatgpt",
          email: "person@example.com",
          planType: "plus",
        },
        requiresOpenaiAuth: true,
      });
      expect(emitted).toEqual([]);
    } finally {
      await accountHost.dispose();
    }
  });

  it("forwards account/updated signals with reason null while a login is active", async () => {
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), "thinkdeepwide-codex-account-login-"),
    );
    temporaryDirectories.push(root);
    vi.stubEnv("BB_CODEX_BRIDGE_APP_SERVER_COMMAND", process.execPath);
    vi.stubEnv(
      "BB_CODEX_BRIDGE_APP_SERVER_ARGS",
      JSON.stringify([fakeServer.pathname]),
    );
    vi.stubEnv("BB_FAKE_CODEX_EMIT_LOGIN_ACCOUNT_UPDATED", "1");

    const emitted: Array<{ signal: string; payload: unknown }> = [];
    const accountHost = createCodexAccountHost();
    const hostContext = context(root, emitted);
    try {
      await accountHost.handlers["account/login/start"](
        { type: "chatgpt" },
        hostContext,
      );
      await vi.waitFor(
        () => {
          expect(emitted).toContainEqual({
            signal: "account/updated",
            payload: { authMode: "chatgpt", planType: "plus", reason: null },
          });
        },
        { timeout: 2_000 },
      );
    } finally {
      await accountHost.dispose();
    }
  });
});
