import { execFileSync } from "node:child_process";
import { join } from "node:path";
import {
  readFileSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkCoverage,
  expandBraces,
  parseOwningFilePatterns,
  patternMatchesFile,
  listDeltaFiles,
  mergeOfficial,
} from "../../../scripts/check-fork-delta-coverage.mjs";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const SCRIPT = join(ROOT, "scripts", "check-fork-delta-coverage.mjs");

describe("expandBraces", () => {
  it("expands nested braces", () => {
    expect(expandBraces("apps/app/src/{lib/a,views/{b,c}}.ts")).toEqual([
      "apps/app/src/lib/a.ts",
      "apps/app/src/views/b.ts",
      "apps/app/src/views/c.ts",
    ]);
  });
});

describe("parseOwningFilePatterns", () => {
  it("reads backtick paths and ts-star", () => {
    const patterns = parseOwningFilePatterns(`
## Feature

- **Owning files:** \`plugins/chat-tree/**\`; \`apps/app/src/lib/foo.ts*\`; external Engine \`state/src/runtime.rs\`
- **Reason:** ignore
`);
    expect(patterns).toEqual([
      "plugins/chat-tree/**",
      "apps/app/src/lib/foo.ts",
      "apps/app/src/lib/foo.tsx",
    ]);
  });
});

describe("patternMatchesFile", () => {
  it("treats ts and tsx as the same owning path", () => {
    expect(
      patternMatchesFile(
        "apps/app/src/views/thread-detail/ThreadDetailView.ts",
        "apps/app/src/views/thread-detail/ThreadDetailView.tsx",
      ),
    ).toBe(true);
  });

  it("matches directory globs", () => {
    expect(
      patternMatchesFile(
        "plugins/chat-tree/**",
        "plugins/chat-tree/src/server.ts",
      ),
    ).toBe(true);
  });
});

describe("checkCoverage", () => {
  it("fails on a modified official file that no capability claims", () => {
    const result = checkCoverage({
      patterns: ["plugins/chat-tree/**"],
      deltaFiles: [
        "plugins/chat-tree/src/server.ts",
        "apps/app/src/lib/message-font-size.ts",
        "apps/app/package.json",
      ],
      repoFiles: [
        "plugins/chat-tree/src/server.ts",
        "apps/app/src/lib/message-font-size.ts",
      ],
      repoHas: () => true,
    });
    expect(result.uncovered).toEqual([
      "apps/app/src/lib/message-font-size.ts",
      "apps/app/package.json",
    ]);
  });

  it("covers a test sidecar of a claimed file", () => {
    const result = checkCoverage({
      patterns: ["apps/app/src/lib/message-font-size.ts"],
      deltaFiles: ["apps/app/src/lib/message-font-size.test.ts"],
      repoFiles: [
        "apps/app/src/lib/message-font-size.ts",
        "apps/app/src/lib/message-font-size.test.ts",
      ],
      repoHas: () => true,
    });
    expect(result.uncovered).toEqual([]);
  });

  it("rejects an owning glob that swallows an unrelated tree", () => {
    const files = Array.from(
      { length: 81 },
      (_, i) => `apps/app/src/file-${i}.ts`,
    );
    const result = checkCoverage({
      patterns: ["apps/app/src/**"],
      deltaFiles: files,
      repoFiles: files,
      repoHas: () => true,
    });
    expect(result.widePatterns).toEqual([
      { pattern: "apps/app/src/**", count: 81 },
    ]);
  });
});

describe("CLI", () => {
  it("prints coverage usage", () => {
    const out = execFileSync("node", [SCRIPT, "--help"], {
      cwd: ROOT,
      encoding: "utf8",
    });
    expect(out).toContain("--merge");
    expect(out).toContain("Stop hook");
    expect(out).toContain("Official-only new files do not appear");
  });
});

const fixtures = [];
afterEach(() => {
  for (const root of fixtures.splice(0))
    rmSync(root, { recursive: true, force: true });
});
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "fork-coverage-"));
  fixtures.push(root);
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.invalid");
  mkdirSync(join(root, "apps/app/src"), { recursive: true });
  writeFileSync(
    join(root, "apps/app/src/old.ts"),
    "export const oldValue = 1;\n",
  );
  git("add", ".");
  git("commit", "-qm", "base");
  git("branch", "official");
  return { root, git };
}

