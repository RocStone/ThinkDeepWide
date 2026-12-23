#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = dirname(SCRIPT_DIR);

export const FORK_FIX_SUITES = [
  {
    packageName: "@bb/server",
    packagePath: "apps/server",
    testFiles: [
      "apps/server/src/services/ssh-connections/host-binding.test.ts",
      "apps/server/src/services/ssh-connections/service.test.ts",
      "apps/server/test/threads/thread-deletion-cleanup.test.ts",
      "apps/server/test/threads/thread-live-start-handoff.test.ts",
      "apps/server/test/services/periodic-sweeps.test.ts",
      "apps/server/test/services/plugin-helper-jobs.test.ts",
      "apps/server/test/public/public-thread-timeline-snapshot.test.ts",
      "apps/server/test/services/threads/timeline-head-state.test.ts",
    ],
  },
  {
    packageName: "@bb/db",
    packagePath: "packages/db",
    testFiles: [
      "packages/db/test/migrate.test.ts",
      "packages/db/test/data/events.test.ts",
    ],
  },
  {
    packageName: "@bb/sdk",
    packagePath: "packages/sdk",
    testFiles: ["packages/sdk/test/sdk.test.ts"],
  },
  {
    packageName: "@bb/host-daemon",
    packagePath: "apps/host-daemon",
    testFiles: ["apps/host-daemon/test/command/thread-dispatch.test.ts"],
  },
  {
    packageName: "@bb/agent-runtime",
    packagePath: "packages/agent-runtime",
    testFiles: [
      "packages/agent-runtime/src/provider-registry.test.ts",
      "packages/agent-runtime/src/runtime.codex-topology.test.ts",
      "packages/agent-runtime/src/bridge-protocol-adapter.test.ts",
      "packages/agent-runtime/src/runtime.command-contract.test.ts",
      "packages/agent-runtime/src/test/provider-session-workspace.test.ts",
    ],
  },
  {
    packageName: "@bb/provider-bridge-protocol",
    packagePath: "packages/provider-bridge-protocol",
    testFiles: ["packages/provider-bridge-protocol/src/thread-delta.test.ts"],
  },
  {
    packageName: "bb-plugin-provider-codex",
    packagePath: "plugins/provider-codex",
    testFiles: [
      "plugins/provider-codex/src/bridge/bridge.resume-hydration.test.ts",
      "plugins/provider-codex/src/delta-translation.test.ts",
    ],
  },
  {
    packageName: "@bb/cli",
    packagePath: "apps/cli",
    testFiles: ["apps/cli/src/__tests__/command-output/thread-log.test.ts"],
  },
  {
    packageName: "bb-plugin-chat-tree",
    packagePath: "plugins/chat-tree",
    testFiles: [
      "plugins/chat-tree/src/server.test.ts",
      "plugins/chat-tree/src/TreeView.test.tsx",
    ],
  },
  {
    packageName: "@bb/app",
    packagePath: "apps/app",
    testFiles: [
      "apps/app/src/components/thread/timeline/ResponseAnnotationLayer.test.tsx",
      "apps/app/src/components/secondary-panel/usePanelResizeSnap.test.tsx",
      "apps/app/src/lib/shared-resize-observer.test.tsx",
      "apps/app/src/components/thread/timeline/useThreadTimelineController.test.tsx",
      "apps/app/src/views/thread-detail/projectTimelineRowsForConversationSelection.test.ts",
      "apps/app/src/views/thread-detail/useHistoricalBranchSend.test.tsx",
      "apps/app/src/views/thread-detail/ThreadDetailPromptArea.test.tsx",
      "apps/app/src/views/thread-detail/ThreadDetailView.conversation-selection.test.tsx",
      "apps/app/src/lib/plugin-sdk-hooks.test.ts",
      "apps/app/src/components/settings/MessageFontSizeSetting.test.tsx",
      "apps/app/src/components/ui/theme.test.ts",
      "apps/app/src/components/thread/timeline/ConversationMessageContent.test.tsx",
    ],
  },
  {
    packageName: "bb-plugin-simple-notes",
    packagePath: "plugins/docs",
    testFiles: ["plugins/docs/server.test.ts"],
  },
  {
    packageName: "bb-plugin-monaco-editor",
    packagePath: "plugins/monaco-editor",
    testFiles: [
      "plugins/monaco-editor/app.test.tsx",
      "plugins/monaco-editor/lib/file-draft-store.test.ts",
    ],
  },
];

function commandText(command, args) {
  return [command, ...args].join(" ");
}

function defaultRunner(command, args, root) {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit" });
  return result.status ?? 1;
}

function resultCode(result) {
  return typeof result === "number" ? result : (result?.status ?? 1);
}

export function forkFixCommands(suite, reportPath) {
  const testFiles = suite.testFiles.map((file) =>
    relative(suite.packagePath, file),
  );
  return [
    {
      command: "scripts/dev-node",
      args: [
        "pnpm",
        "exec",
        "turbo",
        "run",
        "test",
        `--filter=${suite.packageName}`,
        "--",
        "--run",
        ...testFiles,
        ...(reportPath
          ? ["--reporter=json", `--outputFile=${reportPath}`]
          : []),
      ],
    },
    {
      command: "scripts/dev-node",
      args: [
        "pnpm",
        "exec",
        "turbo",
        "run",
        "typecheck",
        `--filter=${suite.packageName}`,
      ],
    },
  ];
}

