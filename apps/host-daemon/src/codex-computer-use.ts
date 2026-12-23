import { execFile } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const OPENAI_TEAM_IDENTIFIER = "2DC432GLL2";
const execFileAsync = promisify(execFile);

export interface CodexComputerUseHostPaths {
  clientPath: string;
  launcherPath: string;
  /** Official Codex home containing the signed Computer Use service. */
  codexHome: string;
  /** Bundled module root containing the trusted `@oai/sky` SDK. */
  nodeModulesPath: string;
  /** OpenAI-signed Node runtime used by the trusted REPL bridge. */
  nodePath: string;
  /** OpenAI-signed REPL MCP executable used only by Host-owned fixed code. */
  nodeReplPath: string;
  /** OpenAI-signed native Computer Use service bundle. */
  servicePath: string;
}

interface ResolveCodexComputerUseHostPathsOptions {
  codexCliPath?: string;
  codexHome?: string;
  exists?: (candidatePath: string) => boolean;
  isOpenAiSignedExecutable?: (
    candidatePath: string,
  ) => boolean | Promise<boolean>;
  platform?: NodeJS.Platform;
  realpath?: (candidatePath: string) => string;
}

export async function isOpenAiSignedExecutable(
  candidatePath: string,
): Promise<boolean> {
  try {
    await execFileAsync(
      "/usr/bin/codesign",
      ["--verify", "--strict", candidatePath],
      {
        encoding: "utf8",
      },
    );
    const details = await execFileAsync(
      "/usr/bin/codesign",
      ["-dv", "--verbose=4", candidatePath],
      { encoding: "utf8" },
    );
    return details.stderr.includes(`TeamIdentifier=${OPENAI_TEAM_IDENTIFIER}`);
  } catch {
    return false;
  }
}

export async function resolveCodexComputerUseHostPaths(
  options: ResolveCodexComputerUseHostPathsOptions = {},
): Promise<CodexComputerUseHostPaths | undefined> {
  if ((options.platform ?? process.platform) !== "darwin") {
    return undefined;
  }

  const exists = options.exists ?? existsSync;
  const realpath = options.realpath ?? realpathSync;
  const verifySignature =
    options.isOpenAiSignedExecutable ?? isOpenAiSignedExecutable;
  const explicitLauncher = options.codexCliPath?.trim();
  const launcherCandidates = [
    ...(explicitLauncher && path.isAbsolute(explicitLauncher)
      ? [explicitLauncher]
      : []),
    "/Applications/ChatGPT.app/Contents/Resources/codex",
    "/Applications/Codex.app/Contents/Resources/codex",
  ];
  const unresolvedCodexHome =
    options.codexHome ?? path.join(homedir(), ".codex");
  if (!exists(unresolvedCodexHome)) {
    return undefined;
  }
  const codexHome = realpath(unresolvedCodexHome);
  const servicePath = path.join(
    codexHome,
    "computer-use",
    "Codex Computer Use.app",
  );
  const serviceExecutable = path.join(
    servicePath,
    "Contents",
    "MacOS",
    "SkyComputerUseService",
  );
  const clientPath = path.join(
    servicePath,
    "Contents",
    "SharedSupport",
    "SkyComputerUseClient.app",
    "Contents",
    "MacOS",
    "SkyComputerUseClient",
  );
  let launcherPath: string | undefined;
  for (const candidatePath of launcherCandidates) {
    if (exists(candidatePath) && (await verifySignature(candidatePath))) {
      launcherPath = candidatePath;
      break;
    }
  }
  if (launcherPath === undefined) {
    return undefined;
  }
  const resourcesPath = path.dirname(launcherPath);
  const nodeReplPath = path.join(resourcesPath, "cua_node", "bin", "node_repl");
  const nodePath = path.join(resourcesPath, "cua_node", "bin", "node");
  const nodeModulesPath = path.join(
    resourcesPath,
    "cua_node",
    "lib",
    "node_modules",
  );
  if (
    !exists(serviceExecutable) ||
    !exists(clientPath) ||
    !exists(nodeReplPath) ||
    !exists(nodePath) ||
    !exists(nodeModulesPath) ||
    !(await verifySignature(serviceExecutable)) ||
    !(await verifySignature(clientPath)) ||
    !(await verifySignature(nodeReplPath)) ||
    !(await verifySignature(nodePath))
  ) {
    return undefined;
  }
  return {
    clientPath: realpath(clientPath),
    codexHome,
    launcherPath: realpath(launcherPath),
    nodeModulesPath: realpath(nodeModulesPath),
    nodePath: realpath(nodePath),
    nodeReplPath: realpath(nodeReplPath),
    servicePath: realpath(servicePath),
  };
}
