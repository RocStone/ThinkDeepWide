export const RESERVED_BB_CLI_COMMANDS: readonly string[] = [
  "environment",
  "file",
  "guide",
  "help",
  "machine",
  "manager",
  "marketplace",
  "mcp",
  "plugin",
  "project",
  "provider",
  "settings",
  "skill",
  "ssh-connection",
  "status",
  "terminal",
  "theme",
  "thread",
  "updates",
  "voice",
];

export function pluginCliCall(pluginId: string, name: string): string {
  if (RESERVED_BB_CLI_COMMANDS.includes(name))
    return `tdw plugin run ${pluginId}`;
  return `tdw ${name}`;
}
