#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readForkTestEvidence } from "./check-fork-fixes.mjs";
import { loadCapabilities } from "./fork-capabilities.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
export const TIERS = ["static", "module", "boundary", "sync"];
const CONTRACT =
  /^(?:packages\/(?:domain|db|.*contract|plugin-sdk|provider-bridge-protocol|agent-runtime)\/|apps\/(?:server|host-daemon|desktop)\/|plugins\/provider-[^/]+\/)/;
const GLOBAL =
  /^(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|turbo\.json|vitest[^/]*\.[jt]s|scripts\/(?:build-[^/]+|ensure-native-modules\.mjs|dev-node)|packages\/tsconfig\/)/;
const STATIC = /(?:^recycle-bin\/|\.md$|\.css$|\.(?:png|svg|jpg|ico)$)/;
const ENGINE_BUILD_MANIFEST = /^docs\/(?:GROK_)?ENGINE_BUILD_MANIFEST\.ya?ml$/;
const GATE_EVIDENCE = /^docs\/gates\/evidence\/[^/]+\.json$/;
const ENGINE_MANIFEST_OWNERS = ["@bb/agent-runtime", "@bb/host-daemon"];

function git(root, args) {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 256 * 1024 * 1024,
  });
}

export function changedFiles(root, base = "HEAD") {
  const oid = git(root, ["rev-parse", "--verify", `${base}^{commit}`]).trim();
  return [
    ...new Set(
      [
        ...git(root, ["diff", "--no-renames", "--name-only", "-z", oid]).split(
          "\0",
        ),
        ...git(root, [
          "ls-files",
          "--others",
          "--exclude-standard",
          "-z",
        ]).split("\0"),
      ].filter(Boolean),
    ),
  ].sort();
}

export function sourceIdentity(root) {
  const hash = createHash("sha256");
  hash.update(git(root, ["rev-parse", "HEAD"]));
  hash.update(git(root, ["diff", "--binary", "HEAD"]));
  for (const file of git(root, [
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
  ])
    .split("\0")
    .filter(Boolean)
    .sort()) {
    const path = resolve(root, file);
    hash.update(file + "\0");
    hash.update(
      lstatSync(path).isSymbolicLink()
        ? readlinkSync(path)
        : readFileSync(path),
    );
    hash.update("\0");
  }
  return hash.digest("hex");
}

