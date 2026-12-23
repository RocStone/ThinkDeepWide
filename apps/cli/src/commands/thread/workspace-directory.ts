import { Command } from "commander";
import { action } from "../../action.js";
import { createCliBbSdk } from "../../client.js";
import { outputJson, requireThreadIdOrSelf } from "../helpers.js";

interface ThreadWorkspaceDirectoryCommandOptions {
  json?: boolean;
  path?: string;
  self?: boolean;
}

export function registerWorkspaceDirectoryCommand(
  parent: Command,
  getUrl: () => string,
): void {
  parent
    .command("workspace-directory")
    .description("List one directory level in a thread workspace")
    .usage("[id] [options]")
    .argument("[id]", "Thread ID. Omit inside a BB thread with --self.")
    .option("--path <path>", "Workspace-relative directory path")
    .option("--self", "Target the current thread (from BB_THREAD_ID)")
    .option("--json", "Print machine-readable JSON output")
    .action(
      action(
        async (
          id: string | undefined,
          opts: ThreadWorkspaceDirectoryCommandOptions,
        ) => {
          const threadId = requireThreadIdOrSelf(id, opts);
          const result = await createCliBbSdk(
            getUrl(),
          ).threads.workspaceDirectory({
            threadId,
            ...(opts.path === undefined ? {} : { path: opts.path }),
          });
          if (outputJson(opts, result)) return;
          console.log(`Directory: ${result.directory || "<workspace root>"}`);
          console.log(`Parent: ${result.parent ?? "<workspace root>"}`);
          if (result.entries.length === 0) {
            console.log("No entries");
            return;
          }
          for (const entry of result.entries) {
            console.log(`${entry.kind}\t${entry.path}`);
          }
        },
      ),
    );
}
