#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { FORK_FIX_SUITES, requireForkFixesGate } from "./check-fork-fixes.mjs";
import { loadCapabilities, resolveRegression } from "./fork-capabilities.mjs";
import {
  beginForkSync,
  inspectForkSync,
  reviewForkSyncPath,
  markForkSyncVerified,
  finishForkSync,
  discardForkSync,
  reviewForkCapability,
  replaceForkTests,
  recordForkCheck,
  requireWorkflowComplete,
} from "./fork-sync-state.mjs";

export const FORK_DELTA_DIR = join("docs", "fork-delta");
export const OFFICIAL_REMOTE = "bb-official";
export const OFFICIAL_REF = "bb-official/main";
export const SCAN_PREFIXES = [
  "apps",
  "packages",
  "plugins",
  "scripts",
  "engines",
  "tests",
  "patches",
];
export const ROOT_CONTRACT_FILES = new Set([
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "turbo.json",
  "vitest.config.ts",
  "vitest.shared.ts",
  "tsconfig.json",
  "AGENTS.md",
  ".codex/hooks.json",
]);
export const ALLOWLIST_BASENAMES = new Set();
export const ALLOWLIST_SEGMENTS = new Set([
  "node_modules",
  "dist",
  "generated",
  "bundled-types",
  ".turbo",
]);
export const ALLOWLIST_SUFFIXES = [".map", ".png", ".icns"];
export const FORK_OWNED_PREFIXES = [
  join("plugins", "chat-tree"),
  join("recycle-bin"),
];

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = dirname(SCRIPT_DIR);

