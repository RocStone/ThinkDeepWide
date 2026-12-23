import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createConnection } from "../../src/connection.js";
import { migrate } from "../../src/migrate.js";
import { noopNotifier } from "../../src/notifier.js";
import { createEnvironment } from "../../src/data/environments.js";
import { upsertHost } from "../../src/data/hosts.js";
import { createProject } from "../../src/data/projects.js";
import { createThread } from "../../src/data/threads.js";
import {
  claimDueThreadDeletionCleanup,
  completeThreadDeletionCleanup,
  deferThreadDeletionCleanup,
  failThreadDeletionCleanup,
  hasIncompleteThreadDeletionCleanups,
  listIncompleteThreadDeletionCleanups,
  makeThreadDeletionCleanupsDueForProject,
  recoverThreadDeletionCleanupClaims,
  upsertThreadDeletionCleanupInTransaction,
} from "../../src/data/thread-deletion-cleanups.js";
import { projects, threadDeletionCleanups, threads } from "../../src/schema.js";

function setup() {
  const db = createConnection(":memory:");
  migrate(db);
  const host = upsertHost(db, noopNotifier, {
    name: "cleanup-host",
    type: "persistent",
  });
  const { project } = createProject(db, noopNotifier, {
    name: "cleanup-project",
    source: { hostId: host.id, path: "/tmp/cleanup", type: "local_path" },
  });
  const environment = createEnvironment(db, noopNotifier, {
    hostId: host.id,
    path: "/tmp/cleanup",
    projectId: project.id,
    status: "ready",
    workspaceProvisionType: "unmanaged",
  });
  const thread = createThread(db, noopNotifier, {
    environmentId: environment.id,
    projectId: project.id,
    providerId: "codex",
    status: "idle",
  });
  return { db, environment, host, project, thread };
}

function saveCleanup(
  setupResult: ReturnType<typeof setup>,
  options: { now?: number; threadId?: string } = {},
) {
  const { db, environment, host, project, thread } = setupResult;
  return db.transaction((tx) =>
    upsertThreadDeletionCleanupInTransaction(tx, {
      archiveRequired: true,
      environmentId: environment.id,
      hostId: host.id,
      now: options.now ?? 1_000,
      projectId: project.id,
      providerId: "codex",
      providerSessionId: "provider-session",
      providerThreadId: "provider-thread",
      threadId: options.threadId ?? thread.id,
    }),
  );
}

