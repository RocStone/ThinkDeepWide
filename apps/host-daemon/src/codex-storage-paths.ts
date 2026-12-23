import { resolve } from "node:path";

const CODEX_RUNTIME_SUBDIR = ["runtime", "codex"] as const;

export interface ResolveBbeCodexStoragePathsArgs {
  dataDir: string;
  codexSessionStateHome?: string;
  codexSqliteHome?: string;
}

export interface BbeCodexStoragePaths {
  sessionStateHome: string;
  sqliteHome: string;
}

/**
 * Resolve provider-owned BBE state independently from the official Codex home.
 * Explicit host-local paths win; local installations otherwise stay inside the
 * current BBE data directory.
 */
export function resolveBbeCodexStoragePaths(
  args: ResolveBbeCodexStoragePathsArgs,
): BbeCodexStoragePaths {
  const defaultRoot = resolve(args.dataDir, ...CODEX_RUNTIME_SUBDIR);
  return {
    sessionStateHome: resolve(
      args.codexSessionStateHome ?? resolve(defaultRoot, "session-state"),
    ),
    sqliteHome: resolve(args.codexSqliteHome ?? resolve(defaultRoot, "sqlite")),
  };
}
