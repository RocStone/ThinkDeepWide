import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import {
  createCodexAppServerConnection,
  type CodexAppServerConnection,
  type CodexAppServerRequestResponder,
} from "./bridge/app-server-connection.js";
import {
  CODEX_ACCOUNT_LOGIN_TTL_MS,
  codexAccountHostContract,
  codexAccountHostSignals,
  codexAccountLoginCompletedSchema,
  codexAccountUpdatedSchema,
  type CodexAccountReadOutput,
  type CodexAccountLoginStartOutput,
} from "./account-contract.js";
import { resolveCodexHome } from "./codex-home.js";

const CODEX_APP_SERVER_COMMAND_ENV = "BB_CODEX_BRIDGE_APP_SERVER_COMMAND";
const CODEX_APP_SERVER_ARGS_ENV = "BB_CODEX_BRIDGE_APP_SERVER_ARGS";
const CODEX_APP_SERVER_PATH_ENV = "BB_CODEX_APP_SERVER_PATH";
const CODEX_CLI_PATH_ENV = "BB_CODEX_CLI_PATH";
const CHILD_REQUEST_TIMEOUT_MS = 60_000;
const ACCOUNT_STATE_DIRECTORY = "account-runtime";

const initializeResultSchema = z.unknown();
const accountReadResultSchema = z.unknown();
const loginStartResultSchema = z.unknown();
const loginCancelResultSchema = z.unknown();
const logoutResultSchema = z.unknown();

const CODEX_INITIALIZE_PARAMS = {
  clientInfo: { name: "bb", version: "1.0.0", title: null },
  capabilities: { experimentalApi: true },
};

export interface CodexAccountLaunch {
  command: string;
  args: string[];
}

function parseArgs(raw: string | undefined): string[] {
  if (raw === undefined || raw.trim() === "") return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      !Array.isArray(parsed) ||
      !parsed.every((value) => typeof value === "string")
    ) {
      return [];
    }
    return parsed;
  } catch {
    return [];
  }
}

function withoutSqliteHomeArgs(args: readonly string[]): string[] {
  const result: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const value = args[index];
    const next = args[index + 1];
    if (value === "-c" && next?.startsWith("sqlite_home=")) {
      index += 1;
      continue;
    }
    result.push(value);
  }
  return result;
}

function sqliteHomeArgs(sqliteHome: string): string[] {
  return ["-c", `sqlite_home=${JSON.stringify(sqliteHome)}`];
}

/**
 * Resolve the account process form from the same explicit paths used by the
 * provider bridge.  A standalone managed engine is invoked directly; the
 * full Codex CLI receives its app-server subcommand.
 */
export function resolveCodexAccountLaunch(
  env: Readonly<Record<string, string | undefined>>,
  sqliteHome: string,
): CodexAccountLaunch {
  const bridgeCommand = env[CODEX_APP_SERVER_COMMAND_ENV]?.trim();
  if (bridgeCommand) {
    return {
      command: bridgeCommand,
      args: [
        ...withoutSqliteHomeArgs(parseArgs(env[CODEX_APP_SERVER_ARGS_ENV])),
        ...sqliteHomeArgs(sqliteHome),
      ],
    };
  }

  const standalone = env[CODEX_APP_SERVER_PATH_ENV]?.trim();
  if (standalone) {
    return { command: standalone, args: sqliteHomeArgs(sqliteHome) };
  }

  return {
    command: env[CODEX_CLI_PATH_ENV]?.trim() || "codex",
    args: [...sqliteHomeArgs(sqliteHome), "app-server"],
  };
}