const SKIPPED_ASSERTION_STATUSES = new Set(["pending", "skipped", "todo"]);

export function readForkTestEvidence(
  report,
  suite,
  root,
  { allowSkippedFiles = false, skippedAssertions = [] } = {},
) {
  if (report.success !== true || !Array.isArray(report.testResults))
    throw Error(`Invalid or failed test report for ${suite.packageName}`);
  const passed = [];
  for (const file of suite.testFiles) {
    const results = report.testResults.filter(
      (result) => resolve(result.name) === resolve(root, file),
    );
    const assertions = results.flatMap(
      (result) => result.assertionResults ?? [],
    );
    if (!assertions.length)
      throw Error(`Expected test file did not execute successfully: ${file}`);
    if (assertions.some((assertion) => assertion.status === "failed"))
      throw Error(`Expected test file did not execute successfully: ${file}`);
    for (const assertion of assertions) {
      if (typeof assertion.fullName !== "string" || !assertion.fullName.trim())
        throw Error(`Test report has no stable assertion identity: ${file}`);
      if (assertion.status === "passed") {
        passed.push(`${file}\0${assertion.fullName}`);
      } else if (SKIPPED_ASSERTION_STATUSES.has(assertion.status)) {
        skippedAssertions.push({
          file,
          fullName: assertion.fullName,
          status: assertion.status,
        });
      }
    }
    if (
      !assertions.some((assertion) => assertion.status === "passed") &&
      (!allowSkippedFiles ||
        !assertions.every((assertion) =>
          SKIPPED_ASSERTION_STATUSES.has(assertion.status),
        ))
    )
      throw Error(`Expected test file did not execute successfully: ${file}`);
  }
  if (passed.length === 0)
    throw Error(
      `Expected package to contain at least one passing assertion: ${suite.packageName}`,
    );
  return passed.sort();
}

export function missingForkAssertions(expected, actual) {
  const remaining = new Map();
  for (const key of actual) remaining.set(key, (remaining.get(key) ?? 0) + 1);
  return expected.filter((key) => {
    const count = remaining.get(key) ?? 0;
    if (count === 0) return true;
    remaining.set(key, count - 1);
    return false;
  });
}

export function runForkFixesGate(root, dependencies = {}) {
  const exists = dependencies.exists ?? existsSync;
  const run = dependencies.run ?? defaultRunner;
  const suites = dependencies.suites ?? FORK_FIX_SUITES;
  const missing = suites.flatMap((suite) =>
    suite.testFiles.filter((file) => !exists(resolve(root, file))),
  );
  if (
    suites.length === 0 ||
    suites.some((suite) => suite.testFiles.length === 0)
  )
    return { ok: false, message: "Empty fork regression inventory" };
  if (missing.length > 0) {
    return {
      ok: false,
      message: `Missing fork-fix test files:\n${missing.map((file) => `  ${file}`).join("\n")}`,
    };
  }
  const directory = mkdtempSync(join(tmpdir(), "roc-fork-tests-"));
  const assertions = [];
  try {
    for (const [index, suite] of suites.entries()) {
      const reportPath = join(directory, `${index}.json`);
      for (const step of forkFixCommands(suite, reportPath)) {
        const code = resultCode(run(step.command, step.args, root));
        if (code !== 0) {
          return {
            ok: false,
            message: `Fork-fix gate failed (${code}): ${commandText(step.command, step.args)}`,
          };
        }
        if (step.args.includes("test")) {
          const report = dependencies.readReport
            ? dependencies.readReport(reportPath, suite)
            : JSON.parse(readFileSync(reportPath, "utf8"));
          assertions.push(...readForkTestEvidence(report, suite, root));
        }
      }
    }
    const missingAssertions = missingForkAssertions(
      dependencies.expectedAssertions ?? [],
      assertions,
    );
    if (missingAssertions.length > 0)
      throw Error(
        `Previously passing fork tests disappeared or were skipped:\n${missingAssertions.join("\n")}`,
      );
    return {
      ok: true,
      message: "fork-fix gate ok",
      assertions: assertions.sort(),
    };
  } catch (error) {
    return { ok: false, message: error.message };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export function requireForkFixesGate(root, dependencies) {
  const result = runForkFixesGate(root, dependencies);
  if (!result.ok) throw new Error(result.message);
  return result;
}

function main(argv, root = DEFAULT_ROOT) {
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(
      [
        "Usage:",
        "  node scripts/check-fork-fixes.mjs",
        "",
        "Checks the fixed fork-regression test inventory, then runs each package's targeted tests and typecheck serially through Turbo.",
        "",
      ].join("\n"),
    );
    return 0;
  }
  const result = runForkFixesGate(root);
  if (!result.ok) {
    process.stderr.write(`${result.message}\n`);
    return 1;
  }
  process.stdout.write(`${result.message}\n`);
  process.stdout.write(
    JSON.stringify({
      status: "passed",
      packages: FORK_FIX_SUITES.length,
      files: FORK_FIX_SUITES.flatMap((suite) => suite.testFiles).length,
      passingAssertions: result.assertions.length,
    }) + "\n",
  );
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
