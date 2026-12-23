import { describe, expect, it } from "vitest";
import {
  FORK_FIX_SUITES,
  forkFixCommands,
  runForkFixesGate,
  readForkTestEvidence,
  missingForkAssertions,
} from "../../../scripts/check-fork-fixes.mjs";

const ROOT = "/repo";
const allFiles = FORK_FIX_SUITES.flatMap((suite) => suite.testFiles);

function existingFiles(files = allFiles) {
  return (path) => files.some((file) => path.endsWith(`/${file}`));
}

describe("forkFixCommands", () => {
  it("uses the prescribed dev-node Turbo commands with package-relative tests", () => {
    const [test, typecheck] = forkFixCommands(FORK_FIX_SUITES[0]);
    expect(test).toEqual({
      command: "scripts/dev-node",
      args: [
        "pnpm",
        "exec",
        "turbo",
        "run",
        "test",
        "--filter=@bb/server",
        "--",
        "--run",
        "src/services/ssh-connections/host-binding.test.ts",
        "src/services/ssh-connections/service.test.ts",
        "test/threads/thread-deletion-cleanup.test.ts",
        "test/threads/thread-live-start-handoff.test.ts",
        "test/services/periodic-sweeps.test.ts",
        "test/services/plugin-helper-jobs.test.ts",
        "test/public/public-thread-timeline-snapshot.test.ts",
        "test/services/threads/timeline-head-state.test.ts",
      ],
    });
    expect(typecheck).toEqual({
      command: "scripts/dev-node",
      args: [
        "pnpm",
        "exec",
        "turbo",
        "run",
        "typecheck",
        "--filter=@bb/server",
      ],
    });
  });
});

describe("fork-fix inventory", () => {
  it("keeps the repaired upstream boundaries in their owning package suites", () => {
    const suites = new Map(
      FORK_FIX_SUITES.map((suite) => [suite.packageName, suite]),
    );
    const expected = [
      [
        "@bb/server",
        "apps/server",
        [
          "apps/server/test/public/public-thread-timeline-snapshot.test.ts",
          "apps/server/test/services/threads/timeline-head-state.test.ts",
        ],
      ],
      [
        "@bb/db",
        "packages/db",
        [
          "packages/db/test/migrate.test.ts",
          "packages/db/test/data/events.test.ts",
        ],
      ],
      ["@bb/sdk", "packages/sdk", ["packages/sdk/test/sdk.test.ts"]],
      [
        "@bb/app",
        "apps/app",
        [
          "apps/app/src/components/thread/timeline/useThreadTimelineController.test.tsx",
          "apps/app/src/views/thread-detail/projectTimelineRowsForConversationSelection.test.ts",
          "apps/app/src/lib/plugin-sdk-hooks.test.ts",
        ],
      ],
      [
        "@bb/provider-bridge-protocol",
        "packages/provider-bridge-protocol",
        ["packages/provider-bridge-protocol/src/thread-delta.test.ts"],
      ],
      [
        "bb-plugin-provider-codex",
        "plugins/provider-codex",
        [
          "plugins/provider-codex/src/bridge/bridge.resume-hydration.test.ts",
          "plugins/provider-codex/src/delta-translation.test.ts",
        ],
      ],
      [
        "@bb/agent-runtime",
        "packages/agent-runtime",
        [
          "packages/agent-runtime/src/bridge-protocol-adapter.test.ts",
          "packages/agent-runtime/src/runtime.command-contract.test.ts",
          "packages/agent-runtime/src/test/provider-session-workspace.test.ts",
        ],
      ],
      [
        "@bb/cli",
        "apps/cli",
        ["apps/cli/src/__tests__/command-output/thread-log.test.ts"],
      ],
    ];

    for (const [packageName, packagePath, testFiles] of expected) {
      const suite = suites.get(packageName);
      expect(suite?.packagePath).toBe(packagePath);
      expect(suite?.testFiles).toEqual(expect.arrayContaining(testFiles));
    }
  });
});

describe("runForkFixesGate", () => {
  it("rejects a missing test before it starts Turbo", () => {
    const calls = [];
    const result = runForkFixesGate(ROOT, {
      exists: existingFiles(allFiles.slice(1)),
      run: (...args) => {
        calls.push(args);
        return 0;
      },
    });
    expect(result.ok).toBe(false);
    expect(result.message).toContain(allFiles[0]);
    expect(calls).toEqual([]);
  });

  it("stops at a failed targeted test and does not typecheck or run later suites", () => {
    const calls = [];
    const result = runForkFixesGate(ROOT, {
      exists: existingFiles(),
      readReport: (_path, suite) => reportFor(suite),
      run: (...args) => {
        calls.push(args);
        return calls.length === 1 ? 1 : 0;
      },
    });
    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0][1]).toContain("test");
  });

  it("runs every targeted test and typecheck serially after inventory validation", () => {
    const calls = [];
    const result = runForkFixesGate(ROOT, {
      exists: existingFiles(),
      readReport: (_path, suite) => reportFor(suite),
      run: (...args) => {
        calls.push(args);
        return 0;
      },
    });
    expect(result).toMatchObject({ ok: true, message: "fork-fix gate ok" });
    expect(calls).toHaveLength(FORK_FIX_SUITES.length * 2);
    for (let index = 0; index < calls.length; index += 2) {
      expect(calls[index][1]).toContain("test");
      expect(calls[index + 1][1]).toContain("typecheck");
    }
  });
});

function reportFor(suite) {
  return {
    success: true,
    testResults: suite.testFiles.map((file) => ({
      name: `${ROOT}/${file}`,
      assertionResults: [{ fullName: "protects behavior", status: "passed" }],
    })),
  };
}

describe("actual regression evidence", () => {
  const suite = {
    packageName: "test-package",
    packagePath: "apps/app",
    testFiles: ["apps/app/first.test.ts", "apps/app/second.test.ts"],
  };
  it("rejects command success without a readable report", () => {
    const result = runForkFixesGate(ROOT, {
      suites: [suite],
      exists: () => true,
      run: () => 0,
    });
    expect(result.ok).toBe(false);
  });
  it("rejects an expected file that ran no passing assertions", () => {
    const report = reportFor(suite);
    report.testResults[1].assertionResults[0].status = "pending";
    expect(() => readForkTestEvidence(report, suite, ROOT)).toThrow(
      "second.test.ts",
    );
  });
  it("rejects an omitted test file even when another file passes", () => {
    const report = reportFor(suite);
    report.testResults.pop();
    expect(() => readForkTestEvidence(report, suite, ROOT)).toThrow(
      "second.test.ts",
    );
  });
  it("detects one previously passing assertion being skipped while its file still passes", () => {
    const expected = ["file\0case", "file\0other"];
    expect(missingForkAssertions(expected, ["file\0case"])).toEqual([
      "file\0other",
    ]);
  });
  it("preserves multiplicity when test names repeat", () => {
    expect(missingForkAssertions(["same", "same"], ["same"])).toEqual(["same"]);
  });
  it("rejects empty inventories", () => {
    expect(runForkFixesGate(ROOT, { suites: [] }).ok).toBe(false);
  });
});

it("rejects passing assertions without an identity", () => {
  const suite = {
    packageName: "test-package",
    packagePath: "apps/app",
    testFiles: ["apps/app/first.test.ts"],
  };
  const report = reportFor(suite);
  delete report.testResults[0].assertionResults[0].fullName;
  expect(() => readForkTestEvidence(report, suite, ROOT)).toThrow(
    "stable assertion identity",
  );
});