function launchEnvironment(
  contextDataDir: string,
  env: NodeJS.ProcessEnv,
): { env: NodeJS.ProcessEnv; sqliteHome: string; sessionStateHome: string } {
  const runtimeRoot = path.join(contextDataDir, ACCOUNT_STATE_DIRECTORY);
  const sqliteHome = path.join(runtimeRoot, "sqlite");
  const sessionStateHome = path.join(runtimeRoot, "session-state");
  const sharedCodexHome = resolveCodexHome(os.homedir(), env);
  return {
    sqliteHome,
    sessionStateHome,
    env: {
      ...env,
      // Authentication and config deliberately remain in the user's shared
      // CODEX_HOME. Session rollouts and SQLite are Host-plugin private.
      CODEX_HOME: sharedCodexHome,
      CODEX_SQLITE_HOME: sqliteHome,
      CODEX_SESSION_STATE_HOME: sessionStateHome,
    },
  };
}

function abortError(): Error {
  return Object.assign(new Error("Codex account request was cancelled"), {
    name: "AbortError",
  });
}

async function requestWithSignal<TResult>(args: {
  connection: CodexAppServerConnection;
  method: string;
  params?: unknown;
  resultSchema: z.ZodType<TResult>;
  signal: AbortSignal;
}): Promise<TResult> {
  if (args.signal.aborted) throw abortError();
  let abortHandler: (() => void) | null = null;
  const request = args.connection.request({
    method: args.method,
    ...(args.params === undefined ? {} : { params: args.params }),
    resultSchema: args.resultSchema,
    timeoutMs: CHILD_REQUEST_TIMEOUT_MS,
  });
  const aborted = new Promise<never>((_, reject) => {
    abortHandler = () => reject(abortError());
    args.signal.addEventListener("abort", abortHandler, { once: true });
  });
  try {
    return await Promise.race([request, aborted]);
  } finally {
    if (abortHandler !== null) {
      args.signal.removeEventListener("abort", abortHandler);
    }
  }
}

interface ActiveLogin {
  connection: CodexAppServerConnection;
  loginId: string;
  authUrl: string;
  expiresAt: number;
  lease: { dispose(): Promise<void> };
}

interface AccountHostContext {
  signal: AbortSignal;
  lifecycle: { signal: AbortSignal };
  experimental_paths: { dataDir: string };
  experimental_retainWorker(): { dispose(): Promise<void> };
  experimental_emitSignal<
    SignalName extends keyof typeof codexAccountHostSignals & string,
  >(
    signal: SignalName,
    payload: unknown,
  ): Promise<void>;
}

/**
 * Owns the short-lived native account process in the plugin Host worker.
 * Keeping this state here means a login started on one Host cannot be
 * completed or cancelled through another Host's worker.
 */
