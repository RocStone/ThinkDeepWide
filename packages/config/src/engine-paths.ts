import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

export const THINKDEEPWIDE_ENGINE_CODEX_DIR = "thinkdeepwide-engine-codex";
export const THINKDEEPWIDE_ENGINE_GROK_DIR = "thinkdeepwide-engine-grok";
export const HOST_ENGINE_DIR_NAME = "engines";
export const CODEX_APP_SERVER_BIN = "codex-app-server";
export const GROK_PAGER_BIN = "xai-grok-pager";

export interface DiscoverModifiedEnginePathsArgs {
  dataDir?: string;
  env: NodeJS.ProcessEnv;
  repoRoot?: string;
  platform?: NodeJS.Platform;
}

export interface ModifiedEnginePaths {
  BB_CODEX_APP_SERVER_PATH?: string;
  BB_GROK_CLI_PATH?: string;
}

function existingFile(path: string | undefined): string | undefined {
  if (path === undefined) {
    return undefined;
  }
  const trimmed = path.trim();
  if (trimmed === "" || !existsSync(trimmed)) {
    return undefined;
  }
  return trimmed;
}

function firstExistingFile(paths: readonly string[]): string | undefined {
  for (const path of paths) {
    const found = existingFile(path);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

export function resolveRepoRootFromCwd(cwd: string): string | undefined {
  let dir = cwd;
  for (let depth = 0; depth < 10; depth += 1) {
    if (existsSync(join(dir, "docs", "ENGINE_BUILD_MANIFEST.yaml"))) {
      return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      return undefined;
    }
    dir = parent;
  }
  return undefined;
}

export function discoverModifiedEnginePaths(
  args: DiscoverModifiedEnginePathsArgs,
): ModifiedEnginePaths {
  const suffix = (args.platform ?? process.platform) === "win32" ? ".exe" : "";
  const codexBinary = `${CODEX_APP_SERVER_BIN}${suffix}`;
  const grokBinary = `${GROK_PAGER_BIN}${suffix}`;
  const repoRoot = args.repoRoot?.trim() || undefined;
  const dataDir = args.dataDir?.trim() || args.env.BB_DATA_DIR?.trim();
  const hostEngines =
    dataDir === undefined || dataDir === ""
      ? []
      : [join(dataDir, HOST_ENGINE_DIR_NAME)];
  const siblingCodex =
    repoRoot === undefined
      ? []
      : [
          join(
            repoRoot,
            "..",
            THINKDEEPWIDE_ENGINE_CODEX_DIR,
            "codex-rs",
            "target",
            "release",
            codexBinary,
          ),
          join(
            repoRoot,
            "..",
            THINKDEEPWIDE_ENGINE_CODEX_DIR,
            "codex-rs",
            "target",
            "debug",
            codexBinary,
          ),
        ];
  const siblingGrok =
    repoRoot === undefined
      ? []
      : [
          join(
            repoRoot,
            "..",
            THINKDEEPWIDE_ENGINE_GROK_DIR,
            "target",
            "release",
            grokBinary,
          ),
          join(
            repoRoot,
            "..",
            THINKDEEPWIDE_ENGINE_GROK_DIR,
            "target",
            "debug",
            grokBinary,
          ),
        ];
  const discovered: ModifiedEnginePaths = {};
  const codexAppServerPath = firstExistingFile([
    args.env.BB_CODEX_APP_SERVER_PATH ?? "",
    ...hostEngines.map((dir) => join(dir, codexBinary)),
    ...siblingCodex,
  ]);
  const grokCliPath = firstExistingFile([
    args.env.BB_GROK_CLI_PATH ?? "",
    ...hostEngines.map((dir) => join(dir, grokBinary)),
    ...siblingGrok,
  ]);
  if (codexAppServerPath !== undefined) {
    discovered.BB_CODEX_APP_SERVER_PATH = codexAppServerPath;
  }
  if (grokCliPath !== undefined) {
    discovered.BB_GROK_CLI_PATH = grokCliPath;
  }
  return discovered;
}
