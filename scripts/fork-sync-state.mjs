import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { createHash } from "node:crypto";
import { verifyFullReport } from "./verify-workflow.mjs";
import {
  CAPABILITY_DECISIONS,
  pendingCapabilities,
  resolveRegression,
} from "./fork-capabilities.mjs";

function git(root, args) {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function tree(root, ref) {
  return Object.fromEntries(
    git(root, ["ls-tree", "-rz", "--full-tree", ref])
      .split("\0")
      .filter(Boolean)
      .map((entry) => {
        const tab = entry.indexOf("\t");
        return [entry.slice(tab + 1), entry.slice(0, tab)];
      }),
  );
}

function statePath(root) {
  return resolve(
    root,
    git(root, ["rev-parse", "--git-path", "roc-fork-sync/current.json"]).trim(),
  );
}

function save(root, state) {
  const file = statePath(root);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(state, null, 2) + "\n", {
    mode: 0o600,
  });
  renameSync(`${file}.tmp`, file);
}

export function loadForkSync(root) {
  const file = statePath(root);
  if (!existsSync(file))
    throw Error(
      "No fork-sync baseline. Start with --merge before resolving upstream changes.",
    );
  const state = JSON.parse(readFileSync(file, "utf8"));
  if (state.version !== 1)
    throw Error("Unsupported fork-sync baseline version");
  return state;
}

export function beginForkSync(
  root,
  targetRef,
  regression = { suites: [], assertions: [] },
  workflow = { capabilities: [], requiredChecks: [] },
) {
  if (existsSync(statePath(root)))
    throw Error(
      "A fork-sync baseline already exists. Verify or abort that integration first.",
    );
  if (git(root, ["status", "--porcelain"]).trim())
    throw Error(
      "Commit or stash all changes before capturing a fork-sync baseline.",
    );
  const head = git(root, ["rev-parse", "--verify", "HEAD^{commit}"]).trim();
  const target = git(root, [
    "rev-parse",
    "--verify",
    `${targetRef}^{commit}`,
  ]).trim();
  const bases = git(root, ["merge-base", "--all", head, target])
    .trim()
    .split("\n");
  if (bases.length !== 1)
    throw Error("Multiple merge bases require explicit integration analysis.");
  const base = bases[0];
  const ours = tree(root, head);
  const before = tree(root, base);
  const upstream = tree(root, target);
  const paths = new Set([...Object.keys(ours), ...Object.keys(before)]);
  const requiredTests = new Set(
    regression.suites.flatMap((suite) => [
      ...suite.testFiles,
      `${suite.packagePath}/package.json`,
    ]),
  );
  if (regression.suites.length > 0) {
    for (const file of [
      "package.json",
      "turbo.json",
      "vitest.shared.ts",
      "scripts/dev-node",
      "scripts/check-fork-fixes.mjs",
      "scripts/check-fork-delta-coverage.mjs",
      "scripts/fork-sync-state.mjs",
    ])
      requiredTests.add(file);
    for (const file of Object.keys(ours)) {
      if (/(^|\/)vitest[^/]*\.[cm]?[jt]s$/.test(file)) requiredTests.add(file);
    }
  }
  const entries = [...paths]
    .filter((path) => ours[path] !== before[path] || requiredTests.has(path))
    .sort()
    .map((path) => ({
      path,
      ours: ours[path] ?? null,
      upstream: upstream[path] ?? null,
    }));
  const state = {
    version: 1,
    head,
    target,
    base,
    createdAt: new Date().toISOString(),
    entries,
    regression,
    reviews: [],
    capabilities: workflow.capabilities,
    requiredChecks: workflow.requiredChecks,
    capabilityReviews: [],
    checks: [],
  };
  git(root, ["update-ref", `refs/roc-fork-sync/baselines/${head}`, head]);
  git(root, ["update-ref", `refs/roc-fork-sync/targets/${target}`, target]);
  const file = statePath(root);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(state, null, 2) + "\n", {
    mode: 0o600,
    flag: "wx",
  });
  return state;
}

export function preservationChanges(state, current) {
  return state.entries
    .filter((entry) => entry.ours !== (current[entry.path] ?? null))
    .map((entry) => {
      const after = current[entry.path] ?? null;
      const review = state.reviews.find(
        (item) => item.path === entry.path && item.after === after,
      );
      return {
        path: entry.path,
        before: entry.ours,
        after,
        kind:
          after === null
            ? "deleted"
            : after === entry.upstream
              ? "replaced-by-upstream"
              : "changed",
        reviewed: Boolean(review),
      };
    });
}

