import {
  claimDueGitHubActionsMonitor,
  githubActionsMonitors,
  listGitHubActionsRunAttemptsForMonitor,
  listPendingGitHubActionsMonitors,
} from "@bb/db";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  registerGitHubActionsMonitorInTransaction,
  runGitHubActionsMonitorSweep,
} from "../../src/services/github-actions/monitor.js";
import { runStartupRecoverySweep } from "../../src/services/system/periodic-sweeps.js";
import {
  reportQueuedCommandSuccess,
  waitForQueuedCommand,
} from "../helpers/commands.js";
import {
  seedEnvironment,
  seedHostSession,
  seedProjectWithSource,
  seedThread,
} from "../helpers/seed.js";
import { withTestHarness } from "../helpers/test-app.js";

const COMMIT_SHA = "a".repeat(40);

function matchingRun(overrides: Record<string, unknown> = {}) {
  return {
    runId: "123456789",
    attempt: 1,
    status: "in_progress" as const,
    conclusion: null,
    runUrl: "https://github.com/acme/bb/actions/runs/123456789",
    ...overrides,
  };
}

describe("GitHub Actions monitor", () => {
  it("records an exact run attempt once and completes only after every verified run is terminal", async () => {
    await withTestHarness(async (harness) => {
      const { host } = seedHostSession(harness.deps, {
        id: "github-actions-monitor-host",
      });
      const { project } = seedProjectWithSource(harness.deps, {
        hostId: host.id,
      });
      const environment = seedEnvironment(harness.deps, {
        hostId: host.id,
        projectId: project.id,
      });
      const thread = seedThread(harness.deps, {
        environmentId: environment.id,
        projectId: project.id,
      });
      const identity = {
        branch: "bb/ci-monitor",
        commitSha: COMMIT_SHA,
        repository: "acme/bb",
        threadId: thread.id,
      };
      harness.db.transaction((tx) => {
        registerGitHubActionsMonitorInTransaction(tx, {
          ...identity,
          hostId: host.id,
        });
      });

      const firstSweep = runGitHubActionsMonitorSweep(harness.deps, {
        threadId: thread.id,
      });
      const firstCommand = await waitForQueuedCommand(
        harness,
        ({ command }) => command.type === "github.actions_runs",
      );
      expect(firstCommand.command).toEqual({
        type: "github.actions_runs",
        repository: "acme/bb",
        branch: "bb/ci-monitor",
        commitSha: COMMIT_SHA,
      });
      await reportQueuedCommandSuccess(harness, firstCommand, {
        runs: [matchingRun()],
      });
      await firstSweep;
      expect(
        listGitHubActionsRunAttemptsForMonitor(harness.db, identity),
      ).toMatchObject([
        { runId: "123456789", attempt: 1, status: "in_progress" },
      ]);
      expect(listPendingGitHubActionsMonitors(harness.db)).toHaveLength(1);

      harness.db
        .update(githubActionsMonitors)
        .set({ nextAttemptAt: 0 })
        .where(
          and(
            eq(githubActionsMonitors.threadId, thread.id),
            eq(githubActionsMonitors.repository, "acme/bb"),
            eq(githubActionsMonitors.branch, "bb/ci-monitor"),
            eq(githubActionsMonitors.commitSha, COMMIT_SHA),
          ),
        )
        .run();
      const secondSweep = runGitHubActionsMonitorSweep(harness.deps, {
        threadId: thread.id,
      });
      const secondCommand = await waitForQueuedCommand(
        harness,
        ({ command }) => command.type === "github.actions_runs",
      );
      await reportQueuedCommandSuccess(harness, secondCommand, {
        runs: [matchingRun({ status: "completed", conclusion: "success" })],
      });
      await secondSweep;

      expect(
        listGitHubActionsRunAttemptsForMonitor(harness.db, identity),
      ).toMatchObject([
        { runId: "123456789", attempt: 1, status: "completed" },
      ]);
      expect(
        listGitHubActionsRunAttemptsForMonitor(harness.db, identity),
      ).toHaveLength(1);
      expect(listPendingGitHubActionsMonitors(harness.db)).toEqual([]);
    });
  });

  it("does not store a noncanonical Actions run URL", async () => {
    await withTestHarness(async (harness) => {
      const { host } = seedHostSession(harness.deps, {
        id: "github-actions-mismatch-host",
      });
      const { project } = seedProjectWithSource(harness.deps, {
        hostId: host.id,
      });
      const thread = seedThread(harness.deps, { projectId: project.id });
      const identity = {
        branch: "main",
        commitSha: COMMIT_SHA,
        repository: "acme/bb",
        threadId: thread.id,
      };
      harness.db.transaction((tx) => {
        registerGitHubActionsMonitorInTransaction(tx, {
          ...identity,
          hostId: host.id,
        });
      });

      const sweep = runGitHubActionsMonitorSweep(harness.deps, {
        threadId: thread.id,
      });
      const command = await waitForQueuedCommand(
        harness,
        ({ command: queuedCommand }) =>
          queuedCommand.type === "github.actions_runs",
      );
      await reportQueuedCommandSuccess(harness, command, {
        runs: [
          matchingRun({
            runUrl: "https://github.com/acme/other/actions/runs/123456789",
          }),
        ],
      });
      await sweep;

      expect(
        listGitHubActionsRunAttemptsForMonitor(harness.db, identity),
      ).toEqual([]);
      expect(listPendingGitHubActionsMonitors(harness.db)).toHaveLength(1);
    });
  });

  it("releases a pre-restart lease and resumes the exact monitor on startup", async () => {
    await withTestHarness(async (harness) => {
      const { host } = seedHostSession(harness.deps, {
        id: "github-actions-recovery-host",
      });
      const { project } = seedProjectWithSource(harness.deps, {
        hostId: host.id,
      });
      const thread = seedThread(harness.deps, { projectId: project.id });
      const identity = {
        branch: "main",
        commitSha: COMMIT_SHA,
        repository: "acme/bb",
        threadId: thread.id,
      };
      harness.db.transaction((tx) => {
        registerGitHubActionsMonitorInTransaction(tx, {
          ...identity,
          hostId: host.id,
        });
      });
      expect(
        claimDueGitHubActionsMonitor(harness.db, {
          claimToken: "pre-restart-owner",
          identity,
          leaseMs: 60_000,
          now: Date.now(),
        }),
      ).not.toBeNull();

      const recovery = runStartupRecoverySweep(harness.deps);
      const command = await waitForQueuedCommand(
        harness,
        ({ command: queuedCommand }) =>
          queuedCommand.type === "github.actions_runs",
      );
      await reportQueuedCommandSuccess(harness, command, {
        runs: [matchingRun({ status: "completed", conclusion: "success" })],
      });
      await recovery;

      expect(listPendingGitHubActionsMonitors(harness.db)).toEqual([]);
    });
  });
});
