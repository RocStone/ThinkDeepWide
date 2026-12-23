import { describe, expect, it } from "vitest";
import { createConnection } from "../../src/connection.js";
import { migrate } from "../../src/migrate.js";
import { noopNotifier } from "../../src/notifier.js";
import {
  claimDueGitHubActionsMonitor,
  completeGitHubActionsMonitor,
  createGitHubActionsAttentionDelivery,
  expireGitHubActionsMonitor,
  getGitHubActionsAttentionDelivery,
  listGitHubActionsRunAttemptsForMonitor,
  listPendingGitHubActionsMonitors,
  recoverGitHubActionsMonitorClaims,
  releaseGitHubActionsMonitorClaim,
  upsertGitHubActionsMonitorInTransaction,
  upsertGitHubActionsRunAttempt,
} from "../../src/data/github-actions-monitors.js";
import { createEnvironment } from "../../src/data/environments.js";
import { upsertHost } from "../../src/data/hosts.js";
import { createProject } from "../../src/data/projects.js";
import { createThread } from "../../src/data/threads.js";

function setup() {
  const db = createConnection(":memory:");
  migrate(db);
  const host = upsertHost(db, noopNotifier, {
    name: "github-actions-host",
    type: "persistent",
  });
  const { project } = createProject(db, noopNotifier, {
    name: "github-actions-project",
    source: { hostId: host.id, path: "/tmp/github-actions", type: "local_path" },
  });
  const environment = createEnvironment(db, noopNotifier, {
    hostId: host.id,
    path: "/tmp/github-actions",
    projectId: project.id,
    status: "ready",
    workspaceProvisionType: "managed-worktree",
  });
  const thread = createThread(db, noopNotifier, {
    environmentId: environment.id,
    projectId: project.id,
    providerId: "codex",
    status: "idle",
  });
  return { db, host, thread };
}

function monitorIdentity(threadId: string) {
  return {
    branch: "feature/ci",
    commitSha: "a".repeat(40),
    repository: "acme/bb",
    threadId,
  };
}