function candidateTree(root, state) {
  if (git(root, ["ls-files", "--unmerged", "-z"]))
    throw Error("Resolve and stage all merge conflicts before verification.");
  if (
    git(root, ["diff", "--name-only", "-z"]) ||
    git(root, ["ls-files", "--others", "--exclude-standard", "-z"])
  )
    throw Error(
      "Stage all candidate changes before verification; unstaged or untracked changes cannot be certified.",
    );
  const head = git(root, ["rev-parse", "HEAD"]).trim();
  const mergeHead = spawnSync("git", ["rev-parse", "--verify", "MERGE_HEAD"], {
    cwd: root,
    encoding: "utf8",
  });
  if (mergeHead.status === 0) {
    if (mergeHead.stdout.trim() !== state.target || head !== state.head)
      throw Error(
        "Candidate merge does not match the pinned baseline and target.",
      );
  } else {
    for (const ancestor of [state.head, state.target]) {
      if (
        spawnSync("git", ["merge-base", "--is-ancestor", ancestor, head], {
          cwd: root,
        }).status !== 0
      )
        throw Error(
          "Candidate HEAD does not contain both the pinned baseline and target.",
        );
    }
  }
  const oid = git(root, ["write-tree"]).trim();
  return { oid, files: tree(root, oid) };
}

export function inspectForkSync(root) {
  const state = loadForkSync(root);
  const current = candidateTree(root, state);
  return {
    state,
    tree: current.oid,
    changes: preservationChanges(state, current.files),
  };
}

export function reviewForkSyncPath(root, path, reason, evidence) {
  if (!reason?.trim() || !evidence?.trim())
    throw Error(
      "A preservation review requires a reason and concrete test or inspection evidence.",
    );
  const result = inspectForkSync(root);
  const change = result.changes.find((item) => item.path === path);
  if (!change) throw Error(`No changed baseline path to review: ${path}`);
  const state = result.state;
  state.reviews = state.reviews.filter((item) => item.path !== path);
  state.reviews.push({
    path,
    after: change.after,
    reason,
    evidence,
    at: new Date().toISOString(),
  });
  delete state.verifiedTree;
  save(root, state);
  return change;
}

export function reviewForkCapability(root, id, decision, reason, evidence) {
  const result = inspectForkSync(root);
  if (!result.state.capabilities?.some((entry) => entry.id === id))
    throw Error(`Unknown baseline capability: ${id}`);
  if (
    !CAPABILITY_DECISIONS.includes(decision) ||
    !reason?.trim() ||
    !evidence?.trim()
  )
    throw Error(
      "Capability review needs a decision, reason and behavior evidence",
    );
  result.state.capabilityReviews = (
    result.state.capabilityReviews ?? []
  ).filter((entry) => entry.id !== id);
  result.state.capabilityReviews.push({
    id,
    decision,
    reason,
    evidence,
    tree: result.tree,
  });
  delete result.state.verifiedTree;
  save(root, result.state);
}

export function replaceForkTests(root, items) {
  const result = inspectForkSync(root);
  if (!Array.isArray(items))
    throw Error("Test replacement file must contain an array");
  for (const item of items)
    if (item.suite) {
      const path = item.suite.packagePath;
      if (
        typeof path !== "string" ||
        path.startsWith("/") ||
        path.split("/").includes("..")
      )
        throw Error("Replacement package must be repository-relative");
      const pkg = JSON.parse(
        readFileSync(resolve(root, path, "package.json"), "utf8"),
      );
      if (
        pkg.name !== item.suite.packageName ||
        !pkg.scripts?.test?.includes("vitest")
      )
        throw Error(
          "Replacement package must have a matching name and Vitest test command",
        );
      item.suite = { packageName: pkg.name, packagePath: path };
    }
  result.state.testReplacements = { tree: result.tree, items };
  resolveRegression(result.state, result.tree);
  delete result.state.verifiedTree;
  save(root, result.state);
}