export function splitTopLevel(input, delimiter = ",") {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") depth -= 1;
    else if (ch === delimiter && depth === 0) {
      parts.push(input.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(input.slice(start));
  return parts.map((part) => part.trim()).filter((part) => part.length > 0);
}

export function expandBraces(input) {
  const start = input.indexOf("{");
  if (start === -1) return [input];
  let depth = 0;
  let end = -1;
  for (let i = start; i < input.length; i += 1) {
    if (input[i] === "{") depth += 1;
    else if (input[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end === -1) return [input];
  const inner = input.slice(start + 1, end);
  const prefix = input.slice(0, start);
  const suffix = input.slice(end + 1);
  return splitTopLevel(inner).flatMap((part) =>
    expandBraces(`${prefix}${part}${suffix}`),
  );
}

const REPO_PATH_PREFIXES = [
  "apps/",
  "packages/",
  "plugins/",
  "scripts/",
  "engines/",
  "docs/",
  "plans/",
  "recycle-bin/",
  ".agents/",
  ".github/",
  ".codex/",
  "tests/",
  "patches/",
  ...ROOT_CONTRACT_FILES,
  "START_HERE.md",
];

function looksLikeRepoPath(value) {
  if (value.includes("://")) return false;
  return REPO_PATH_PREFIXES.some(
    (prefix) => value === prefix || value.startsWith(prefix),
  );
}

export function parseOwningFilePatterns(markdown) {
  const patterns = [];
  const lineRe = /^\s*- \*\*Owning files:\*\*\s*(.*)$/gm;
  for (const match of markdown.matchAll(lineRe)) {
    const body = match[1];
    const ticks = [...body.matchAll(/`([^`]+)`/g)].map((item) =>
      item[1].trim(),
    );
    for (const tick of ticks) {
      if (!looksLikeRepoPath(tick)) continue;
      for (const expanded of expandBraces(tick)) {
        const trimmed = expanded.trim();
        if (trimmed.length === 0 || !looksLikeRepoPath(trimmed)) continue;
        if (trimmed.endsWith(".ts*")) {
          const stem = trimmed.slice(0, -4);
          patterns.push(`${stem}.ts`, `${stem}.tsx`);
          continue;
        }
        patterns.push(trimmed);
      }
    }
  }
  return [...new Set(patterns)];
}

export function readForkDeltaPatterns(root) {
  const dir = join(root, FORK_DELTA_DIR);
  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".md"))
    .sort();
  const patterns = [];
  for (const name of files) {
    const markdown = readFileSync(join(dir, name), "utf8");
    patterns.push(...parseOwningFilePatterns(markdown));
  }
  return [...new Set(patterns)];
}

function globToRegExp(pattern) {
  let source = "^";
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === "*" && pattern[i + 1] === "*") {
      const next = pattern[i + 2];
      if (next === "/") {
        source += "(?:.*\\/)?";
        i += 2;
      } else {
        source += ".*";
        i += 1;
      }
      continue;
    }
    if (ch === "*") {
      source += "[^/]*";
      continue;
    }
    if (ch === "?") {
      source += "[^/]";
      continue;
    }
    if ("\\^$+()[]{}|.".includes(ch)) source += `\\${ch}`;
    else source += ch;
  }
  source += "$";
  return new RegExp(source);
}

function posix(file) {
  return file.split(sep).join("/");
}

export function patternMatchesFile(pattern, file) {
  const claimed = posix(pattern);
  const path = posix(file);
  if (claimed.endsWith("/**")) {
    const prefix = claimed.slice(0, -3);
    return path === prefix || path.startsWith(`${prefix}/`);
  }
  if (claimed.endsWith("/")) {
    return path.startsWith(claimed);
  }
  if (claimed.includes("*") || claimed.includes("?")) {
    return globToRegExp(claimed).test(path);
  }
  if (path === claimed) return true;
  if (
    claimed.replace(/\.tsx?$/, "") === path.replace(/\.tsx?$/, "") &&
    /\.tsx?$/.test(claimed) &&
    /\.tsx?$/.test(path)
  ) {
    return true;
  }
  if (!claimed.includes(".") && path.startsWith(`${claimed}/`)) return true;
  return false;
}

export function sidecarFiles(file) {
  const path = posix(file);
  const withoutExt = path.replace(/\.[^.]+$/, "");
  return [
    `${withoutExt}.test.ts`,
    `${withoutExt}.test.tsx`,
    `${withoutExt}.test.mjs`,
    `${withoutExt}.test.js`,
    `${withoutExt}.stories.tsx`,
    `${withoutExt}.stories.ts`,
  ];
}

export function isAllowlisted(file) {
  const path = posix(file);
  const parts = path.split("/");
  const base = parts[parts.length - 1] ?? "";
  if (ALLOWLIST_BASENAMES.has(base)) return true;
  if (parts.some((part) => ALLOWLIST_SEGMENTS.has(part))) return true;
  return ALLOWLIST_SUFFIXES.some((suffix) => path.endsWith(suffix));
}

export function isScanned(file) {
  const path = posix(file);
  return (
    ROOT_CONTRACT_FILES.has(path) ||
    SCAN_PREFIXES.some(
      (prefix) => path === prefix || path.startsWith(`${prefix}/`),
    )
  );
}

export function isForkOwned(file) {
  const path = posix(file);
  return FORK_OWNED_PREFIXES.some(
    (prefix) => path === posix(prefix) || path.startsWith(`${posix(prefix)}/`),
  );
}

function claimedSet(patterns) {
  return {
    matches(file) {
      if (patterns.some((pattern) => patternMatchesFile(pattern, file))) {
        return true;
      }
      return patterns.some((pattern) =>
        sidecarFiles(pattern).some((sidecar) => sidecar === posix(file)),
      );
    },
  };
}

export function listRepoFiles(root, prefixes = SCAN_PREFIXES) {
  const files = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const abs = join(dir, entry.name);
      const rel = posix(relative(root, abs));
      if (entry.isDirectory()) {
        if (ALLOWLIST_SEGMENTS.has(entry.name) || entry.name.startsWith(".")) {
          continue;
        }
        walk(abs);
        continue;
      }
      if (entry.isFile()) files.push(rel);
    }
  };
  for (const prefix of prefixes) {
    const abs = join(root, prefix);
    if (existsSync(abs) && statSync(abs).isDirectory()) walk(abs);
  }
  return files;
}

export function checkCoverage(args) {
  const patterns = args.patterns;
  const claimed = claimedSet(patterns);
  const deltaFiles = args.deltaFiles.filter(
    (file) => isScanned(file) && !isAllowlisted(file),
  );
  const uncovered = deltaFiles.filter((file) => !claimed.matches(file));
  const missingPatterns = [];
  const widePatterns = [];
  const repoFiles = args.repoFiles ?? [];
  const deltaSet = new Set(deltaFiles.map((file) => posix(file)));
  for (const pattern of patterns) {
    if (pattern.startsWith("external ") || pattern.includes("://")) continue;
    if (!isScanned(pattern.replace(/\/\*\*$/, "").replace(/\/$/, ""))) continue;
    const matches = repoFiles.filter((file) =>
      patternMatchesFile(pattern, file),
    );
    const deltaMatches = deltaFiles.filter((file) =>
      patternMatchesFile(pattern, file),
    );
    const existsAsFile = args.repoHas?.(pattern) === true || matches.length > 0;
    if (
      !existsAsFile &&
      !pattern.includes("*") &&
      !pattern.endsWith("/") &&
      !deltaSet.has(posix(pattern))
    ) {
      missingPatterns.push(pattern);
    }
    if (
      deltaMatches.length > 80 &&
      !FORK_OWNED_PREFIXES.some((prefix) =>
        posix(pattern).startsWith(posix(prefix)),
      )
    ) {
      widePatterns.push({ pattern, count: deltaMatches.length });
    }
  }
  return { uncovered, missingPatterns, widePatterns, deltaFiles };
}

function git(root, gitArgs, options = {}) {
  return execFileSync("git", gitArgs, {
    cwd: root,
    encoding: "utf8",
    stdio: options.stdio ?? ["ignore", "pipe", "pipe"],
  });
}

export function listDeltaFiles(root, officialRef = OFFICIAL_REF) {
  const committed = git(root, [
    "diff",
    "--name-only",
    "-z",
    "--no-renames",
    `${officialRef}...HEAD`,
  ]);
  const working = git(root, [
    "diff",
    "--name-only",
    "-z",
    "--no-renames",
    "HEAD",
  ]);
  const untracked = git(root, [
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
  ]);
  return [
    ...new Set(
      [committed, working, untracked].flatMap((output) =>
        output.split("\0").filter(Boolean),
      ),
    ),
  ];
}

function ensureOfficialRef(root, ref = OFFICIAL_REF) {
  try {
    return git(root, ["rev-parse", "--verify", `${ref}^{commit}`]).trim();
  } catch {
    throw Error(
      `Missing upstream commit ${ref}; explicitly fetch the intended remote before checking. This check never fetches or changes remotes.`,
    );
  }
}

function printReport(result) {
  const lines = [];
  if (result.uncovered.length > 0) {
    lines.push(
      `Uncovered fork files (${result.uncovered.length}). These paths changed on this branch since the merge-base with ${OFFICIAL_REF}. They are not official-only files. Add them to an Owning files entry under docs/fork-delta/, then re-run:`,
    );
    for (const file of result.uncovered.sort()) lines.push(`  ${file}`);
  }
  if (result.missingPatterns.length > 0) {
    lines.push(
      `Owning files paths that do not exist (${result.missingPatterns.length}):`,
    );
    for (const pattern of result.missingPatterns.sort()) {
      lines.push(`  ${pattern}`);
    }
  }
  if (result.widePatterns.length > 0) {
    lines.push(
      `Owning files patterns that are too wide (${result.widePatterns.length}). Split them so a new file cannot hide under an unrelated capability:`,
    );
    for (const item of result.widePatterns.sort((a, b) =>
      a.pattern.localeCompare(b.pattern),
    )) {
      lines.push(`  ${item.pattern} (${item.count} files)`);
    }
  }
  if (lines.length === 0) {
    return "fork-delta coverage ok\n";
  }
  lines.push(
    "",
    "After updating docs/fork-delta, run: node scripts/check-fork-delta-coverage.mjs",
    "When this prints 'fork-delta coverage ok', merge with: node scripts/check-fork-delta-coverage.mjs --merge",
  );
  return `${lines.join("\n")}\n`;
}

export function runCoverage(root, officialRef = OFFICIAL_REF, candidateTree) {
  const target = ensureOfficialRef(root, officialRef);
  const repoFiles = listRepoFiles(root);
  const repoSet = new Set(repoFiles);
  const result = checkCoverage({
    patterns: readForkDeltaPatterns(root),
    deltaFiles: candidateTree
      ? git(root, [
          "diff",
          "--name-only",
          "-z",
          "--no-renames",
          target,
          candidateTree,
        ])
          .split("\0")
          .filter(Boolean)
      : listDeltaFiles(root, target),
    repoFiles,
    repoHas: (pattern) =>
      repoSet.has(posix(pattern)) || existsSync(join(root, pattern)),
  });
  return result;
}

export function verifyForkSync(
  root,
  { preservationOnly = false, runGate = requireForkFixesGate } = {},
) {
  const inspection = inspectForkSync(root);
  const pending = inspection.changes.filter((change) => !change.reviewed);
  if (pending.length > 0)
    throw Error(
      `Fork baseline paths changed (${pending.length}). Review the actual behavior and record each path with --review-file, --reason and --evidence:\n${pending.map((change) => `  ${change.kind}: ${change.path}`).join("\n")}`,
    );
  if (!preservationOnly) {
    if (inspection.state.regression.suites.length === 0)
      throw Error(
        "This baseline has no bb regression inventory; use the owning Engine gates and --verify-preservation.",
      );
    const coverage = runCoverage(
      root,
      inspection.state.target,
      inspection.tree,
    );
    if (coverageFailed(coverage)) throw Error(printReport(coverage));
    const regression = resolveRegression(inspection.state, inspection.tree);
    requireWorkflowComplete(inspection.state, inspection.tree);
    runGate(root, {
      suites: regression.suites,
      expectedAssertions: regression.assertions,
    });
  }
  markForkSyncVerified(
    root,
    inspection.tree,
    preservationOnly ? "preservation" : "preservation-and-regression",
  );
  return inspection;
}

export function mergeOfficial(root, target, dependencies = {}) {
  const branch = git(root, ["branch", "--show-current"]).trim();
  if (!branch || ["main", "master"].includes(branch))
    throw Error(
      "Create an integration branch before --merge; never merge directly into the product main branch.",
    );
  if (git(root, ["status", "--porcelain"]).trim())
    throw Error("Working tree is not clean. Commit or stash before merging.");
  const runGate = dependencies.runGate ?? requireForkFixesGate;
  const baseline = runGate(root);
  const state = beginForkSync(
    root,
    target,
    {
      suites: FORK_FIX_SUITES,
      assertions: baseline.assertions,
    },
    dependencies.workflow ?? {
      capabilities: loadCapabilities(root),
      requiredChecks: [
        "bb-full",
        "bb-desktop-mac",
        "bb-host-uts",
        "upstream-adoption",
      ],
    },
  );
  const merge =
    dependencies.merge ??
    ((oid) =>
      execFileSync("git", ["merge", "--no-commit", "--no-ff", oid], {
        cwd: root,
        stdio: "inherit",
      }));
  try {
    merge(state.target);
  } catch (error) {
    throw Error(
      `Candidate merge stopped; baseline and target are retained. Resolve and stage conflicts, then run --verify-merge. ${error.message}`,
    );
  }
  verifyForkSync(root, { runGate });
  process.stdout.write(
    "Candidate verified but not committed. Commit it, then run --finish-sync.\n",
  );
}

function coverageFailed(result) {
  return (
    result.uncovered.length > 0 ||
    result.missingPatterns.length > 0 ||
    result.widePatterns.length > 0
  );
}

function main(argv, defaultRoot = DEFAULT_ROOT) {
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(
      [
        "Usage:",
        "  node scripts/check-fork-delta-coverage.mjs",
        "  node scripts/check-fork-delta-coverage.mjs --merge",
        "  node scripts/check-fork-delta-coverage.mjs --verify-merge",
        "  node scripts/check-fork-delta-coverage.mjs --review-file <path> --reason <why behavior remains> --evidence <test or inspection evidence>",
        "  node scripts/check-fork-delta-coverage.mjs --status",
        "  node scripts/check-fork-delta-coverage.mjs --review-capability <id> --decision <retained|reimplemented|upstream|obsolete|unresolved> --reason <why> --evidence <behavior evidence>",
        "  node scripts/check-fork-delta-coverage.mjs --replace-tests <JSON array file>",
        "  node scripts/check-fork-delta-coverage.mjs --record-check <id> --evidence <JSON report file>",
        "  node scripts/check-fork-delta-coverage.mjs --finish-sync | --discard-baseline",
        "  node scripts/check-fork-delta-coverage.mjs --capture-baseline --repo <Engine checkout> --upstream <official/main>",
        "  node scripts/check-fork-delta-coverage.mjs --verify-preservation --repo <Engine checkout>",
        "",
        "Scans committed fork paths plus staged, unstaged and untracked source changes. Renames include both paths.",
        "Official-only new files do not appear. A path claim is ownership, not proof that behavior survives.",
        "Fetch explicitly first. --merge pins that exact upstream commit, saves all fork paths and test identities,",
        "and leaves an uncommitted candidate; conflicts and changed fork files require review before verification.",
        "--verify-preservation checks file review only; it never replaces Engine behavior gates.",
        "No Stop hook or implicit fetch is installed.",
        "",
      ].join("\n"),
    );
    return 0;
  }
  const values = new Map();
  const modes = new Set([
    "--merge",
    "--verify-merge",
    "--capture-baseline",
    "--verify-preservation",
    "--review-file",
    "--finish-sync",
    "--discard-baseline",
    "--status",
    "--review-capability",
    "--replace-tests",
    "--record-check",
  ]);
  let mode;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (modes.has(arg)) {
      if (mode) throw Error("Choose one sync operation");
      mode = arg;
    }
    if (
      [
        "--repo",
        "--upstream",
        "--reason",
        "--evidence",
        "--review-file",
        "--review-capability",
        "--decision",
        "--replace-tests",
        "--record-check",
      ].includes(arg)
    ) {
      const value = argv[++index];
      if (!value || value.startsWith("--") || values.has(arg))
        throw Error(`Missing or repeated value for ${arg}`);
      values.set(arg, value);
    } else if (!modes.has(arg)) throw Error(`Unknown argument: ${arg}`);
  }
  if (
    (values.has("--reason") || values.has("--evidence")) &&
    !["--review-file", "--review-capability", "--record-check"].includes(mode)
  )
    throw Error("--reason and --evidence require a review or check operation");
  if (values.has("--decision") && mode !== "--review-capability")
    throw Error("--decision requires --review-capability");
  if (values.has("--upstream") && mode !== "--capture-baseline")
    throw Error("--upstream is only accepted with --capture-baseline");
  const root = resolve(values.get("--repo") ?? defaultRoot);
  if (
    values.has("--repo") &&
    ![
      "--capture-baseline",
      "--verify-preservation",
      "--review-file",
      "--finish-sync",
      "--discard-baseline",
      "--status",
      "--review-capability",
      "--replace-tests",
      "--record-check",
    ].includes(mode)
  )
    throw Error(
      "--repo is only supported by preservation operations, not the bb gate",
    );
  if (mode === "--capture-baseline") {
    const upstream = values.get("--upstream");
    if (!upstream) throw Error("--capture-baseline requires --upstream");
    const state = beginForkSync(
      root,
      upstream,
      { suites: [], assertions: [] },
      {
        capabilities: loadCapabilities(defaultRoot).filter((entry) =>
          entry.source.endsWith("provider-engine-and-runtime.md"),
        ),
        requiredChecks: [
          "engine-tests",
          "engine-build-mac",
          "engine-build-uts",
          "engine-gate-mac",
          "engine-gate-uts",
          "upstream-adoption",
        ],
      },
    );
    process.stdout.write(
      JSON.stringify({
        baseline: state.head,
        target: state.target,
        paths: state.entries.length,
      }) + "\n",
    );
    return 0;
  }
  if (mode === "--status") {
    process.stdout.write(JSON.stringify(inspectForkSync(root), null, 2) + "\n");
    return 0;
  }
  if (mode === "--review-capability") {
    reviewForkCapability(
      root,
      values.get(mode),
      values.get("--decision"),
      values.get("--reason"),
      values.get("--evidence"),
    );
    return 0;
  }
  if (mode === "--replace-tests") {
    replaceForkTests(
      root,
      JSON.parse(readFileSync(resolve(values.get(mode)), "utf8")),
    );
    return 0;
  }
  if (mode === "--record-check") {
    recordForkCheck(root, values.get(mode), values.get("--evidence"));
    return 0;
  }
  if (mode === "--review-file") {
    reviewForkSyncPath(
      root,
      values.get("--review-file"),
      values.get("--reason"),
      values.get("--evidence"),
    );
    process.stdout.write(
      "Review saved for the current candidate file identity. Run verification after all reviews.\n",
    );
    return 0;
  }
  if (mode === "--finish-sync") {
    process.stdout.write(`Sync evidence retained at ${finishForkSync(root)}\n`);
    return 0;
  }
  if (mode === "--discard-baseline") {
    discardForkSync(root);
    return 0;
  }
  if (mode === "--verify-merge" || mode === "--verify-preservation") {
    verifyForkSync(root, {
      preservationOnly: mode === "--verify-preservation",
    });
    process.stdout.write(
      mode === "--verify-preservation"
        ? "File preservation reviews verified; Engine behavior gates remain required.\n"
        : "Candidate and baseline regression tests verified. Commit, then --finish-sync.\n",
    );
    return 0;
  }
  const target = ensureOfficialRef(root);
  loadCapabilities(root);
  const result = runCoverage(root, target);
  const report = printReport(result);
  if (coverageFailed(result)) {
    process.stderr.write(report);
    return 1;
  }
  process.stdout.write(report);
  if (mode === "--merge") mergeOfficial(root, target);
  return 0;
}

const invoked = fileURLToPath(import.meta.url);
if (process.argv[1] && invoked === resolve(process.argv[1])) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : error}\n`);
    process.exitCode = 2;
  }
}
