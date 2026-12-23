import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  discoverModifiedEnginePaths,
  resolveRepoRootFromCwd,
} from "../src/engine-paths.js";

function makeFile(path: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, "");
}

describe("discoverModifiedEnginePaths", () => {
  it("discovers Windows executables without accepting Unix binary names", () => {
    const root = mkdtempSync(join(tmpdir(), "engine-paths-win-"));
    try {
      const dataDir = join(root, "data");
      const codex = join(dataDir, "engines", "codex-app-server.exe");
      const grok = join(dataDir, "engines", "xai-grok-pager.exe");
      makeFile(join(dataDir, "engines", "codex-app-server"));
      expect(
        discoverModifiedEnginePaths({ dataDir, env: {}, platform: "win32" }),
      ).toEqual({});
      makeFile(codex);
      makeFile(grok);
      expect(
        discoverModifiedEnginePaths({ dataDir, env: {}, platform: "win32" }),
      ).toEqual({ BB_CODEX_APP_SERVER_PATH: codex, BB_GROK_CLI_PATH: grok });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("keeps an env path only when the file exists", () => {
    const root = join(tmpdir(), `engine-paths-env-${Date.now()}`);
    const live = join(root, "live-codex");
    makeFile(live);
    expect(
      discoverModifiedEnginePaths({
        env: {
          BB_CODEX_APP_SERVER_PATH: live,
          BB_GROK_CLI_PATH: join(root, "missing-grok"),
        },
      }),
    ).toEqual({ BB_CODEX_APP_SERVER_PATH: live });
  });

  it("discovers sibling checkouts when env paths are stale", () => {
    const root = join(tmpdir(), `engine-paths-sib-${Date.now()}`);
    const repoRoot = join(root, "ThinkDeepWide");
    mkdirSync(join(repoRoot, "docs"), { recursive: true });
    writeFileSync(join(repoRoot, "docs", "ENGINE_BUILD_MANIFEST.yaml"), "");
    const codex = join(
      root,
      "thinkdeepwide-engine-codex",
      "codex-rs",
      "target",
      "debug",
      "codex-app-server",
    );
    const grok = join(
      root,
      "thinkdeepwide-engine-grok",
      "target",
      "debug",
      "xai-grok-pager",
    );
    makeFile(codex);
    makeFile(grok);
    expect(
      discoverModifiedEnginePaths({
        env: {
          BB_CODEX_APP_SERVER_PATH: join(root, "old-codex"),
        },
        repoRoot,
      }),
    ).toEqual({
      BB_CODEX_APP_SERVER_PATH: codex,
      BB_GROK_CLI_PATH: grok,
    });
  });

  it("prefers Host engines over sibling checkouts", () => {
    const root = join(tmpdir(), `engine-paths-host-${Date.now()}`);
    const dataDir = join(root, "data");
    const hostCodex = join(dataDir, "engines", "codex-app-server");
    makeFile(hostCodex);
    const repoRoot = join(root, "ThinkDeepWide");
    mkdirSync(join(repoRoot, "docs"), { recursive: true });
    writeFileSync(join(repoRoot, "docs", "ENGINE_BUILD_MANIFEST.yaml"), "");
    makeFile(
      join(
        root,
        "thinkdeepwide-engine-codex",
        "codex-rs",
        "target",
        "debug",
        "codex-app-server",
      ),
    );
    expect(
      discoverModifiedEnginePaths({
        dataDir,
        env: {},
        repoRoot,
      }),
    ).toEqual({ BB_CODEX_APP_SERVER_PATH: hostCodex });
  });

  it("walks up from cwd to the product repo root", () => {
    const root = join(tmpdir(), `engine-paths-cwd-${Date.now()}`);
    const repoRoot = join(root, "ThinkDeepWide");
    mkdirSync(join(repoRoot, "docs"), { recursive: true });
    writeFileSync(join(repoRoot, "docs", "ENGINE_BUILD_MANIFEST.yaml"), "");
    expect(resolveRepoRootFromCwd(join(repoRoot, "apps", "host-daemon"))).toBe(
      repoRoot,
    );
  });
});
