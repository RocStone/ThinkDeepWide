import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  beginForkSync,
  discardForkSync,
  loadForkSync,
  finishForkSync,
  inspectForkSync,
  markForkSyncVerified,
  reviewForkSyncPath,
  reviewForkCapability,
  recordForkCheck,
} from "../../../scripts/fork-sync-state.mjs";

const testRoots = [];

function git(root, args, input) {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    input,
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
  }).trim();
}

function write(root, path, content) {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function commit(root, message) {
  git(root, ["add", "--all"]);
  git(root, ["commit", "-qm", message]);
}

function createFixture() {
  const root = mkdtempSync(join(tmpdir(), "roc-fork-sync-state-"));
  testRoots.push(root);
  git(root, ["init", "-q", "-b", "master"]);
  git(root, ["config", "user.email", "fork-sync@example.invalid"]);
  git(root, ["config", "user.name", "Fork Sync Test"]);
  write(root, "src/shared.ts", "base\n");
  write(root, "src/partial.ts", "base\n");
  commit(root, "base");
  git(root, ["branch", "upstream"]);
  git(root, ["switch", "-q", "upstream"]);
  write(root, "src/shared.ts", "upstream\n");
  write(root, "src/partial.ts", "upstream\n");
  commit(root, "upstream");
  git(root, ["switch", "-q", "master"]);
  write(root, "src/shared.ts", "fork behavior\n");
  write(root, "src/partial.ts", "fork behavior\n");
  write(root, "src/fork-new.ts", "new fork behavior\n");
  commit(root, "fork behavior");
  return root;
}

function enterCandidate(root, state) {
  writeFileSync(
    resolve(root, git(root, ["rev-parse", "--git-path", "MERGE_HEAD"])),
    `${state.target}\n`,
  );
}

function stage(root, path, content) {
  write(root, path, content);
  git(root, ["add", "--", path]);
}

function stageDeletion(root, path) {
  rmSync(join(root, path));
  git(root, ["add", "--update", "--", path]);
}

function reviewAll(root, changes) {
  for (const change of changes) {
    reviewForkSyncPath(
      root,
      change.path,
      "The preserved behavior was checked during integration.",
      "Focused fork regression test passed.",
    );
  }
}

afterEach(() => {
  for (const root of testRoots.splice(0)) {
    rmSync(root, { force: true, recursive: true });
  }
});

it("requires every frozen capability and check even after upstream removes the old implementation", () => {
  const root = createFixture();
  const state = beginForkSync(
    root,
    "upstream",
    { suites: [], assertions: [] },
    {
      capabilities: [
        { id: "old-repair", behavior: "correct result" },
        { id: "custom-feature", behavior: "feature" },
      ],
      requiredChecks: ["upstream-adoption"],
    },
  );
  enterCandidate(root, state);
  stageDeletion(root, "src/fork-new.ts");
  reviewAll(root, inspectForkSync(root).changes);
  const tree = inspectForkSync(root).tree;
  expect(() => markForkSyncVerified(root, tree)).toThrow("Capabilities");
  reviewForkCapability(
    root,
    "old-repair",
    "upstream",
    "official fixes same trigger",
    "official test location",
  );
  reviewForkCapability(
    root,
    "custom-feature",
    "unresolved",
    "new entry still missing",
    "failed scenario",
  );
  expect(() => markForkSyncVerified(root, tree)).toThrow("custom-feature");
  reviewForkCapability(
    root,
    "custom-feature",
    "reimplemented",
    "new official entry now calls feature",
    "behavior scenario passed",
  );
  expect(() => markForkSyncVerified(root, tree)).toThrow("upstream-adoption");
  const evidence = join(root, ".git/adoption.json");
  writeFileSync(
    evidence,
    JSON.stringify({
      checkId: "upstream-adoption",
      status: "failed",
      candidateTree: tree,
      evidence: "failure log",
    }),
  );
  expect(() => recordForkCheck(root, "upstream-adoption", evidence)).toThrow(
    "Check evidence",
  );
  const log = join(root, ".git/adoption.log");
  writeFileSync(log, "official behavior scenario passed\n");
  writeFileSync(
    evidence,
    JSON.stringify({
      checkId: "upstream-adoption",
      status: "passed",
      candidateTree: tree,
      evidence: "official new behavior exercised",
      kind: "agent-review",
      conclusion: "new behavior still works",
      artifacts: [{ path: log }],
    }),
  );
  recordForkCheck(root, "upstream-adoption", evidence);
  markForkSyncVerified(root, tree);
  stage(root, "src/partial.ts", "another change\n");
  expect(() => markForkSyncVerified(root, inspectForkSync(root).tree)).toThrow(
    "Capabilities",
  );
});

describe("fork sync preservation state", () => {
  it("requires review when an undocumented fork-only file is discarded", () => {
    const root = createFixture();
    const state = beginForkSync(root, "upstream");
    enterCandidate(root, state);
    stageDeletion(root, "src/fork-new.ts");

    const result = inspectForkSync(root);

    expect(result.changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "src/fork-new.ts",
          kind: "deleted",
          reviewed: false,
        }),
      ]),
    );
    expect(() => markForkSyncVerified(root, result.tree)).toThrow(
      "Candidate changed while verification was running",
    );
  });

  it("requires review for upstream replacement and a partial preservation", () => {
    const root = createFixture();
    const state = beginForkSync(root, "upstream");
    enterCandidate(root, state);
    stage(root, "src/shared.ts", "upstream\n");
    stage(root, "src/partial.ts", "upstream\nfork behavior retained\n");

    const result = inspectForkSync(root);
    const changes = new Map(
      result.changes.map((change) => [change.path, change]),
    );

    expect(changes.get("src/shared.ts")).toMatchObject({
      kind: "replaced-by-upstream",
      reviewed: false,
    });
    expect(changes.get("src/partial.ts")).toMatchObject({
      kind: "changed",
      reviewed: false,
    });
    expect(() => markForkSyncVerified(root, result.tree)).toThrow(
      "Candidate changed while verification was running",
    );
    reviewAll(root, result.changes);
    markForkSyncVerified(root, inspectForkSync(root).tree);
  });

  it("pins the target object even if the target branch moves", () => {
    const root = createFixture();
    const state = beginForkSync(root, "upstream");
    const movedTarget = git(
      root,
      ["commit-tree", "upstream^{tree}", "-p", state.target],
      "upstream moved after baseline\n",
    );
    git(root, ["update-ref", "refs/heads/upstream", movedTarget]);
    enterCandidate(root, state);

    const result = inspectForkSync(root);

    expect(git(root, ["rev-parse", "upstream"])).toBe(movedTarget);
    expect(result.state.target).toBe(state.target);
    markForkSyncVerified(root, result.tree);
  });

  it("invalidates a review and verified tree when the reviewed blob changes again", () => {
    const root = createFixture();
    const state = beginForkSync(root, "upstream");
    enterCandidate(root, state);
    stageDeletion(root, "src/fork-new.ts");
    const deleted = inspectForkSync(root);
    reviewForkSyncPath(
      root,
      "src/fork-new.ts",
      "Deletion was reviewed.",
      "Focused fork regression test passed.",
    );
    markForkSyncVerified(root, deleted.tree);
    stage(root, "src/fork-new.ts", "changed again\n");

    const changed = inspectForkSync(root);

    expect(changed.changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "src/fork-new.ts",
          kind: "changed",
          reviewed: false,
        }),
      ]),
    );
    expect(() => markForkSyncVerified(root, deleted.tree)).toThrow(
      "Candidate changed while verification was running",
    );
  });

  it("refuses verification while the index contains a conflict", () => {
    const root = createFixture();
    const state = beginForkSync(root, "upstream");
    enterCandidate(root, state);
    const blobs = ["base", "ours", "theirs"].map((content) =>
      git(root, ["hash-object", "-w", "--stdin"], `${content}\n`),
    );
    git(
      root,
      ["update-index", "--index-info"],
      [
        "0 0000000000000000000000000000000000000000\tsrc/conflict.ts",
        ...blobs.map(
          (blob, index) => `100644 ${blob} ${index + 1}\tsrc/conflict.ts`,
        ),
      ].join("\n") + "\n",
    );

    expect(git(root, ["ls-files", "--unmerged"])).toContain("src/conflict.ts");
    expect(() => markForkSyncVerified(root, "unreachable")).toThrow(
      "Resolve and stage all merge conflicts before verification",
    );
  });

  it("accepts only a fully staged candidate tree for verification", () => {
    const root = createFixture();
    const state = beginForkSync(root, "upstream");
    enterCandidate(root, state);
    write(root, "src/shared.ts", "candidate\n");

    expect(() => inspectForkSync(root)).toThrow(
      "Stage all candidate changes before verification",
    );

    git(root, ["add", "--", "src/shared.ts"]);
    const staged = inspectForkSync(root);
    reviewAll(root, staged.changes);
    expect(() =>
      markForkSyncVerified(root, inspectForkSync(root).tree),
    ).not.toThrow();
  });

  it("does not finish a candidate that has not been verified", () => {
    const root = createFixture();
    const state = beginForkSync(root, "upstream");
    enterCandidate(root, state);

    expect(() => finishForkSync(root)).toThrow(
      "This candidate tree has not passed verification",
    );
  });

  it("does not overwrite an existing baseline", () => {
    const root = createFixture();
    const first = beginForkSync(root, "upstream");

    expect(() => beginForkSync(root, "upstream")).toThrow(
      "A fork-sync baseline already exists",
    );
    expect(
      git(root, ["rev-parse", `refs/roc-fork-sync/targets/${first.target}`]),
    ).toBe(first.target);
  });
});

