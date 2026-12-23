import { basename } from "node:path";

export const MODIFIED_GROK_CLI_BASENAME = "xai-grok-pager";
export const MODIFIED_GROK_CLI_PATH_ENV = "BB_GROK_CLI_PATH";

export function resolveModifiedGrokLaunchCommand(
  command: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const override = env[MODIFIED_GROK_CLI_PATH_ENV]?.trim();
  if (override === undefined || override === "") {
    return command;
  }
  return basename(command) === MODIFIED_GROK_CLI_BASENAME ? override : command;
}
