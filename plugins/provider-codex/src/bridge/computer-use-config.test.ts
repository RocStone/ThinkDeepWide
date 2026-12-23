import { describe, expect, it } from "vitest";
import {
  computerUseConfigArgs,
  computerUseObservationSchema,
} from "./computer-use-config.js";

describe("Computer Use observation launch", () => {
  it("uses the signed launcher sandbox and exposes only observation tools", () => {
    const args = computerUseConfigArgs(
      { clientPath: "/signed path/client", launcherPath: "/signed path/codex" },
      "/workspace path",
    );
    const config = Object.fromEntries(
      args
        .filter(
          (value, index) =>
            index % 2 === 1 && value.startsWith("mcp_servers.bb_computer_use."),
        )
        .map((override) => {
          const separator = override.indexOf("=");
          return [
            override.slice(0, separator),
            JSON.parse(override.slice(separator + 1)),
          ];
        }),
    );
    expect(config["mcp_servers.bb_computer_use.command"]).toBe(
      "/signed path/codex",
    );
    expect(config["mcp_servers.bb_computer_use.enabled_tools"]).toEqual([
      "list_apps",
      "get_app_state",
    ]);
    const launcher = config["mcp_servers.bb_computer_use.args"];
    expect(launcher.slice(0, 2)).toEqual(["sandbox", "--sandbox-state-json"]);
    expect(JSON.parse(launcher[2])).toEqual({
      permissionProfile: {
        type: "disabled",
        fileSystem: { type: "unrestricted" },
      },
      sandboxCwd: "file:///workspace%20path",
    });
    expect(launcher.slice(3)).toEqual(["--", "/signed path/client", "mcp"]);
  });

  it("rejects relative runtime paths", () => {
    expect(
      computerUseObservationSchema.safeParse({
        clientPath: "relative/client",
        launcherPath: "/signed/codex",
      }).success,
    ).toBe(false);
  });

  it("disables inherited unrestricted tools even without the observation runtime", () => {
    const args = computerUseConfigArgs(undefined, "/workspace");
    expect(args).toContain(
      "plugins.unified-computer-use@openai-bundled.mcp_servers.cua_repl.enabled=false",
    );
    expect(args).toContain(
      'mcp_servers.node_repl={command="false",enabled=false}',
    );
    expect(args).toContain(
      'mcp_servers.computer-use={command="false",enabled=false}',
    );
    expect(args.join(" ")).not.toContain("bb_computer_use");
  });
});
