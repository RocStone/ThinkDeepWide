import { accessSync, constants } from "node:fs";
import { join } from "node:path";

function isExecutable(filePath: string, platform: NodeJS.Platform): boolean {
  try {
    accessSync(filePath, platform === "win32" ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function configurePackagedEngines(args: {
  isPackaged: boolean;
  resourcesPath: string;
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
}): void {
  if (!args.isPackaged) return;
  const suffix = args.platform === "win32" ? ".exe" : "";
  const engineDir = join(args.resourcesPath, "engines");
  const codex = join(engineDir, `codex-app-server${suffix}`);
  const grok = join(engineDir, `xai-grok-pager${suffix}`);
  const codexCodeModeHost = join(engineDir, `codex-code-mode-host${suffix}`);
  const allPresent =
    isExecutable(codex, args.platform) &&
    isExecutable(grok, args.platform) &&
    isExecutable(codexCodeModeHost, args.platform);
  if (!allPresent) {
    // Allow unsigned/local open-source builds to discover engines from
    // BB_CODEX_APP_SERVER_PATH, BB_GROK_CLI_PATH, ~/.thinkdeepwide/engines, or PATH.
    return;
  }
  args.env.BB_DESKTOP_PACKAGED_ENGINES_DIR = engineDir;
  args.env.BB_CODEX_APP_SERVER_PATH = codex;
  args.env.BB_GROK_CLI_PATH = grok;
}
