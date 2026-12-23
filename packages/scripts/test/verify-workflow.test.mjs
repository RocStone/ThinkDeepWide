import {
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it, expect } from "vitest";
import {
  planVerification,
  executeVerification,
  verifyFullReport,
} from "../../../scripts/verify-workflow.mjs";

const packages = [
  {
    name: "@bb/domain",
    path: "packages/domain",
    dependencies: [],
    scripts: { test: "vitest run", typecheck: "tsc", build: "node build" },
  },
  {
    name: "@bb/app",
    path: "apps/app",
    dependencies: ["@bb/domain"],
    scripts: { test: "vitest run", typecheck: "tsc" },
  },
  {
    name: "plugin",
    path: "plugins/example",
    dependencies: ["@bb/app"],
    scripts: { test: "vitest run" },
  },
  {
    name: "@bb/scripts",
    path: "packages/scripts",
    dependencies: [],
    scripts: { test: "vitest run", typecheck: "tsc" },
  },
];
const roots = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});
function plan(files, options = {}) {
  return planVerification({ files, packages, ...options });
}
describe("verification scope and execution", () => {
  it("keeps renamed chat-tree files and the builtin catalog assigned to their current owners", () => {
    const result = planVerification({
      files: ["plugins/chat-tree/server.ts", "plugins/bb-official.json"],
      packages: [
        ...packages,
        {
          name: "bb-plugin-chat-tree",
          path: "plugins/chat-tree",
          dependencies: [],
          scripts: { test: "vitest run" },
        },
        {
          name: "@bb/server",
          path: "apps/server",
          dependencies: [],
          scripts: { test: "vitest run" },
        },
      ],
    });
    expect(result.tier).toBe("boundary");
    expect(result.packages.map((pkg) => pkg.name)).toEqual([
      "bb-plugin-chat-tree",
      "@bb/server",
    ]);
  });
  it("checks the original owner of retired code without executing recycle-bin copies", () => {
    const result = plan([
      "scripts/old-hook.py",
      "recycle-bin/scripts/old-hook.py",
    ]);
    expect(result.tier).toBe("module");
    expect(result.packages.map((pkg) => pkg.name)).toEqual(["@bb/scripts"]);
    const archived = plan(["recycle-bin/scripts/old-hook.py"]);
    expect(archived.tier).toBe("static");
    expect(archived.packages).toEqual([]);
  });
  it("routes shared tooling config changes to tooling verification", () => {
    const result = plan([".gitignore", ".oxfmtrc.json"]);
    expect(result.tier).toBe("module");
    expect(result.packages.map((pkg) => pkg.name)).toEqual(["@bb/scripts"]);
    expect(() => plan(["unowned.config"])).toThrow("no verification owner");
  });
  it("uses declared consumers for shared packages without requiring a hardcoded name", () => {
    const fixture = packages.map((pkg) => ({
      ...pkg,
      name: pkg.name === "@bb/domain" ? "new-shared-package" : pkg.name,
      path: pkg.path === "packages/domain" ? "packages/new-shared" : pkg.path,
      dependencies: pkg.dependencies.map((id) =>
        id === "@bb/domain" ? "new-shared-package" : id,
      ),
    }));
    const result = planVerification({
      files: ["packages/new-shared/src/value.ts"],
      packages: fixture,
    });
    expect(result.tier).toBe("boundary");
    expect(result.packages.map((pkg) => pkg.name)).toContain("plugin");
  });
  it("keeps a local UI change focused and requires its rendered result", () => {
    const result = plan(["apps/app/src/setting.tsx"]);
    expect(result.tier).toBe("module");
    expect(result.packages.map((p) => p.name)).toEqual(["@bb/app"]);
    expect(result.obligations).toContain("rendered-ui");
  });
  it("traces transitive consumers of shared state and rejects downgrade", () => {
    const result = plan(["packages/domain/src/state.ts"]);
    expect(result.tier).toBe("boundary");
    expect(result.packages.map((p) => p.name)).toEqual([
      "@bb/domain",
      "@bb/app",
      "plugin",
    ]);
    expect(() =>
      plan(["packages/domain/src/state.ts"], { tier: "module" }),
    ).toThrow("at least boundary");
  });
  it("includes official packages beyond the selected fork regressions for sync", () => {
    expect(plan([], { tier: "sync" }).packages).toEqual(packages);
    expect(plan(["docs/a.md"]).packages).toEqual([]);
    expect(plan(["docs/a.md"]).tier).toBe("static");
    expect(plan(["turbo.json"]).packages).toEqual(packages);
  });
  it("does not silently omit unknown owners or invalid test selections", () => {
    expect(() => plan(["new-system/code.rs"])).toThrow("no verification owner");
    expect(() => plan(["apps/app/code.ts"], { include: ["plugin"] })).toThrow(
      "reason",
    );
    expect(() =>
      plan(["apps/app/code.ts"], { tests: ["packages/domain/a.test.ts"] }),
    ).toThrow("outside");
  });
  it("treats each Engine manifest as a boundary with real Engine and Host acceptance", () => {
    const enginePackages = [
      ...packages,
      {
        name: "@bb/agent-runtime",
        path: "packages/agent-runtime",
        dependencies: [],
        scripts: { test: "vitest run", typecheck: "tsc" },
      },
      {
        name: "@bb/host-daemon",
        path: "apps/host-daemon",
        dependencies: ["@bb/agent-runtime"],
        scripts: { test: "vitest run", typecheck: "tsc" },
      },
    ];
    for (const file of [
      "docs/ENGINE_BUILD_MANIFEST.yaml",
      "docs/GROK_ENGINE_BUILD_MANIFEST.yaml",
    ]) {
      const result = planVerification({
        files: [file],
        packages: enginePackages,
      });
      expect(result.tier).toBe("boundary");
      expect(result.packages.map((pkg) => pkg.name)).toEqual([
        "@bb/agent-runtime",
        "@bb/host-daemon",
      ]);
      expect(result.obligations).toContain("real-engine-host-acceptance");
      expect(() =>
        planVerification({
          files: [file],
          packages: enginePackages,
          tier: "module",
        }),
      ).toThrow("at least boundary");
    }
  });
  it("assigns gate evidence identity, result, and cleanup review without package compilation", () => {
    const result = plan([
      "docs/gates/evidence/branch-concurrency-native-lineage-2026-09-08.json",
    ]);
    expect(result.tier).toBe("static");
    expect(result.packages).toEqual([]);
    expect(result.obligations).toEqual([
      "gate-evidence-identity",
      "gate-evidence-result",
      "gate-evidence-cleanup",
    ]);
  });
  function execution(options = {}) {
    const root = mkdtempSync(join(tmpdir(), "roc-workflow-"));
    roots.push(root);
    const calls = [];
    const result = executeVerification(
      root,
      plan(["apps/app/src/setting.tsx"]),
      {
        directory: root,
        identity: () => "same",
        run: (command, args) => {
          calls.push(args);
          return { exitCode: 0, command: [command, ...args] };
        },
        readReport: () => ({
          success: true,
          testResults: [
            {
              name: join(root, "apps/app/a.test.ts"),
              assertionResults: [
                { fullName: "changes the setting", status: "passed" },
              ],
            },
          ],
        }),
        ...options,
      },
    );
    return { root, result, calls };
  }
  it("runs only selected local package commands and stores actual assertions", () => {
    const { result, calls } = execution();
    expect(result.status).toBe("passed");
    expect(calls).toContainEqual(["scripts/check-docs.mjs"]);
    expect(result.assertions).toEqual([
      "apps/app/a.test.ts\0changes the setting",
    ]);
    expect(calls.filter((args) => args.includes("test"))).toHaveLength(1);
    expect(calls.flat()).not.toContain("test:integration");
    expect(
      JSON.parse(readFileSync(result.reportPath, "utf8")).obligations,
    ).toContain("rendered-ui");
  });
  it("passes Vitest arguments only to the separate test command", () => {
    const { calls } = execution();
    const test = calls.find((args) => args.includes("test"));
    const typecheck = calls.find((args) => args.includes("typecheck"));
    expect(test).toContain("--reporter=json");
    expect(typecheck).not.toContain("--");
    expect(typecheck).not.toContain("--reporter=json");
  });
  it("fails empty or skipped reports even when the command exits zero", () => {
    expect(
      execution({ readReport: () => ({ success: true, testResults: [] }) })
        .result.status,
    ).toBe("failed");
    const { result } = execution({
      readReport: (path, pkg) => ({
        success: true,
        testResults: [
          {
            name: join(path, "..", "..", pkg.path, "a.test.ts"),
            assertionResults: [{ fullName: "skipped", status: "pending" }],
          },
        ],
      }),
    });
    expect(result.status).toBe("failed");
  });
  it("preserves failed command evidence and invalidates changes made during tests", () => {
    expect(execution({ run: () => ({ exitCode: 1 }) }).result.status).toBe(
      "failed",
    );
    let n = 0;
    expect(execution({ identity: () => String(n++) }).result.error).toContain(
      "Source changed",
    );
  });
});