export function createCodexAccountHost(): {
  contract: typeof codexAccountHostContract;
  signals: typeof codexAccountHostSignals;
  handlers: {
    "account/read": (
      input: { refreshToken?: boolean },
      context: AccountHostContext,
    ) => Promise<CodexAccountReadOutput>;
    "account/login/start": (
      input: { type: "chatgpt" },
      context: AccountHostContext,
    ) => Promise<CodexAccountLoginStartOutput>;
    "account/login/cancel": (
      input: { loginId: string },
      context: AccountHostContext,
    ) => Promise<{ status: "canceled" | "notFound" }>;
    "account/logout": (
      input: null,
      context: AccountHostContext,
    ) => Promise<Record<never, never>>;
  };
  dispose(): Promise<void>;
} {
  let connection: CodexAppServerConnection | null = null;
  let initialization: Promise<CodexAppServerConnection> | null = null;
  let activeLogin: ActiveLogin | null = null;
  let loginStarting = false;
  let accountReaders = 0;
  let loginExpiryTimer: ReturnType<typeof setTimeout> | null = null;
  let lifecycleAbortCleanup: (() => void) | null = null;

  async function emitSignal(
    context: AccountHostContext,
    signal: "account/login/completed" | "account/updated",
    payload: unknown,
  ): Promise<void> {
    try {
      await context.experimental_emitSignal(signal, payload);
    } catch {
      // The Settings page may have gone away while the native process was
      // completing. Account state is still persisted by Codex itself.
    }
  }

  async function releaseActiveLogin(): Promise<void> {
    if (loginExpiryTimer !== null) clearTimeout(loginExpiryTimer);
    loginExpiryTimer = null;
    const current = activeLogin;
    activeLogin = null;
    if (current !== null) await current.lease.dispose();
  }

  async function closeConnection(): Promise<void> {
    const current = connection;
    connection = null;
    initialization = null;
    lifecycleAbortCleanup?.();
    lifecycleAbortCleanup = null;
    if (current !== null) await current.kill();
  }

  function handleNotification(
    context: AccountHostContext,
    method: string,
    params: unknown,
  ): void {
    if (method === "account/login/completed") {
      const parsed = codexAccountLoginCompletedSchema.safeParse(params);
      if (!parsed.success) return;
      void emitSignal(context, "account/login/completed", parsed.data);
      const pending = activeLogin;
      if (
        pending !== null &&
        (parsed.data.loginId === undefined ||
          parsed.data.loginId === null ||
          parsed.data.loginId === pending.loginId)
      ) {
        void (async () => {
          await releaseActiveLogin();
          await closeConnection();
        })();
      }
      return;
    }
    if (method === "account/updated") {
      const parsed = codexAccountUpdatedSchema.safeParse(params);
      if (
        parsed.success &&
        (activeLogin !== null || loginStarting) &&
        parsed.data.reason !== "workspaceRoutingReady"
      ) {
        void emitSignal(context, "account/updated", parsed.data);
      }
    }
  }

  async function getConnection(
    context: AccountHostContext,
  ): Promise<CodexAppServerConnection> {
    if (connection !== null && !connection.exited) return connection;
    if (initialization !== null) return initialization;

    initialization = (async () => {
      const paths = launchEnvironment(
        context.experimental_paths.dataDir,
        process.env,
      );
      await fs.mkdir(paths.sqliteHome, { recursive: true });
      await fs.mkdir(paths.sessionStateHome, { recursive: true });
      const launch = resolveCodexAccountLaunch(process.env, paths.sqliteHome);
      const child = createCodexAppServerConnection({
        command: launch.command,
        args: launch.args,
        cwd: context.experimental_paths.dataDir,
        env: paths.env,
        recordThreadId: null,
        onNotification: (method, params) =>
          handleNotification(context, method, params),
        onRequest: (
          _method: string,
          _params: unknown,
          responder: CodexAppServerRequestResponder,
        ) =>
          responder.error(
            -32601,
            "Codex account host does not handle requests",
          ),
        onExit: () => {
          if (connection === child) {
            connection = null;
            initialization = null;
          }
          if (activeLogin?.connection === child) {
            const pending = activeLogin;
            activeLogin = null;
            if (loginExpiryTimer !== null) clearTimeout(loginExpiryTimer);
            loginExpiryTimer = null;
            void emitSignal(context, "account/login/completed", {
              loginId: pending.loginId,
              success: false,
              error: "Codex app-server exited while login was pending.",
            });
            void pending.lease.dispose();
          }
        },
      });
      connection = child;
      const lifecycleAbort = () => {
        void closeConnection();
      };
      context.lifecycle.signal.addEventListener("abort", lifecycleAbort, {
        once: true,
      });
      lifecycleAbortCleanup = () =>
        context.lifecycle.signal.removeEventListener("abort", lifecycleAbort);
      await child.request({
        method: "initialize",
        params: CODEX_INITIALIZE_PARAMS,
        resultSchema: initializeResultSchema,
        timeoutMs: CHILD_REQUEST_TIMEOUT_MS,
      });
      return child;
    })();
    try {
      const initialized = await initialization;
      initialization = null;
      return initialized;
    } catch (error) {
      initialization = null;
      await closeConnection();
      throw error;
    }
  }

  async function accountRead(
    input: { refreshToken?: boolean },
    context: AccountHostContext,
  ): Promise<CodexAccountReadOutput> {
    accountReaders += 1;
    try {
      const child = await getConnection(context);
      const result = await requestWithSignal({
        connection: child,
        method: "account/read",
        params: input,
        resultSchema: accountReadResultSchema,
        signal: context.signal,
      });
      const parsed =
        codexAccountHostContract["account/read"].output.safeParse(result);
      if (!parsed.success) throw new Error(parsed.error.message);
      const pending = activeLogin;
      return {
        ...parsed.data,
        ...(pending === null
          ? {}
          : {
              pendingLogin: {
                loginId: pending.loginId,
                authUrl: pending.authUrl,
                expiresAt: pending.expiresAt,
              },
            }),
      };
    } finally {
      accountReaders -= 1;
      if (accountReaders === 0 && activeLogin === null && !loginStarting)
        await closeConnection();
    }
  }

  async function loginStart(
    _input: { type: "chatgpt" },
    context: AccountHostContext,
  ): Promise<CodexAccountLoginStartOutput> {
    if (activeLogin !== null || loginStarting) {
      throw new Error("A Codex login is already in progress on this Host.");
    }
    loginStarting = true;
    const lease = context.experimental_retainWorker();
    try {
      const child = await getConnection(context);
      const result = await requestWithSignal({
        connection: child,
        method: "account/login/start",
        params: { type: "chatgpt" },
        resultSchema: loginStartResultSchema,
        signal: context.signal,
      });
      const parsed =
        codexAccountHostContract["account/login/start"].output.safeParse(
          result,
        );
      if (!parsed.success) throw new Error(parsed.error.message);
      const pending: ActiveLogin = {
        connection: child,
        loginId: parsed.data.loginId,
        authUrl: parsed.data.authUrl,
        expiresAt: Date.now() + CODEX_ACCOUNT_LOGIN_TTL_MS,
        lease,
      };
      activeLogin = pending;
      loginExpiryTimer = setTimeout(() => {
        if (activeLogin !== pending) return;
        void (async () => {
          await emitSignal(context, "account/login/completed", {
            loginId: pending.loginId,
            success: false,
            error: "Codex login expired. Start again to retry.",
          });
          await releaseActiveLogin();
          await closeConnection();
        })();
      }, CODEX_ACCOUNT_LOGIN_TTL_MS);
      loginExpiryTimer.unref();
      return parsed.data;
    } catch (error) {
      await lease.dispose();
      await closeConnection();
      throw error;
    } finally {
      loginStarting = false;
    }
  }

  async function loginCancel(
    input: { loginId: string },
    context: AccountHostContext,
  ): Promise<{ status: "canceled" | "notFound" }> {
    const pending = activeLogin;
    if (pending !== null && pending.loginId !== input.loginId) {
      return { status: "notFound" };
    }
    const child = pending?.connection ?? (await getConnection(context));
    try {
      const result = await requestWithSignal({
        connection: child,
        method: "account/login/cancel",
        params: input,
        resultSchema: loginCancelResultSchema,
        signal: context.signal,
      });
      const parsed =
        codexAccountHostContract["account/login/cancel"].output.safeParse(
          result,
        );
      if (!parsed.success) throw new Error(parsed.error.message);
      return parsed.data;
    } finally {
      if (activeLogin !== null && activeLogin.loginId === input.loginId) {
        await releaseActiveLogin();
      }
      await closeConnection();
    }
  }

  async function accountLogout(
    _input: null,
    context: AccountHostContext,
  ): Promise<Record<never, never>> {
    const child = await getConnection(context);
    try {
      const result = await requestWithSignal({
        connection: child,
        method: "account/logout",
        params: null,
        resultSchema: logoutResultSchema,
        signal: context.signal,
      });
      const parsed =
        codexAccountHostContract["account/logout"].output.safeParse(result);
      if (!parsed.success) throw new Error(parsed.error.message);
      return parsed.data;
    } finally {
      await releaseActiveLogin();
      await closeConnection();
    }
  }

  return {
    contract: codexAccountHostContract,
    signals: codexAccountHostSignals,
    handlers: {
      "account/read": accountRead,
      "account/login/start": loginStart,
      "account/login/cancel": loginCancel,
      "account/logout": accountLogout,
    },
    async dispose() {
      await releaseActiveLogin();
      await closeConnection();
    },
  };
}
