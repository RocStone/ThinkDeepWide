import { pathToFileURL } from "node:url";
import path from "node:path";
import { z } from "zod";

export const computerUseObservationSchema = z.object({
  clientPath: z.string().refine(path.isAbsolute),
  launcherPath: z.string().refine(path.isAbsolute),
});

export function computerUseConfigArgs(
  observation: z.infer<typeof computerUseObservationSchema> | undefined,
  cwd: string,
): string[] {
  const disabledInherited = [
    "-c",
    "plugins.unified-computer-use@openai-bundled.mcp_servers.cua_repl.enabled=false",
    "-c",
    'mcp_servers.node_repl={command="false",enabled=false}',
    "-c",
    'mcp_servers.computer-use={command="false",enabled=false}',
  ];
  if (!observation) return disabledInherited;
  const sandboxState = JSON.stringify({
    permissionProfile: {
      type: "disabled",
      fileSystem: { type: "unrestricted" },
    },
    sandboxCwd: pathToFileURL(cwd).href,
  });
  const config: Array<[string, string | boolean | string[]]> = [
    ["mcp_servers.bb_computer_use.command", observation.launcherPath],
    [
      "mcp_servers.bb_computer_use.args",
      [
        "sandbox",
        "--sandbox-state-json",
        sandboxState,
        "--",
        observation.clientPath,
        "mcp",
      ],
    ],
    ["mcp_servers.bb_computer_use.enabled", true],
    [
      "mcp_servers.bb_computer_use.enabled_tools",
      ["list_apps", "get_app_state"],
    ],
  ];
  return [
    ...disabledInherited,
    ...config.flatMap(([key, value]) => [
      "-c",
      `${key}=${JSON.stringify(value)}`,
    ]),
  ];
}
