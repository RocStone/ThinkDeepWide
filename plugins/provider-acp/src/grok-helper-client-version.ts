import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  MODIFIED_GROK_CLI_BASENAME,
  resolveModifiedGrokLaunchCommand,
} from "./modified-grok-command.js";

const run = promisify(execFile);
const versions = new Map<string, Promise<string>>();

export function grokHelperClientVersion(
  env: NodeJS.ProcessEnv,
): Promise<string> {
  const command = resolveModifiedGrokLaunchCommand(
    MODIFIED_GROK_CLI_BASENAME,
    env,
  );
  let version = versions.get(command);
  if (version === undefined) {
    version = run(command, ["--version"], {
      env,
      timeout: 2_000,
      maxBuffer: 4_096,
      encoding: "utf8",
      windowsHide: true,
    })
      .then(({ stdout }) => {
        const match = stdout.match(/\b\d+\.\d+\.\d+(?:-[\w.-]+)?\b/u);
        if (match === null) throw new Error("Grok engine version unavailable.");
        return match[0];
      })
      .catch(() => {
        versions.delete(command);
        throw new Error("Grok engine version unavailable.");
      });
    versions.set(command, version);
  }
  return version;
}
