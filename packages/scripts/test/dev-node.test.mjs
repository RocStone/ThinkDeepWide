import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const scriptPath = join(repoRoot, "scripts/dev-node");

function writeExecutable(path, source) {
  writeFileSync(path, source);
  chmodSync(path, 0o755);
}

function nodeWrapper(version) {
  return `#!/usr/bin/env bash
if [[ "\${1:-}" == "-p" && "\${2:-}" == "process.versions.node" ]]; then
  printf '%s\\n' ${JSON.stringify(version)}
  exit 0
fi
if [[ "\${1:-}" == "-p" && "\${2:-}" == "process.version" ]]; then
  printf 'v%s\\n' ${JSON.stringify(version)}
  exit 0
fi
exec /usr/bin/true
`;
}

describe("scripts/dev-node", () => {
  it("prints the PATH node when it matches .nvmrc", () => {
    const tempRoot = mkdtempSync(join(tmpdir(), "dev-node-"));
    try {
      const bin = join(tempRoot, "bin");
      mkdirSync(bin);
      writeExecutable(join(bin, "node"), nodeWrapper("26.5.0"));
      const result = spawnSync("bash", [scriptPath, "--print"], {
        cwd: repoRoot,
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH ?? ""}`,
          BB_DEV_NODE_BIN_DIR: bin,
        },
      });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("v26.5.0");
      expect(result.stdout).toContain(join(bin, "node"));
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("rejects BB_DEV_NODE_BIN_DIR when the version does not match .nvmrc", () => {
    const tempRoot = mkdtempSync(join(tmpdir(), "dev-node-"));
    try {
      const bin = join(tempRoot, "bin");
      mkdirSync(bin);
      writeExecutable(join(bin, "node"), nodeWrapper("24.18.0"));
      const result = spawnSync("bash", [scriptPath, "--print"], {
        cwd: repoRoot,
        encoding: "utf8",
        env: {
          ...process.env,
          BB_DEV_NODE_BIN_DIR: bin,
        },
      });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("is not Node");
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
