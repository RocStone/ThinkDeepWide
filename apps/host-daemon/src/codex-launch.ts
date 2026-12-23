/**
 * Resolves the App Server process form from explicit configuration. The
 * standalone binary is invoked directly; otherwise the complete Codex CLI
 * receives its `app-server` subcommand. Do not infer either form from a file
 * name because both binaries are user-configured paths.
 */
export function resolveCodexAppServerLaunch(args: {
  codexAppServerPath?: string;
  codexCliPath?: string;
  codexSqliteHome?: string;
}): { args: string[]; command: string } {
  const sqliteConfigArgs =
    args.codexSqliteHome === undefined
      ? []
      : ["-c", `sqlite_home=${JSON.stringify(args.codexSqliteHome)}`];
  if (args.codexAppServerPath !== undefined) {
    return { args: sqliteConfigArgs, command: args.codexAppServerPath };
  }
  return {
    args: [...sqliteConfigArgs, "app-server"],
    command: args.codexCliPath ?? "codex",
  };
}