it("certifies a complete isolated run and records whole skipped files", () => {
  const root = mkdtempSync(join(tmpdir(), "roc-full-report-"));
  roots.push(root);
  const git = (...args) =>
    execFileSync("git", args, { cwd: root, stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.invalid");
  git("config", "user.name", "Workflow Test");
  mkdirSync(join(root, "packages/one"), { recursive: true });
  writeFileSync(
    join(root, "pnpm-workspace.yaml"),
    'packages:\n  - "packages/*"\n',
  );
  const pkg = {
    name: "one",
    path: "packages/one",
    dependencies: [],
    scripts: { test: "vitest run", typecheck: "tsc", build: "node build" },
  };
  writeFileSync(join(root, pkg.path, "package.json"), JSON.stringify(pkg));
  git("add", ".");
  git("commit", "-qm", "baseline");
  const plan = planVerification({ files: [], packages: [pkg], tier: "sync" });
  const runWithResults = (testResults) => (command, args, cwd, log) => {
    writeFileSync(log, "isolated fake command completed\n");
    const output = args.find((arg) => arg.startsWith("--outputFile="));
    if (output)
      writeFileSync(
        output.slice("--outputFile=".length),
        JSON.stringify({ success: true, testResults }),
      );
    return { command: [command, ...args], log, exitCode: 0 };
  };
  const mixedTestResults = [
    {
      name: join(root, pkg.path, "a.test.ts"),
      assertionResults: [{ fullName: "preserved behavior", status: "passed" }],
    },
    {
      name: join(root, pkg.path, "root-recovery-benchmark.test.ts"),
      assertionResults: [
        {
          fullName:
            "root watcher recovery benchmark measures settled recovery through real subprocess and filesystem work",
          status: "skipped",
        },
      ],
    },
  ];
  const result = executeVerification(root, plan, {
    run: runWithResults(mixedTestResults),
  });
  expect(result.status).toBe("passed");
  expect(result.testReports[0].skippedAssertions).toEqual([
    {
      file: "packages/one/root-recovery-benchmark.test.ts",
      fullName:
        "root watcher recovery benchmark measures settled recovery through real subprocess and filesystem work",
      status: "skipped",
    },
  ]);
  expect(
    JSON.parse(readFileSync(result.testReports[0].path, "utf8")).testResults[1]
      .assertionResults[0].status,
  ).toBe("skipped");
  expect(() => verifyFullReport(root, result)).not.toThrow();
  expect(() =>
    verifyFullReport(root, { status: "passed", evidence: "done" }),
  ).toThrow("complete");
  const allSkipped = executeVerification(root, plan, {
    run: runWithResults([
      {
        name: join(root, pkg.path, "root-recovery-benchmark.test.ts"),
        assertionResults: [
          {
            fullName:
              "root watcher recovery benchmark measures settled recovery through real subprocess and filesystem work",
            status: "skipped",
          },
        ],
      },
    ]),
  });
  expect(allSkipped.status).toBe("failed");
  writeFileSync(
    result.testReports[0].path,
    JSON.stringify({ success: true, testResults: [] }),
  );
  expect(() => verifyFullReport(root, result)).toThrow("Changed test evidence");
});

it("allows the raw boundary report to skip a whole test file", () => {
  const root = mkdtempSync(join(tmpdir(), "roc-boundary-report-"));
  roots.push(root);
  const pkg = {
    name: "@bb/host-watcher",
    path: "packages/host-watcher",
    dependencies: [],
    scripts: { test: "vitest run" },
  };
  const boundaryPlan = planVerification({
    files: ["packages/host-watcher/src/watch.ts"],
    packages: [pkg],
    tier: "boundary",
  });
  const testResults = [
    {
      name: join(root, pkg.path, "test/fork-channel.test.ts"),
      assertionResults: [
        {
          fullName:
            "createChildChannel delivers messages and exit normally while the child is healthy",
          status: "passed",
        },
      ],
    },
    {
      name: join(root, pkg.path, "test/root-recovery-benchmark.test.ts"),
      assertionResults: [
        {
          fullName:
            "root watcher recovery benchmark measures settled recovery through real subprocess and filesystem work",
          status: "skipped",
        },
      ],
    },
  ];
  const result = executeVerification(root, boundaryPlan, {
    directory: root,
    identity: () => "same",
    run: (command, args, cwd, log) => {
      writeFileSync(log, "isolated boundary command completed\n");
      const output = args.find((arg) => arg.startsWith("--outputFile="));
      if (output)
        writeFileSync(
          output.slice("--outputFile=".length),
          JSON.stringify({ success: true, testResults }),
        );
      return { command: [command, ...args], log, exitCode: 0 };
    },
  });
  expect(result.status).toBe("passed");
  expect(result.testReports[0].skippedAssertions).toEqual([
    {
      file: "packages/host-watcher/test/root-recovery-benchmark.test.ts",
      fullName:
        "root watcher recovery benchmark measures settled recovery through real subprocess and filesystem work",
      status: "skipped",
    },
  ]);
});