export function recordForkCheck(root, id, evidencePath) {
  const result = inspectForkSync(root);
  if (!result.state.requiredChecks?.includes(id))
    throw Error(`Unknown required check: ${id}`);
  const raw = readFileSync(resolve(root, evidencePath), "utf8");
  const report = JSON.parse(raw);
  if (
    report.status !== "passed" ||
    report.checkId !== id ||
    report.candidateTree !== result.tree ||
    typeof report.evidence !== "string" ||
    !report.evidence.trim()
  )
    throw Error(
      "Check evidence must pass, identify the check and current candidate tree, and describe its evidence",
    );
  if (id === "bb-full") verifyFullReport(root, report);
  else {
    if (
      report.kind !== "agent-review" ||
      !report.conclusion?.trim() ||
      !Array.isArray(report.artifacts) ||
      !report.artifacts.length
    )
      throw Error(
        "Behavior checks need an explicit Agent review, conclusion and existing evidence artifacts",
      );
    report.artifacts = report.artifacts.map((artifact) => {
      if (typeof artifact.path !== "string")
        throw Error("Missing behavior evidence path");
      const content = readFileSync(resolve(root, artifact.path));
      if (!content.length) throw Error("Empty behavior evidence artifact");
      return {
        path: artifact.path,
        sha256: createHash("sha256").update(content).digest("hex"),
        bytes: content.length,
      };
    });
  }
  result.state.checks = (result.state.checks ?? []).filter(
    (check) => check.id !== id,
  );
  result.state.checks.push({
    id,
    tree: result.tree,
    report,
    sha256: createHash("sha256").update(raw).digest("hex"),
  });
  delete result.state.verifiedTree;
  save(root, result.state);
}

export function requireWorkflowComplete(state, tree) {
  const pending = pendingCapabilities(state, tree);
  if (pending.length)
    throw Error(
      `Capabilities need current behavior dispositions (--review-capability): ${pending.map((c) => c.id).join(", ")}`,
    );
  const missing = (state.requiredChecks ?? []).filter(
    (id) =>
      !state.checks?.some((check) => check.id === id && check.tree === tree),
  );
  if (missing.length)
    throw Error(
      `Required checks have not passed for this candidate (--record-check): ${missing.join(", ")}`,
    );
}

export function markForkSyncVerified(
  root,
  expectedTree,
  scope = "preservation",
) {
  const result = inspectForkSync(root);
  requireWorkflowComplete(result.state, result.tree);
  if (
    result.tree !== expectedTree ||
    result.changes.some((change) => !change.reviewed)
  )
    throw Error(
      "Candidate changed while verification was running. Review and verify again.",
    );
  result.state.verifiedTree = result.tree;
  result.state.verificationScope = scope;
  result.state.verifiedAt = new Date().toISOString();
  save(root, result.state);
}

export function finishForkSync(root) {
  const result = inspectForkSync(root);
  requireWorkflowComplete(result.state, result.tree);
  if (result.state.verifiedTree !== result.tree)
    throw Error("This candidate tree has not passed verification.");
  if (
    result.state.regression.suites.length > 0 &&
    result.state.verificationScope !== "preservation-and-regression"
  )
    throw Error("The bb candidate still requires its frozen regression gate.");
  if (
    spawnSync("git", ["rev-parse", "--verify", "MERGE_HEAD"], {
      cwd: root,
      stdio: "ignore",
    }).status === 0
  )
    throw Error(
      "Commit the verified candidate before finishing the sync record.",
    );
  if (git(root, ["status", "--porcelain"]).trim())
    throw Error("Finish requires a clean committed candidate.");
  const file = statePath(root);
  const finished = resolve(
    dirname(file),
    `${result.state.head}-${result.state.target}.json`,
  );
  if (existsSync(finished))
    throw Error(
      "A completed record for this baseline and target already exists.",
    );
  renameSync(file, finished);
  return finished;
}

export function discardForkSync(root) {
  const state = loadForkSync(root);
  if (
    git(root, ["rev-parse", "HEAD"]).trim() !== state.head ||
    git(root, ["status", "--porcelain"]).trim()
  )
    throw Error(
      "Restore the original clean baseline with git merge --abort before discarding its record.",
    );
  if (
    spawnSync("git", ["rev-parse", "--verify", "MERGE_HEAD"], {
      cwd: root,
      stdio: "ignore",
    }).status === 0
  )
    throw Error("Run git merge --abort before discarding its record.");
  const file = statePath(root);
  renameSync(file, `${file}.aborted-${Date.now()}`);
}
