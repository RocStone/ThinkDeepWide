import { realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import { nativeExportContract } from "./native-export-contract.js";
import { importCodexConversation } from "./native-codex-export.js";
import { importGrokConversation } from "./native-grok-export.js";

export default experimental_defineHostEntry({
  contract: nativeExportContract,
  handlers: {
    async exportConversation(input, context) {
      if (!isAbsolute(input.directoryPath))
        throw new Error("Select an absolute workspace directory.");
      const cwd = await realpath(input.directoryPath);
      if (!(await stat(cwd)).isDirectory())
        throw new Error("Select an existing workspace directory.");
      const textBytes = input.turns.reduce(
        (total, turn) =>
          total +
          Buffer.byteLength(turn.prompt) +
          Buffer.byteLength(turn.response),
        0,
      );
      if (textBytes > 8 * 1024 * 1024)
        throw new Error(
          "Native conversation export is limited to 8 MiB of text.",
        );
      context.signal.throwIfAborted();
      const env = { ...process.env };
      delete env.CODEX_CHAT_TREE_INHERIT_FORK_SESSION_ID;
      delete env.GROK_CHAT_TREE_INHERIT_FORK_SESSION_ID;
      const common = {
        cwd,
        title: input.title,
        turns: input.turns,
        env,
        signal: context.signal,
      };
      let sessionId: string;
      if (input.providerId === "codex") {
        const nativeHome = env.CODEX_HOME || join(homedir(), ".codex");
        env.CODEX_HOME = nativeHome;
        env.CODEX_SESSION_STATE_HOME = nativeHome;
        env.CODEX_SQLITE_HOME = nativeHome;
        const standalone = env.BB_CODEX_APP_SERVER_PATH?.trim();
        const result = await importCodexConversation({
          ...common,
          command: standalone || env.BB_CODEX_CLI_PATH || "codex",
          args: [
            "-c",
            `sqlite_home=${JSON.stringify(nativeHome)}`,
            ...(standalone ? [] : ["app-server"]),
          ],
        });
        sessionId = result.sessionId;
      } else {
        const command = env.BB_GROK_CLI_PATH?.trim();
        if (!command)
          throw new Error("The local machine has no configured Grok engine.");
        const nativeHome = env.GROK_HOME || join(homedir(), ".grok");
        env.GROK_HOME = nativeHome;
        env.GROK_SESSION_STATE_HOME = nativeHome;
        const result = await importGrokConversation({ ...common, command });
        sessionId = result.sessionId;
      }
      return { directoryPath: cwd, sessionId, providerId: input.providerId };
    },
  },
});
