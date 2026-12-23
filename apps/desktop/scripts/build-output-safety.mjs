import { execFileSync } from "node:child_process";
import { resolve, sep } from "node:path";

export function resolveBuildOutputDirectory(packageRoot, config, args) {
  let output = config.directories?.output ?? "dist";
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (/^(?:--config|-c)(?:=|$)/u.test(arg)) {
      throw new Error(
        "Use electron-builder.config.json and --config.directories.output for output overrides; an additional config file cannot be safely checked.",
      );
    }
    const match = arg.match(
      /^(?:--config|-c)\.directories\.output(?:=(.*))?$/u,
    );
    if (match) {
      output = match[1] ?? args[++i];
      if (!output || output.startsWith("-"))
        throw new Error("Missing build output directory");
    }
  }
  return resolve(packageRoot, output);
}

export function assertBuildOutputUnused(outputDirectory, processes) {
  const prefix = resolve(outputDirectory) + sep;
  const matches = processes.filter((line) => line.includes(prefix));
  if (matches.length) {
    const pids = matches
      .map((line) => line.trim().match(/^\d+/u)?.[0])
      .filter(Boolean);
    throw new Error(
      `Cannot package into ${outputDirectory}: running processes ${pids.join(", ")} still use files there. Quit that application or choose a different --config.directories.output directory. No running application was stopped.`,
    );
  }
}

export function readBuildProcesses(platform = process.platform) {
  if (platform === "win32") {
    const value = execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Get-CimInstance Win32_Process | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress",
      ],
      { encoding: "utf8" },
    );
    const rows = JSON.parse(value);
    return (Array.isArray(rows) ? rows : [rows]).map(
      (row) => `${row.ProcessId} ${row.CommandLine ?? ""}`,
    );
  }
  return execFileSync("ps", ["-axo", "pid=,command="], {
    encoding: "utf8",
  }).split("\n");
}