describe("actual Git changes", () => {
  it("keeps both sides of a rename, including Unicode and embedded newline paths", () => {
    const { root, git } = fixture();
    git("config", "diff.renames", "true");
    const renamed = "apps/app/src/新文件\nname.ts";
    git("mv", "apps/app/src/old.ts", renamed);
    git("commit", "-qm", "rename");
    expect(listDeltaFiles(root, "official").sort()).toEqual(
      ["apps/app/src/old.ts", renamed].sort(),
    );
  });
  it("includes staged, unstaged and untracked changes but not official-only paths", () => {
    const { root, git } = fixture();
    git("checkout", "-qb", "upstream");
    writeFileSync(join(root, "apps/app/src/official.ts"), "official");
    git("add", ".");
    git("commit", "-qm", "official");
    git("checkout", "main");
    writeFileSync(join(root, "apps/app/src/old.ts"), "modified");
    writeFileSync(join(root, "apps/app/src/staged.ts"), "staged");
    git("add", "apps/app/src/staged.ts");
    writeFileSync(join(root, "apps/app/src/untracked.ts"), "untracked");
    expect(listDeltaFiles(root, "upstream").sort()).toEqual([
      "apps/app/src/old.ts",
      "apps/app/src/staged.ts",
      "apps/app/src/untracked.ts",
    ]);
  });
  it("does not drop file-to-symlink type changes", () => {
    const { root, git } = fixture();
    unlinkSync(join(root, "apps/app/src/old.ts"));
    symlinkSync("target.ts", join(root, "apps/app/src/old.ts"));
    git("add", ".");
    git("commit", "-qm", "type change");
    expect(listDeltaFiles(root, "official")).toEqual(["apps/app/src/old.ts"]);
  });
  it("requires an integration branch before starting any gate or merge", () => {
    const { root } = fixture();
    let ran = false;
    expect(() =>
      mergeOfficial(root, "official", {
        runGate: () => {
          ran = true;
        },
      }),
    ).toThrow("integration branch");
    expect(ran).toBe(false);
  });
  it("never merges a baseline whose regression gate fails", () => {
    const { root, git } = fixture();
    git("checkout", "-qb", "codex/integration");
    let merged = false;
    expect(() =>
      mergeOfficial(root, "official", {
        runGate: () => {
          throw Error("regression failed");
        },
        merge: () => {
          merged = true;
        },
      }),
    ).toThrow("regression failed");
    expect(merged).toBe(false);
  });
});

it("scans package manifests, every plugin and integration tests", () => {
  const files = [
    "package.json",
    "apps/app/package.json",
    "plugins/new-provider/bridge.ts",
    "tests/integration/new.test.ts",
    "apps/web/new.ts",
  ];
  expect(
    checkCoverage({ patterns: [], deltaFiles: files, repoFiles: files })
      .uncovered,
  ).toEqual(files);
});

describe("candidate integration with real Git", () => {
  function integrationFixture() {
    const f = fixture();
    mkdirSync(join(f.root, "docs/fork-delta"), { recursive: true });
    writeFileSync(
      join(f.root, "docs/fork-delta/feature.md"),
      "- **Owning files:** `apps/app/src/old.ts`\n",
    );
    f.git("add", ".");
    f.git("commit", "-qm", "inventory");
    f.git("checkout", "-qb", "upstream");
    writeFileSync(
      join(f.root, "apps/app/src/official-new.ts"),
      "official-only code\n",
    );
    f.git("add", ".");
    f.git("commit", "-qm", "official feature");
    const target = f.git("rev-parse", "HEAD");
    f.git("checkout", "main");
    f.git("checkout", "-qb", "codex/integration");
    return { ...f, target };
  }
  it("keeps a successful merge uncommitted and excludes official-only additions from fork coverage", () => {
    const f = integrationFixture();
    const before = f.git("rev-parse", "HEAD");
    let gates = 0;
    mergeOfficial(f.root, f.target, {
      workflow: { capabilities: [], requiredChecks: [] },
      runGate: () => {
        gates++;
        return { assertions: [] };
      },
    });
    expect(gates).toBe(2);
    expect(f.git("rev-parse", "HEAD")).toBe(before);
    expect(f.git("rev-parse", "MERGE_HEAD")).toBe(f.target);
  });
  it("retains the baseline and never commits when post-merge regression fails", () => {
    const f = integrationFixture();
    const before = f.git("rev-parse", "HEAD");
    let gates = 0;
    expect(() =>
      mergeOfficial(f.root, f.target, {
        workflow: { capabilities: [], requiredChecks: [] },
        runGate: () => {
          if (++gates === 2) throw Error("post regression");
          return { assertions: [] };
        },
      }),
    ).toThrow("post regression");
    expect(f.git("rev-parse", "HEAD")).toBe(before);
    expect(f.git("rev-parse", "MERGE_HEAD")).toBe(f.target);
    expect(
      JSON.parse(
        readFileSync(join(f.root, ".git/roc-fork-sync/current.json"), "utf8"),
      ).target,
    ).toBe(f.target);
  });
});