it("finishes only the committed verified tree and retains its evidence", () => {
  const root = createFixture();
  const state = beginForkSync(root, "upstream");
  enterCandidate(root, state);
  markForkSyncVerified(root, inspectForkSync(root).tree);
  expect(() => finishForkSync(root)).toThrow("Commit the verified candidate");
  commit(root, "verified candidate");
  const result = finishForkSync(root);
  expect(result).toContain(state.target);
  expect(() => loadForkSync(root)).toThrow("No fork-sync baseline");
});

it("does not let the bb regression gate be bypassed with preservation-only verification", () => {
  const root = createFixture();
  const state = beginForkSync(root, "upstream", {
    suites: [{ packagePath: "src", testFiles: ["src/shared.ts"] }],
    assertions: ["expected"],
  });
  enterCandidate(root, state);
  markForkSyncVerified(root, inspectForkSync(root).tree, "preservation");
  commit(root, "candidate");
  expect(() => finishForkSync(root)).toThrow("frozen regression gate");
});

it("requires the original clean baseline before discarding a failed integration", () => {
  const root = createFixture();
  const state = beginForkSync(root, "upstream");
  enterCandidate(root, state);
  expect(() => discardForkSync(root)).toThrow("merge --abort");
  git(root, ["update-ref", "ORIG_HEAD", state.head]);
  git(root, ["merge", "--abort"]);
  discardForkSync(root);
  expect(() => loadForkSync(root)).toThrow("No fork-sync baseline");
});
