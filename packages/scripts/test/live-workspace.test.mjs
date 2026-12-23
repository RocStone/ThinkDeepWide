import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const scriptPath = join(repoRoot, "scripts/live-workspace");

function run(args, env = {}) {
  return spawnSync("bash", [scriptPath, ...args], {
    cwd: repoRoot,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

describe("scripts/live-workspace", () => {
  it("creates and removes a unique child of the Mac test root", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "live-ws-")));
    try {
      const created = run(["create"], { BB_LIVE_WORKSPACE_MAC_ROOT: root });
      expect(created.status).toBe(0);
      const path = created.stdout.trim();
      expect(path.startsWith(`${root}/`)).toBe(true);
      expect(path.slice(root.length + 1).includes("/")).toBe(false);

      const checked = run(["check", path], {
        BB_LIVE_WORKSPACE_MAC_ROOT: root,
      });
      expect(checked.status).toBe(0);
      expect(checked.stdout.trim()).toBe(path);

      const removed = run(["rm", path], { BB_LIVE_WORKSPACE_MAC_ROOT: root });
      expect(removed.status).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects the source checkout and the test root itself", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "live-ws-")));
    try {
      mkdirSync(join(root, "child"));
      writeFileSync(join(root, "child", "file.txt"), "x");
      expect(
        run(["check", root], { BB_LIVE_WORKSPACE_MAC_ROOT: root }).status,
      ).not.toBe(0);
      expect(
        run(["check", repoRoot], { BB_LIVE_WORKSPACE_MAC_ROOT: root }).status,
      ).not.toBe(0);
      expect(
        run(["rm", join(root, "child", "file.txt")], {
          BB_LIVE_WORKSPACE_MAC_ROOT: root,
        }).status,
      ).not.toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
