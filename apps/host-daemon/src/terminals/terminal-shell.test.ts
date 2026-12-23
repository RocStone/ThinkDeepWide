import { describe, expect, it } from "vitest";
import {
  classifyTerminalShell,
  resolveDefaultTerminalShell,
  terminalSpawnArgsForStart,
} from "./terminal-shell.js";

function createExecutableChecker(paths: string[]) {
  const checkedPaths: string[] = [];
  const availablePaths = new Set(paths);
  return {
    checkedPaths,
    isExecutable: async (filePath: string) => {
      checkedPaths.push(filePath);
      return availablePaths.has(filePath);
    },
  };
}

describe("terminal shell", () => {
  it("keeps the configured POSIX shell and command arguments on macOS", async () => {
    const checker = createExecutableChecker(["/opt/homebrew/bin/zsh"]);

    await expect(
      resolveDefaultTerminalShell({
        env: { SHELL: "/opt/homebrew/bin/zsh" },
        isExecutable: checker.isExecutable,
        platform: "darwin",
      }),
    ).resolves.toBe("/opt/homebrew/bin/zsh");
    expect(
      terminalSpawnArgsForStart({
        platform: "darwin",
        shell: "/opt/homebrew/bin/zsh",
        start: { command: "printf 'ok'", mode: "command" },
      }),
    ).toEqual(["-lc", "printf 'ok'"]);
    expect(checker.checkedPaths).toEqual(["/opt/homebrew/bin/zsh"]);
  });

  it("keeps the existing POSIX fallback order on Linux", async () => {
    const checker = createExecutableChecker(["/bin/bash"]);

    await expect(
      resolveDefaultTerminalShell({
        env: { SHELL: "/missing/user-shell" },
        isExecutable: checker.isExecutable,
        platform: "linux",
      }),
    ).resolves.toBe("/bin/bash");
    expect(checker.checkedPaths).toEqual([
      "/missing/user-shell",
      "/bin/zsh",
      "/bin/bash",
    ]);
    expect(
      terminalSpawnArgsForStart({
        platform: "linux",
        shell: "/bin/bash",
        start: { mode: "shell" },
      }),
    ).toEqual([]);
  });

  it("uses the verified full Windows PowerShell path derived from SystemRoot", async () => {
    const powershellPath =
      "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
    const checker = createExecutableChecker([powershellPath]);

    await expect(
      resolveDefaultTerminalShell({
        env: {
          ComSpec: "C:\\Windows\\System32\\cmd.exe",
          SystemRoot: "C:\\Windows",
        },
        isExecutable: checker.isExecutable,
        platform: "win32",
      }),
    ).resolves.toBe(powershellPath);
    expect(checker.checkedPaths).toEqual([powershellPath]);
    expect(classifyTerminalShell(powershellPath, "win32")).toBe("powershell");
    expect(
      terminalSpawnArgsForStart({
        platform: "win32",
        shell: powershellPath,
        start: { command: "Get-Location", mode: "command" },
      }),
    ).toEqual(["-NoLogo", "-NoProfile", "-Command", "Get-Location"]);
  });

  it("falls back to a verified ComSpec when PowerShell is unavailable", async () => {
    const comSpec = "C:\\Windows\\System32\\cmd.exe";
    const checker = createExecutableChecker([comSpec]);

    await expect(
      resolveDefaultTerminalShell({
        env: {
          ComSpec: comSpec,
          SystemRoot: "C:\\Windows",
        },
        isExecutable: checker.isExecutable,
        platform: "win32",
      }),
    ).resolves.toBe(comSpec);
    expect(checker.checkedPaths).toEqual([
      "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
      comSpec,
    ]);
    expect(classifyTerminalShell(comSpec, "win32")).toBe("cmd");
    expect(
      terminalSpawnArgsForStart({
        platform: "win32",
        shell: comSpec,
        start: { command: "echo ok", mode: "command" },
      }),
    ).toEqual(["/d", "/s", "/c", "echo ok"]);
  });

  it("fails clearly when Windows has neither a verified PowerShell nor ComSpec", async () => {
    const checker = createExecutableChecker([]);

    await expect(
      resolveDefaultTerminalShell({
        env: { SystemRoot: "C:\\Windows" },
        isExecutable: checker.isExecutable,
        platform: "win32",
      }),
    ).rejects.toThrow(
      "No usable Windows terminal shell found; expected Windows PowerShell or a verified ComSpec",
    );
  });

  it("uses PowerShell arguments for pwsh and shell mode for every platform", () => {
    expect(
      classifyTerminalShell("C:\\Program Files\\PowerShell\\pwsh.exe", "win32"),
    ).toBe("powershell");
    expect(
      terminalSpawnArgsForStart({
        platform: "win32",
        shell: "C:\\Program Files\\PowerShell\\pwsh.exe",
        start: { command: "Write-Output ok", mode: "command" },
      }),
    ).toEqual(["-NoLogo", "-NoProfile", "-Command", "Write-Output ok"]);
    expect(
      terminalSpawnArgsForStart({
        platform: "win32",
        shell: "C:\\Windows\\System32\\cmd.exe",
        start: { mode: "shell" },
      }),
    ).toEqual([]);
  });
});