export function discoverPackages(root) {
  const workspace = readFileSync(join(root, "pnpm-workspace.yaml"), "utf8");
  const patterns = [
    ...workspace.matchAll(/^\s+-\s+["']?([^"'\s#]+)["']?\s*(?:#.*)?$/gm),
  ].map((m) => m[1]);
  if (!patterns.length) throw Error("No pnpm workspace packages found");
  const folders = patterns.flatMap((pattern) => {
    if (!pattern.endsWith("/*") || /[*!{}]/.test(pattern.slice(0, -2)))
      throw Error(`Review unsupported workspace pattern: ${pattern}`);
    const parent = pattern.slice(0, -2);
    return readdirSync(join(root, parent), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `${parent}/${entry.name}`);
  });
  return folders
    .filter((folder) => existsSync(join(root, folder, "package.json")))
    .map((folder) => {
      const pkg = JSON.parse(
        readFileSync(join(root, folder, "package.json"), "utf8"),
      );
      return {
        name: pkg.name,
        path: folder,
        scripts: pkg.scripts ?? {},
        dependencies: Object.keys({
          ...pkg.dependencies,
          ...pkg.devDependencies,
          ...pkg.optionalDependencies,
          ...pkg.peerDependencies,
        }),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function planVerification({
  files,
  packages,
  tier,
  include = [],
  tests = [],
  reason = "",
}) {
  if (tier && !TIERS.includes(tier))
    throw Error(`Unknown verification tier: ${tier}`);
  if (include.length && !reason.trim())
    throw Error("Additional impact packages need a reason");
  const direct = new Set();
  const unknown = [];
  const engineManifestChanged = files.some((file) =>
    ENGINE_BUILD_MANIFEST.test(file),
  );
  const gateEvidenceChanged = files.some((file) => GATE_EVIDENCE.test(file));
  let minimum = files.every(
    (file) => STATIC.test(file) || GATE_EVIDENCE.test(file),
  )
    ? "static"
    : "module";
  const global = files.some((file) => GLOBAL.test(file));
  for (const file of files.filter((file) => !STATIC.test(file))) {
    const owner = packages.find((pkg) =>
      file === "plugins/bb-official.json"
        ? pkg.name === "@bb/server"
        : file.startsWith(`${pkg.path}/`),
    );
    if (owner) direct.add(owner.name);
    else if (
      /^(scripts\/|\.codex\/|\.agents\/|\.gitignore$|\.oxfmtrc\.json$)/.test(
        file,
      )
    )
      direct.add("@bb/scripts");
    else if (
      !GLOBAL.test(file) &&
      !GATE_EVIDENCE.test(file) &&
      !ENGINE_BUILD_MANIFEST.test(file)
    )
      unknown.push(file);
  }
  if (engineManifestChanged) {
    for (const name of ENGINE_MANIFEST_OWNERS) {
      if (!packages.some((pkg) => pkg.name === name))
        throw Error(
          `Engine manifest verification owner is unavailable: ${name}`,
        );
      direct.add(name);
    }
    minimum = "boundary";
  }
  for (const name of include) {
    if (!packages.some((pkg) => pkg.name === name))
      throw Error(`Unknown impact package: ${name}`);
    direct.add(name);
  }
  const shared = files.some((file) => {
    if (
      !file.startsWith("packages/") ||
      /(?:\/test\/|\/tests\/|\.test\.)/.test(file)
    )
      return false;
    const owner = packages.find((pkg) => file.startsWith(`${pkg.path}/`));
    return (
      owner && packages.some((pkg) => pkg.dependencies.includes(owner.name))
    );
  });
  if (
    global ||
    direct.size > 1 ||
    shared ||
    files.some((file) => CONTRACT.test(file))
  )
    minimum = "boundary";
  if (include.length && minimum === "static") minimum = "module";
  if (tier && TIERS.indexOf(tier) < TIERS.indexOf(minimum))
    throw Error(
      `Changed paths require at least ${minimum}; cannot select ${tier}`,
    );
  tier = tier ?? minimum;
  const selected = new Set(
    tier === "sync" || global ? packages.map((pkg) => pkg.name) : direct,
  );
  // Declared reverse dependencies are the minimum; semantic links belong in --include and the issue.
  if (tier === "boundary") {
    let size;
    do {
      size = selected.size;
      for (const pkg of packages)
        if (pkg.dependencies.some((name) => selected.has(name)))
          selected.add(pkg.name);
    } while (size !== selected.size);
  }
  if (unknown.length)
    throw Error(
      `Paths have no verification owner; add a rule before running: ${unknown.join(", ")}`,
    );
  const chosen = packages.filter((pkg) => selected.has(pkg.name));
  for (const file of tests)
    if (!chosen.some((pkg) => file.startsWith(`${pkg.path}/`)))
      throw Error(`Focused test outside impact packages: ${file}`);
  if (tests.length && tier !== "module")
    throw Error("Focused test selection is only supported at module tier");
  const obligations = [];
  if (files.some((file) => /\.(css|tsx|svg|png)$/.test(file)))
    obligations.push("rendered-ui");
  if (tier === "boundary") obligations.push("cross-boundary-behavior");
  if (engineManifestChanged) obligations.push("real-engine-host-acceptance");
  if (gateEvidenceChanged)
    obligations.push(
      "gate-evidence-identity",
      "gate-evidence-result",
      "gate-evidence-cleanup",
    );
  if (tier === "sync")
    obligations.push(
      "bb-desktop-mac",
      "bb-host-uts",
      "upstream-adoption",
      "engine-tests-and-gates-mac-uts",
    );
  for (const pkg of chosen)
    if (!pkg.scripts.test && tier !== "static")
      obligations.push(`test-gap:${pkg.name}`);
  return {
    tier,
    minimum,
    files,
    packages: chosen,
    tests,
    impactReason: reason,
    obligations: [...new Set(obligations)],
  };
}

function run(command, args, root, output) {
  const started = Date.now();
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
  writeFileSync(output, (result.stdout ?? "") + (result.stderr ?? ""));
  return {
    command: [command, ...args],
    exitCode: result.status ?? 1,
    elapsedMs: Date.now() - started,
    log: output,
  };
}

/** Executes existing package tasks; it never launches test:integration or real model gates. */
export function executeVerification(root, plan, dependencies = {}) {
  const runner = dependencies.run ?? run;
  const identity = (dependencies.identity ?? sourceIdentity)(root);
  const gitDirectory =
    dependencies.directory ??
    resolve(
      root,
      git(root, ["rev-parse", "--git-path", "roc-validation"]).trim(),
    );
  mkdirSync(gitDirectory, { recursive: true });
  const directory = mkdtempSync(join(gitDirectory, "run-"));
  const report = {
    producer: "roc-verify-workflow/v1",
    status: "running",
    checkId: plan.tier === "sync" ? "bb-full" : `bb-${plan.tier}`,
    sourceIdentity: identity,
    tier: plan.tier,
    impact: {
      files: plan.files,
      packages: plan.packages.map((p) => p.name),
      reason: plan.impactReason,
    },
    obligations: plan.obligations,
    steps: [],
    assertions: [],
    testReports: [],
    evidence: directory,
  };
  const reportPath = join(directory, "result.json");
  const step = (command, args) => {
    const result = runner(
      command,
      args,
      root,
      join(directory, `${report.steps.length}.log`),
    );
    report.steps.push(result);
    writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n");
    if (result.exitCode !== 0)
      throw Error(
        `Verification command failed: ${result.command?.join(" ") ?? command}; ${result.log ?? directory}`,
      );
  };
  try {
    if (!plan.files.length && plan.tier !== "sync")
      throw Error("No changes selected; use --base for a committed change");
    if (plan.tier === "sync" && !dependencies.candidateTree) {
      if (
        git(root, ["diff", "--name-only"]).trim() ||
        git(root, ["ls-files", "--others", "--exclude-standard", "-z"])
      )
        throw Error(
          "Stage the complete candidate before full sync verification",
        );
      report.candidateTree = git(root, ["write-tree"]).trim();
    }
    step("git", ["diff", "--check"]);
    step(process.execPath, ["scripts/check-docs.mjs"]);
    for (const pkg of plan.packages) {
      for (const task of [
        "test",
        "typecheck",
        ...(plan.tier === "sync" ? ["build"] : []),
      ]) {
        if (!pkg.scripts[task]) continue;
        const args = [
          "pnpm",
          "exec",
          "turbo",
          "run",
          task,
          `--filter=${pkg.name}`,
        ];
        const testReport = join(directory, `${report.steps.length}-tests.json`);
        if (task === "test") {
          if (!pkg.scripts.test.includes("vitest"))
            throw Error(`Test reporter adapter required for ${pkg.name}`);
          const targets = plan.tests.filter((file) =>
            file.startsWith(`${pkg.path}/`),
          );
          args.push(
            "--",
            ...targets.map((file) => relative(pkg.path, file)),
            "--reporter=json",
            `--outputFile=${testReport}`,
          );
        }
        process.stderr.write(`Verifying ${pkg.name}: ${task}\n`);
        step("scripts/dev-node", args);
        if (task === "test") {
          const actual = dependencies.readReport
            ? dependencies.readReport(testReport, pkg)
            : JSON.parse(readFileSync(testReport, "utf8"));
          const files = plan.tests.length
            ? plan.tests.filter((file) => file.startsWith(`${pkg.path}/`))
            : [];
          if (!files.length)
            for (const result of actual.testResults ?? []) {
              const file = relative(root, result.name);
              if (!file.startsWith(`${pkg.path}/`))
                throw Error(`Unexpected report file: ${file}`);
              files.push(file);
            }
          if (!files.length) throw Error(`Empty test report: ${pkg.name}`);
          const skippedAssertions = [];
          report.assertions.push(
            ...readForkTestEvidence(
              actual,
              { packageName: pkg.name, testFiles: [...new Set(files)] },
              root,
              {
                allowSkippedFiles: plan.tests.length === 0,
                skippedAssertions,
              },
            ),
          );
          report.testReports.push({
            packageName: pkg.name,
            path: testReport,
            sha256: createHash("sha256")
              .update(JSON.stringify(actual))
              .digest("hex"),
            skippedAssertions,
          });
        }
      }
    }
    if ((dependencies.identity ?? sourceIdentity)(root) !== identity)
      throw Error(
        "Source changed during verification; rerun for the final candidate",
      );
    if (plan.tier === "sync") {
      if (!report.assertions.length)
        throw Error("Full validation cannot pass without tests");
      if (
        !dependencies.candidateTree &&
        git(root, ["diff", "--name-only"]).trim()
      )
        throw Error("Stage the candidate before full sync verification");
      report.candidateTree =
        dependencies.candidateTree ?? git(root, ["write-tree"]).trim();
    }
    report.status = "passed";
    report.completion = plan.obligations.length
      ? "requires-agent-review"
      : "automated-checks-complete";
  } catch (error) {
    report.status = "failed";
    report.error = error.message;
  } finally {
    writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n");
  }
  return { ...report, reportPath };
}

export function verifyFullReport(root, report) {
  if (
    report.producer !== "roc-verify-workflow/v1" ||
    report.tier !== "sync" ||
    report.status !== "passed" ||
    report.sourceIdentity !== sourceIdentity(root) ||
    !Array.isArray(report.steps) ||
    !report.steps.length ||
    report.steps.some((step) => step.exitCode !== 0) ||
    !Array.isArray(report.testReports) ||
    !report.testReports.length
  )
    throw Error(
      "bb-full requires the current complete verify-workflow run report, not a review assertion",
    );
  const packages = discoverPackages(root);
  if (
    JSON.stringify([...report.impact.packages].sort()) !==
    JSON.stringify(packages.map((pkg) => pkg.name).sort())
  )
    throw Error(
      "Full report does not cover the current workspace package inventory",
    );
  for (const pkg of packages)
    for (const task of ["test", "typecheck", "build"]) {
      if (!pkg.scripts[task]) continue;
      const command = [
        "scripts/dev-node",
        "pnpm",
        "exec",
        "turbo",
        "run",
        task,
        `--filter=${pkg.name}`,
      ];
      const step = report.steps.find(
        (step) =>
          JSON.stringify(step.command?.slice(0, command.length)) ===
          JSON.stringify(command),
      );
      if (!step || !existsSync(step.log))
        throw Error(`Missing full-run command/log: ${pkg.name} ${task}`);
      if (task === "test") {
        const artifact = report.testReports.find(
          (artifact) => artifact.packageName === pkg.name,
        );
        if (!artifact) throw Error(`Missing full test report: ${pkg.name}`);
        const actual = JSON.parse(readFileSync(artifact.path, "utf8"));
        if (
          createHash("sha256").update(JSON.stringify(actual)).digest("hex") !==
          artifact.sha256
        )
          throw Error(`Changed test evidence: ${pkg.name}`);
        const files = [
          ...new Set(
            (actual.testResults ?? []).map((r) => relative(root, r.name)),
          ),
        ];
        if (
          !files.length ||
          files.some((file) => !file.startsWith(`${pkg.path}/`))
        )
          throw Error(`Invalid full test inventory: ${pkg.name}`);
        const skippedAssertions = [];
        readForkTestEvidence(
          actual,
          { packageName: pkg.name, testFiles: files },
          root,
          { allowSkippedFiles: true, skippedAssertions },
        );
        if (
          !Array.isArray(artifact.skippedAssertions) ||
          JSON.stringify(artifact.skippedAssertions) !==
            JSON.stringify(skippedAssertions)
        )
          throw Error(`Changed skipped test evidence: ${pkg.name}`);
      }
    }
}

function main(argv) {
  const options = { include: [], tests: [] };
  let execute = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--run") {
      execute = true;
      continue;
    }
    if (arg === "--help") {
      process.stdout.write(
        "verify-workflow.mjs [--base <commit>] [--tier static|module|boundary|sync] [--include <package> --reason <impact>] [--test <repo-relative-file>] [--run]\nDefault prints a plan. --run executes local automated tasks and saves a report; listed behavior obligations remain Agent-owned.\n",
      );
      return;
    }
    if (
      !["--base", "--tier", "--include", "--reason", "--test"].includes(arg) ||
      !argv[i + 1] ||
      argv[i + 1].startsWith("--")
    )
      throw Error(`Unknown argument or missing value: ${arg}`);
    const value = argv[++i];
    if (arg === "--include") options.include.push(value);
    else if (arg === "--test") options.tests.push(value);
    else options[arg.slice(2)] = value;
  }
  loadCapabilities(ROOT);
  const plan = planVerification({
    files: changedFiles(ROOT, options.base),
    packages: discoverPackages(ROOT),
    ...options,
  });
  const result = execute ? executeVerification(ROOT, plan) : plan;
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  if (execute && result.status !== "passed") process.exitCode = 1;
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(error.message + "\n");
    process.exitCode = 2;
  }
}
