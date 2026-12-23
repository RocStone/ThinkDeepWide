import { describe, expect, it } from "vitest";
import { resolveCodexAppServerLaunch } from "./codex-launch.js";

describe("resolveCodexAppServerLaunch", () => {
  it("uses the configured standalone App Server directly", () => {
    expect(
      resolveCodexAppServerLaunch({
        codexCliPath: "/opt/codex/bin/codex",
        codexAppServerPath: "/opt/roc-engine/codex-app-server",
      }),
    ).toEqual({
      command: "/opt/roc-engine/codex-app-server",
      args: [],
    });
  });

  it("falls back to the configured complete CLI with app-server", () => {
    expect(
      resolveCodexAppServerLaunch({
        codexCliPath: "/opt/codex/bin/codex",
      }),
    ).toEqual({
      command: "/opt/codex/bin/codex",
      args: ["app-server"],
    });
  });

  it("overrides a shared config.toml SQLite path for both launch forms", () => {
    expect(
      resolveCodexAppServerLaunch({
        codexAppServerPath: "/opt/roc-engine/codex-app-server",
        codexSqliteHome: "/scratch/bb sqlite",
      }),
    ).toEqual({
      command: "/opt/roc-engine/codex-app-server",
      args: ["-c", 'sqlite_home="/scratch/bb sqlite"'],
    });
    expect(
      resolveCodexAppServerLaunch({
        codexCliPath: "/opt/codex/bin/codex",
        codexSqliteHome: "/scratch/bb",
      }),
    ).toEqual({
      command: "/opt/codex/bin/codex",
      args: ["-c", 'sqlite_home="/scratch/bb"', "app-server"],
    });
  });
});
