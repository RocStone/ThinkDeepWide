import { access } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";

export type TerminalStart =
  | { mode: "shell" }
  | { command: string; mode: "command" };

export type TerminalShellKind = "cmd" | "powershell" | "posix";

export interface ResolveTerminalShellOptions {
  env?: NodeJS.ProcessEnv;
  isExecutable?: (filePath: string) => Promise<boolean>;
  platform?: NodeJS.Platform;
}

export interface TerminalSpawnArgsForStartOptions {
  platform?: NodeJS.Platform;
  shell: string;
  start: TerminalStart;
}

async function pathIsExecutable(
  filePath: string,
  platform: NodeJS.Platform,
): Promise<boolean> {
  try {
    await access(
      filePath,
      platform === "win32" ? constants.F_OK : constants.X_OK,
    );
    return true;
  } catch {
    return false;
  }
}

function isNonEmptyString(value: string | undefined): value is string {
  return value !== undefined && value.length > 0;
}

function resolveWindowsPowerShellPath(env: NodeJS.ProcessEnv): string | null {
  const systemRoot = env.SystemRoot?.trim() || env.WINDIR?.trim();
  if (!systemRoot) {
    return null;
  }
  return path.win32.join(
    systemRoot,
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
}

function terminalShellName(shell: string): string {
  return path.win32.basename(shell).toLowerCase();
}

export function classifyTerminalShell(
  shell: string,
  platform: NodeJS.Platform = process.platform,
): TerminalShellKind {
  if (platform !== "win32") {
    return "posix";
  }

  const name = terminalShellName(shell);
  if (name === "powershell" || name === "powershell.exe") {
    return "powershell";
  }
  if (name === "pwsh" || name === "pwsh.exe") {
    return "powershell";
  }
  return "cmd";
}

export async function resolveDefaultTerminalShell(
  options: ResolveTerminalShellOptions = {},
): Promise<string> {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const isExecutable =
    options.isExecutable ??
    ((filePath: string) => pathIsExecutable(filePath, platform));

  if (platform === "win32") {
    const powershellPath = resolveWindowsPowerShellPath(env);
    if (powershellPath !== null && (await isExecutable(powershellPath))) {
      return powershellPath;
    }

    const comSpec = env.ComSpec?.trim();
    if (isNonEmptyString(comSpec) && (await isExecutable(comSpec))) {
      return comSpec;
    }

    throw new Error(
      "No usable Windows terminal shell found; expected Windows PowerShell or a verified ComSpec",
    );
  }

  const candidates = [env.SHELL, "/bin/zsh", "/bin/bash", "/bin/sh"].filter(
    isNonEmptyString,
  );

  for (const candidate of candidates) {
    if (await isExecutable(candidate)) {
      return candidate;
    }
  }

  return "/bin/sh";
}

export function terminalSpawnArgsForStart(
  options: TerminalSpawnArgsForStartOptions,
): string[] {
  if (options.start.mode === "shell") {
    return [];
  }

  if ((options.platform ?? process.platform) !== "win32") {
    return ["-lc", options.start.command];
  }

  return classifyTerminalShell(options.shell, "win32") === "powershell"
    ? ["-NoLogo", "-NoProfile", "-Command", options.start.command]
    : ["/d", "/s", "/c", options.start.command];
}
