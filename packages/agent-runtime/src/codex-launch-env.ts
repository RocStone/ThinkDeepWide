import type { CreateBridgeAdapterOptions } from "./provider-adapter.js";

const CODEX_APP_SERVER_COMMAND_ENV = "BB_CODEX_BRIDGE_APP_SERVER_COMMAND";
const CODEX_APP_SERVER_ARGS_ENV = "BB_CODEX_BRIDGE_APP_SERVER_ARGS";

export function codexLaunchEnv(
  options: Pick<
    CreateBridgeAdapterOptions,
    "codexAppServerPath" | "codexCliPath" | "codexSqliteHome"
  >,
): Record<string, string> {
  if (
    options.codexAppServerPath === undefined &&
    options.codexCliPath === undefined &&
    options.codexSqliteHome === undefined
  ) {
    return {};
  }
  const sqliteArgs =
    options.codexSqliteHome === undefined
      ? []
      : ["-c", `sqlite_home=${JSON.stringify(options.codexSqliteHome)}`];
  if (options.codexAppServerPath !== undefined) {
    return {
      [CODEX_APP_SERVER_COMMAND_ENV]: options.codexAppServerPath,
      [CODEX_APP_SERVER_ARGS_ENV]: JSON.stringify(sqliteArgs),
      CODEX_CHAT_TREE_INHERIT_FORK_SESSION_ID: "1",
    };
  }
  return {
    [CODEX_APP_SERVER_COMMAND_ENV]: options.codexCliPath ?? "codex",
    [CODEX_APP_SERVER_ARGS_ENV]: JSON.stringify([...sqliteArgs, "app-server"]),
  };
}
