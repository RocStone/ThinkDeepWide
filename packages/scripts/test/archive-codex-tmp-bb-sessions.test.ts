import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildRemoteArchivePlan,
  buildMatchingThreadIdsSql,
  buildMatchingThreadPreviewSql,
  escapeSqlString,
  parseArchiveTmpBbSessionsArgs,
  parseThreadPreviewRows,
  renderHelpText,
  resolveCodexAppServerLaunchSpec,
  resolveCodexStateDbPath,
} from "../src/commands/archive-codex-tmp-bb-sessions.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const tempDir of tempDirs.splice(0)) {
    rmSync(tempDir, { force: true, recursive: true });
  }
});

describe("archive-codex-tmp-bb-sessions", () => {
  it("defaults to archiving bb test temp dirs from ~/.codex", () => {
    const parsedArgs = parseArchiveTmpBbSessionsArgs(
      [],
      {
        BB_CODEX_APP_SERVER_PATH: "/custom/codex-app-server",
        BB_CODEX_CLI_PATH: "/custom/codex",
      },
      "/Users/tester",
    );

    expect(parsedArgs.help).toBe(false);
    expect(parsedArgs.options).toEqual({
      codexAppServerPath: "/custom/codex-app-server",
      codexCliPath: "/custom/codex",
      codexHome: path.join("/Users/tester", ".codex"),
      concurrency: 25,
      dryRun: false,
      patterns: [
        "*/bb-standalone-*",
        "*/bb-integration-*",
        "*/bb-integ-*",
        "*/bb-qa-smoke-*",
      ],
      yes: false,
    });
  });

  it("respects CODEX_HOME when choosing the default Codex state directory", () => {
    const parsedArgs = parseArchiveTmpBbSessionsArgs(
      [],
      { CODEX_HOME: "~/custom-codex" },
      "/Users/tester",
    );

    expect(parsedArgs.options.codexHome).toBe(
      path.join("/Users/tester", "custom-codex"),
    );
  });

  it("parses explicit cleanup options", () => {
    const parsedArgs = parseArchiveTmpBbSessionsArgs(
      [
        "--",
        "--dry-run",
        "--yes",
        "--pattern",
        "/tmp/custom-bb-*",
        "--codex-home=~/custom-codex",
        "--codex-cli-path",
        "~/bin/codex",
        "--codex-app-server-path=~/bin/codex-app-server",
        "--concurrency=7",
      ],
      {},
      "/Users/tester",
    );

    expect(parsedArgs.options).toEqual({
      codexAppServerPath: path.join("/Users/tester", "bin", "codex-app-server"),
      codexCliPath: path.join("/Users/tester", "bin", "codex"),
      codexHome: path.join("/Users/tester", "custom-codex"),
      concurrency: 7,
      dryRun: true,
      patterns: ["/tmp/custom-bb-*"],
      yes: true,
    });
  });

  it("accumulates repeated --pattern flags and replaces the defaults", () => {
    const parsedArgs = parseArchiveTmpBbSessionsArgs(
      ["--pattern", "*/bb-foo-*", "--pattern=*/bb-bar-*"],
      {},
      "/Users/tester",
    );

    expect(parsedArgs.options.patterns).toEqual(["*/bb-foo-*", "*/bb-bar-*"]);
  });

  it("rejects unknown or incomplete options", () => {
    expect(() => parseArchiveTmpBbSessionsArgs(["--wat"], {}, "/tmp")).toThrow(
      "Unknown option: --wat",
    );
    expect(() =>
      parseArchiveTmpBbSessionsArgs(["--pattern"], {}, "/tmp"),
    ).toThrow("Missing value for --pattern");
    expect(() =>
      parseArchiveTmpBbSessionsArgs(["--concurrency", "0"], {}, "/tmp"),
    ).toThrow("--concurrency must be a positive integer");
    expect(() =>
      parseArchiveTmpBbSessionsArgs(
        ["--ssh-host", "remote-host"],
        {},
        "/Users/tester",
      ),
    ).toThrow("--ssh-host requires --remote-stage-dir");
    expect(() =>
      parseArchiveTmpBbSessionsArgs(
        ["--remote-stage-dir", "/tmp/stage"],
        {},
        "/Users/tester",
      ),
    ).toThrow("--remote-stage-dir requires --ssh-host");
    expect(() =>
      parseArchiveTmpBbSessionsArgs(
        [
          "--ssh-host",
          "remote-host;touch /tmp/pwned",
          "--remote-stage-dir",
          "/tmp/stage",
        ],
        {},
        "/Users/tester",
      ),
    ).toThrow("--ssh-host must be an SSH host alias");
  });

  it("builds an isolated remote cleanup plan without forwarding SSH recursion or auth files", () => {
    const parsedArgs = parseArchiveTmpBbSessionsArgs(
      [
        "--ssh-host",
        "remote-host",
        "--remote-stage-dir",
        "/data/runtime/bb-maintenance",
        "--codex-home",
        "/home/tester/.codex",
        "--codex-cli-path",
        "/home/tester/bin/codex",
        "--codex-app-server-path",
        "/data/engine/codex-app-server",
        "--pattern",
        "/home/tester/projects/test-workspaces/*",
        "--dry-run",
      ],
      {},
      "/Users/tester",
    );

    const plan = buildRemoteArchivePlan({
      localScriptPath:
        "/repo/packages/scripts/dist/commands/archive-codex-tmp-bb-sessions.js",
      options: parsedArgs.options,
    });

    expect(plan.createStageDir).toEqual({
      command: "ssh",
      args: [
        "-T",
        "remote-host",
        "'mkdir' '-p' '--' '/data/runtime/bb-maintenance'",
      ],
    });
    expect(plan.copyScript).toEqual({
      command: "scp",
      args: [
        "/repo/packages/scripts/dist/commands/archive-codex-tmp-bb-sessions.js",
        "remote-host:/data/runtime/bb-maintenance/archive-codex-tmp-bb-sessions.js",
      ],
    });
    expect(plan.runScript.command).toBe("ssh");
    expect(plan.runScript.args).toEqual([
      "-T",
      "remote-host",
      "'node' '/data/runtime/bb-maintenance/archive-codex-tmp-bb-sessions.js' '--codex-home' '/home/tester/.codex' '--codex-cli-path' '/home/tester/bin/codex' '--codex-app-server-path' '/data/engine/codex-app-server' '--concurrency' '25' '--pattern' '/home/tester/projects/test-workspaces/*' '--dry-run'",
    ]);
    expect(JSON.stringify(plan)).not.toContain("auth.json");
    expect(JSON.stringify(plan)).not.toContain("--ssh-host");
  });

  it("documents the command and default pattern", () => {
    const help = renderHelpText();
    expect(help).toContain("pnpm codex:archive-tmp-bb-sessions");
    expect(help).toContain("*/bb-standalone-*");
    expect(help).toContain("*/bb-integration-*");
    expect(help).toContain("*/bb-integ-*");
    expect(help).toContain("*/bb-qa-smoke-*");
    expect(help).toContain("repeatable");
    expect(help).toContain("state_<n>.sqlite");
    expect(help).toContain("--codex-cli-path <path>");
    expect(help).toContain("--codex-app-server-path <path>");
    expect(help).toContain("--ssh-host <host>");
    expect(help).toContain("--remote-stage-dir <path>");
  });

  it("uses the complete CLI and app-server subcommand when no standalone path is configured", () => {
    expect(
      resolveCodexAppServerLaunchSpec({
        appServerArgs: ["--listen", "stdio://"],
        codexCliPath: "/custom/codex",
      }),
    ).toEqual({
      args: ["app-server", "--listen", "stdio://"],
      command: "/custom/codex",
    });
  });

  it("launches a configured standalone App Server without an app-server subcommand", () => {
    expect(
      resolveCodexAppServerLaunchSpec({
        appServerArgs: ["--listen", "stdio://"],
        codexAppServerPath: "/custom/codex-app-server",
        codexCliPath: "/custom/codex",
      }),
    ).toEqual({
      args: ["--listen", "stdio://"],
      command: "/custom/codex-app-server",
    });
  });

  it("resolves the highest numbered Codex state DB", () => {
    const codexHome = mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
    tempDirs.push(codexHome);
    writeFileSync(path.join(codexHome, "state_4.sqlite"), "");
    writeFileSync(path.join(codexHome, "state_4.sqlite-wal"), "");
    writeFileSync(path.join(codexHome, "state_5.sqlite"), "");
    writeFileSync(path.join(codexHome, "state_5.sqlite.backup-old"), "");

    expect(resolveCodexStateDbPath(codexHome)).toBe(
      path.join(codexHome, "state_5.sqlite"),
    );
  });

  it("reports when no Codex state DB exists", () => {
    const codexHome = mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
    tempDirs.push(codexHome);

    expect(() => resolveCodexStateDbPath(codexHome)).toThrow(
      `No Codex state DB found in ${codexHome}`,
    );
  });

  it("escapes SQLite string values used in generated queries", () => {
    expect(escapeSqlString("/tmp/bb-o'clock-*")).toBe("/tmp/bb-o''clock-*");
    expect(buildMatchingThreadIdsSql(["/tmp/bb-o'clock-*"])).toContain(
      "archived=0 AND (cwd GLOB '/tmp/bb-o''clock-*')",
    );
    expect(buildMatchingThreadPreviewSql(["/tmp/bb-*"])).toContain(
      "ORDER BY updated_at DESC LIMIT 10",
    );
  });

  it("ORs multiple GLOB patterns in the WHERE clause", () => {
    const sql = buildMatchingThreadIdsSql([
      "*/bb-standalone-*",
      "*/bb-integration-*",
      "*/bb-integ-*",
    ]);
    expect(sql).toContain(
      "archived=0 AND (cwd GLOB '*/bb-standalone-*' OR cwd GLOB '*/bb-integration-*' OR cwd GLOB '*/bb-integ-*')",
    );
  });

  it("parses sqlite preview rows", () => {
    const separator = "\u001f";
    const rows = parseThreadPreviewRows(
      [
        ["thr_1", "2026-04-15 13:40:15", "/tmp/bb-integ-one"].join(separator),
        ["thr_2", "2026-04-15 13:39:51", "/tmp/bb-integration-two"].join(
          separator,
        ),
      ].join("\n"),
    );

    expect(rows).toEqual([
      {
        cwd: "/tmp/bb-integ-one",
        id: "thr_1",
        updatedAt: "2026-04-15 13:40:15",
      },
      {
        cwd: "/tmp/bb-integration-two",
        id: "thr_2",
        updatedAt: "2026-04-15 13:39:51",
      },
    ]);
  });
});