describe("thread deletion cleanups", () => {
  it("keeps deletion intent after the live thread and project cascade", () => {
    const context = setup();
    const saved = saveCleanup(context);

    context.db.delete(projects).where(eq(projects.id, context.project.id)).run();

    expect(
      context.db.select().from(threads).where(eq(threads.id, context.thread.id)).get(),
    ).toBeUndefined();
    expect(
      context.db
        .select()
        .from(threadDeletionCleanups)
        .where(eq(threadDeletionCleanups.threadId, saved.threadId))
        .get(),
    ).toMatchObject({
      environmentId: context.environment.id,
      hostId: context.host.id,
      projectId: context.project.id,
      providerThreadId: "provider-thread",
      threadId: context.thread.id,
    });
  });

  it("leases only one claimant, reclaims stale leases, and retries after backoff", () => {
    const context = setup();
    saveCleanup(context, { now: 1_000 });

    const first = claimDueThreadDeletionCleanup(context.db, {
      claimToken: "claim-one",
      leaseMs: 50,
      now: 1_000,
    });
    expect(first).toMatchObject({
      attemptCount: 1,
      claimToken: "claim-one",
      leaseExpiresAt: 1_050,
    });
    expect(
      claimDueThreadDeletionCleanup(context.db, {
        claimToken: "claim-two",
        leaseMs: 50,
        now: 1_001,
      }),
    ).toBeNull();

    const staleReclaimed = claimDueThreadDeletionCleanup(context.db, {
      claimToken: "claim-two",
      leaseMs: 50,
      now: 1_050,
    });
    expect(staleReclaimed).toMatchObject({
      attemptCount: 2,
      claimToken: "claim-two",
    });
    expect(
      failThreadDeletionCleanup(context.db, {
        claimToken: "claim-two",
        lastError: "host disconnected",
        nextAttemptAt: 2_000,
        now: 1_100,
        threadId: context.thread.id,
      }),
    ).toBe(true);
    expect(
      claimDueThreadDeletionCleanup(context.db, {
        claimToken: "claim-three",
        leaseMs: 50,
        now: 1_999,
      }),
    ).toBeNull();

    const retried = claimDueThreadDeletionCleanup(context.db, {
      claimToken: "claim-three",
      leaseMs: 50,
      now: 2_000,
    });
    expect(retried).toMatchObject({
      attemptCount: 3,
      claimToken: "claim-three",
      lastError: "host disconnected",
    });
  });

  it("filters incomplete jobs and completes only the owning lease", () => {
    const context = setup();
    saveCleanup(context);
    const claimed = claimDueThreadDeletionCleanup(context.db, {
      claimToken: "claim-owner",
      hostId: context.host.id,
      leaseMs: 50,
      now: 1_000,
    });
    expect(claimed?.threadId).toBe(context.thread.id);
    expect(
      hasIncompleteThreadDeletionCleanups(context.db, {
        projectId: context.project.id,
      }),
    ).toBe(true);
    expect(
      listIncompleteThreadDeletionCleanups(context.db, {
        hostId: context.host.id,
      }).map((row) => row.threadId),
    ).toEqual([context.thread.id]);
    expect(
      completeThreadDeletionCleanup(context.db, {
        claimToken: "other-claim",
        threadId: context.thread.id,
      }),
    ).toBe(false);
    expect(
      completeThreadDeletionCleanup(context.db, {
        claimToken: "claim-owner",
        threadId: context.thread.id,
      }),
    ).toBe(true);
    expect(
      hasIncompleteThreadDeletionCleanups(context.db, {
        projectId: context.project.id,
      }),
    ).toBe(false);
  });

  it("defers a retained ancestor without recording a cleanup error", () => {
    const context = setup();
    saveCleanup(context, { now: 1_000 });
    claimDueThreadDeletionCleanup(context.db, {
      claimToken: "retained-owner",
      leaseMs: 60_000,
      now: 1_000,
    });

    expect(
      deferThreadDeletionCleanup(context.db, {
        claimToken: "other-claim",
        nextAttemptAt: 2_000,
        now: 1_100,
        threadId: context.thread.id,
      }),
    ).toBe(false);
    expect(
      deferThreadDeletionCleanup(context.db, {
        claimToken: "retained-owner",
        nextAttemptAt: 2_000,
        now: 1_100,
        threadId: context.thread.id,
      }),
    ).toBe(true);
    expect(
      listIncompleteThreadDeletionCleanups(context.db, {
        threadId: context.thread.id,
      })[0],
    ).toMatchObject({
      claimToken: null,
      lastError: null,
      nextAttemptAt: 2_000,
    });
    expect(
      claimDueThreadDeletionCleanup(context.db, {
        claimToken: "retained-retry",
        leaseMs: 60_000,
        now: 1_999,
      }),
    ).toBeNull();
    expect(
      claimDueThreadDeletionCleanup(context.db, {
        claimToken: "retained-retry",
        leaseMs: 60_000,
        now: 2_000,
      }),
    ).toMatchObject({
      attemptCount: 2,
      claimToken: "retained-retry",
    });
  });

  it("releases an old process claim immediately during startup recovery", () => {
    const context = setup();
    saveCleanup(context, { now: 1_000 });
    claimDueThreadDeletionCleanup(context.db, {
      claimToken: "dead-process",
      leaseMs: 60_000,
      now: 1_000,
    });

    expect(
      recoverThreadDeletionCleanupClaims(context.db, { now: 1_500 }),
    ).toBe(1);
    expect(
      claimDueThreadDeletionCleanup(context.db, {
        claimToken: "restarted-process",
        leaseMs: 60_000,
        now: 1_500,
      }),
    ).toMatchObject({
      attemptCount: 2,
      claimToken: "restarted-process",
    });
  });

  it("makes retained cleanup immediately due when its Project is deleted", () => {
    const context = setup();
    saveCleanup(context, { now: 5_000 });

    expect(
      makeThreadDeletionCleanupsDueForProject(context.db, {
        now: 1_000,
        projectId: context.project.id,
      }),
    ).toBe(1);
    expect(
      claimDueThreadDeletionCleanup(context.db, {
        claimToken: "project-delete",
        leaseMs: 60_000,
        now: 1_000,
      }),
    ).toMatchObject({ claimToken: "project-delete" });
  });
});