describe("GitHub Actions monitors", () => {
  it("leases one explicit Thread monitor, retries it durably, and releases claims on restart", () => {
    const context = setup();
    const identity = monitorIdentity(context.thread.id);
    context.db.transaction((tx) =>
      upsertGitHubActionsMonitorInTransaction(tx, {
        ...identity,
        hostId: context.host.id,
        now: 1_000,
      }),
    );

    const firstClaim = claimDueGitHubActionsMonitor(context.db, {
      claimToken: "claim-one",
      leaseMs: 50,
      now: 1_000,
    });
    expect(firstClaim).toMatchObject({
      ...identity,
      attemptCount: 1,
      claimToken: "claim-one",
    });
    expect(
      claimDueGitHubActionsMonitor(context.db, {
        claimToken: "claim-two",
        leaseMs: 50,
        now: 1_001,
      }),
    ).toBeNull();
    expect(
      releaseGitHubActionsMonitorClaim(context.db, {
        ...identity,
        claimToken: "claim-one",
        lastError: "github-actions-unavailable",
        nextAttemptAt: 2_000,
        now: 1_100,
      }),
    ).toBe(true);
    expect(
      claimDueGitHubActionsMonitor(context.db, {
        claimToken: "claim-two",
        leaseMs: 50,
        now: 1_999,
      }),
    ).toBeNull();

    const retried = claimDueGitHubActionsMonitor(context.db, {
      claimToken: "claim-two",
      leaseMs: 50,
      now: 2_000,
    });
    expect(retried?.attemptCount).toBe(2);
    expect(recoverGitHubActionsMonitorClaims(context.db, { now: 2_010 })).toBe(1);
    expect(
      claimDueGitHubActionsMonitor(context.db, {
        claimToken: "after-restart",
        leaseMs: 50,
        now: 2_010,
      }),
    ).toMatchObject({ attemptCount: 3, claimToken: "after-restart" });
  });

  it("deduplicates a run attempt across repeated observations and completes only its owner monitor", () => {
    const context = setup();
    const identity = monitorIdentity(context.thread.id);
    context.db.transaction((tx) =>
      upsertGitHubActionsMonitorInTransaction(tx, {
        ...identity,
        hostId: context.host.id,
        now: 1_000,
      }),
    );
    const claim = claimDueGitHubActionsMonitor(context.db, {
      claimToken: "monitor-owner",
      leaseMs: 50,
      now: 1_000,
    });
    expect(claim).not.toBeNull();

    const attempt = {
      attempt: 1,
      branch: identity.branch,
      commitSha: identity.commitSha,
      conclusion: "success",
      repository: identity.repository,
      runId: "123456789",
      runUrl: "https://github.com/acme/bb/actions/runs/123456789",
      status: "completed",
    };
    upsertGitHubActionsRunAttempt(context.db, { ...attempt, now: 1_001 });
    upsertGitHubActionsRunAttempt(context.db, { ...attempt, now: 1_002 });
    expect(
      listGitHubActionsRunAttemptsForMonitor(context.db, identity),
    ).toHaveLength(1);

    expect(
      completeGitHubActionsMonitor(context.db, {
        ...identity,
        claimToken: "wrong-owner",
        now: 1_003,
      }),
    ).toBe(false);
    expect(
      completeGitHubActionsMonitor(context.db, {
        ...identity,
        claimToken: "monitor-owner",
        now: 1_003,
      }),
    ).toBe(true);
    expect(listPendingGitHubActionsMonitors(context.db)).toEqual([]);
  });

  it("marks only the current lease owner timed out after the bounded retry budget", () => {
    const context = setup();
    const identity = {
      branch: "bb/ci-monitor",
      commitSha: "f".repeat(40),
      repository: "acme/bb",
      threadId: context.thread.id,
    };
    context.db.transaction((tx) => {
      upsertGitHubActionsMonitorInTransaction(tx, {
        ...identity,
        hostId: context.host.id,
        now: 1_000,
      });
    });
    const claim = claimDueGitHubActionsMonitor(context.db, {
      claimToken: "monitor-owner",
      leaseMs: 50,
      now: 1_000,
    });
    expect(claim).not.toBeNull();

    expect(
      expireGitHubActionsMonitor(context.db, {
        ...identity,
        claimToken: "wrong-owner",
        lastError: "github_actions_timeout",
        now: 1_050,
      }),
    ).toBe(false);
    expect(
      expireGitHubActionsMonitor(context.db, {
        ...identity,
        claimToken: "monitor-owner",
        lastError: "github_actions_timeout",
        now: 1_050,
      }),
    ).toBe(true);
    expect(listPendingGitHubActionsMonitors(context.db)).toEqual([]);
  });

  it("records one failure delivery per Thread while allowing another explicit Thread to receive the same run", () => {
    const context = setup();
    const first = monitorIdentity(context.thread.id);
    const secondThread = createThread(context.db, noopNotifier, {
      environmentId: context.thread.environmentId,
      projectId: context.thread.projectId,
      providerId: "codex",
      status: "idle",
    });
    const delivery = {
      attempt: 1,
      branch: first.branch,
      commitSha: first.commitSha,
      conclusion: "failure",
      deliveredAt: 1_000,
      eventSequence: 42,
      repository: first.repository,
      runId: "123456789",
      runUrl: "https://github.com/acme/bb/actions/runs/123456789",
      threadId: first.threadId,
    };

    expect(createGitHubActionsAttentionDelivery(context.db, delivery)).toBe(true);
    expect(createGitHubActionsAttentionDelivery(context.db, delivery)).toBe(false);
    expect(
      getGitHubActionsAttentionDelivery(context.db, {
        attempt: delivery.attempt,
        commitSha: delivery.commitSha,
        repository: delivery.repository,
        runId: delivery.runId,
        threadId: delivery.threadId,
      }),
    ).toMatchObject({ eventSequence: 42, conclusion: "failure" });
    expect(
      createGitHubActionsAttentionDelivery(context.db, {
        ...delivery,
        eventSequence: 43,
        threadId: secondThread.id,
      }),
    ).toBe(true);
  });
});
