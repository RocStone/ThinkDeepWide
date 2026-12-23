import { randomUUID } from "node:crypto";
import {
  claimDueThreadDeletionCleanup,
  completeThreadDeletionCleanup,
  deferThreadDeletionCleanup,
  failThreadDeletionCleanup,
  getEnvironment,
  getProject,
  getThread,
  listLatestProviderSessionIdsByThreadIds,
  listIncompleteThreadDeletionCleanups,
  markThreadDeleted,
  upsertThreadDeletionCleanupInTransaction,
  type DbNotifier,
  type DbTransaction,
} from "@bb/db";
import type { Thread } from "@bb/domain";
import type {
  AppDeps,
  LoggedPendingInteractionWorkSessionDeps,
} from "../../types.js";
import {
  LIVE_DAEMON_COMMAND_TIMEOUT_MS,
  runLiveHostCommand,
} from "../hosts/live-command.js";
import { deferAfterResponse } from "../lib/response-deferral.js";
import { NotificationBuffer } from "../lib/notification-buffer.js";
import { getLastProviderThreadId } from "./thread-events.js";
import { providerSupportsThreadArchiveForwarding } from "./thread-commands.js";
import { resolveBridgeLaunchForProviderId } from "../system/provider-bridge-launch.js";

const CLEANUP_CLAIM_LEASE_MS = 5 * 60_000;
const CLEANUP_RETRY_BASE_MS = 1_000;
const CLEANUP_RETRY_MAX_MS = 5 * 60_000;

interface TombstoneThreadForDeletionInTransactionDeps {
  db: DbTransaction;
  hub: DbNotifier;
  providerRegistry: AppDeps["providerRegistry"];
}

interface RunThreadDeletionCleanupSweepArgs {
  hostId?: string;
  projectId?: string;
  threadId?: string;
}

function retryDelayMs(attemptCount: number): number {
  return Math.min(
    CLEANUP_RETRY_MAX_MS,
    CLEANUP_RETRY_BASE_MS * 2 ** Math.min(attemptCount, 8),
  );
}

function cleanupErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, 2_000);
}

/**
 * Records the Host-owned cleanup payload before the Thread row can disappear.
 * Callers must run this in the same immediate transaction as the tombstone.
 */
export function tombstoneThreadForDeletionInTransaction(
  deps: TombstoneThreadForDeletionInTransactionDeps,
  thread: Thread,
): Thread | null {
  const deletedThread = markThreadDeleted(deps.db, deps.hub, {
    threadId: thread.id,
  });
  if (!deletedThread) {
    return null;
  }
  ensureThreadDeletionCleanupInTransaction(deps, thread);
  return deletedThread;
}

export function ensureThreadDeletionCleanupInTransaction(
  deps: TombstoneThreadForDeletionInTransactionDeps,
  thread: Thread,
): void {
  const environment = thread.environmentId
    ? getEnvironment(deps.db, thread.environmentId)
    : null;
  const providerThreadId = getLastProviderThreadId(deps, thread.id);
  const providerSessionId =
    listLatestProviderSessionIdsByThreadIds(deps.db, {
      threadIds: [thread.id],
    }).find((identity) => identity.threadId === thread.id)?.providerSessionId ??
    null;
  if (!environment) {
    return;
  }

  upsertThreadDeletionCleanupInTransaction(deps.db, {
    // The persisted column predates permanent provider deletion. It now means
    // that a provider cleanup RPC is required; its SQL name remains stable so
    // pending cleanup intents survive upgrades without a migration.
    archiveRequired:
      providerThreadId !== null &&
      providerSupportsThreadArchiveForwarding(
        deps.providerRegistry,
        thread.providerId,
      ),
    environmentId: environment.id,
    hostId: environment.hostId,
    projectId: thread.projectId,
    providerId: thread.providerId,
    providerSessionId,
    providerThreadId,
    threadId: thread.id,
  });
}

export function tombstoneThreadForDeletion(
  deps: Pick<AppDeps, "db" | "hub" | "providerRegistry">,
  thread: Thread,
): Thread | null {
  const notificationBuffer = new NotificationBuffer();
  const deletedThread = deps.db.transaction(
    (tx) =>
      tombstoneThreadForDeletionInTransaction(
        {
          db: tx,
          hub: notificationBuffer,
          providerRegistry: deps.providerRegistry,
        },
        thread,
      ),
    { behavior: "immediate" },
  );
  notificationBuffer.flushInto(deps.hub);
  return deletedThread;
}

function runClaimedThreadDeletionCleanup(
  deps: LoggedPendingInteractionWorkSessionDeps,
  threadId: string,
): boolean {
  if (getThread(deps.db, threadId) !== null) return false;
  const claimToken = `cleanup_${randomUUID()}`;
  const now = Date.now();
  const cleanup = claimDueThreadDeletionCleanup(deps.db, {
    claimToken,
    leaseMs: CLEANUP_CLAIM_LEASE_MS,
    now,
    threadId,
  });
  if (!cleanup) {
    return false;
  }

  const bridgeLaunch = resolveBridgeLaunchForProviderId(deps, cleanup.providerId);
  void runLiveHostCommand(deps, {
    command: {
      type: "thread.delete_cleanup",
      environmentId: cleanup.environmentId,
      providerId: cleanup.providerId,
      providerSessionId: cleanup.providerSessionId,
      providerThreadId: cleanup.archiveRequired
        ? cleanup.providerThreadId
        : null,
      threadId: cleanup.threadId,
      ...(bridgeLaunch !== null ? { bridgeLaunch } : {}),
    },
    hostId: cleanup.hostId,
    timeoutMs: LIVE_DAEMON_COMMAND_TIMEOUT_MS,
  })
    .then((result) => {
      if (result.disposition === "retained") {
        const retainedAt = Date.now();
        const project = getProject(deps.db, cleanup.projectId);
        deferThreadDeletionCleanup(deps.db, {
          claimToken,
          nextAttemptAt:
            retainedAt +
            (project !== null && project.deletedAt !== null
              ? CLEANUP_RETRY_BASE_MS
              : retryDelayMs(cleanup.attemptCount)),
          now: retainedAt,
          threadId: cleanup.threadId,
        });
        return;
      }
      completeThreadDeletionCleanup(deps.db, {
        claimToken,
        threadId: cleanup.threadId,
      });
    })
    .catch((error: unknown) => {
      const failedAt = Date.now();
      failThreadDeletionCleanup(deps.db, {
        claimToken,
        lastError: cleanupErrorMessage(error),
        nextAttemptAt: failedAt + retryDelayMs(cleanup.attemptCount),
        now: failedAt,
        threadId: cleanup.threadId,
      });
      deps.logger.warn(
        {
          err: error,
          hostId: cleanup.hostId,
          threadId: cleanup.threadId,
        },
        "Thread deletion cleanup failed; durable retry remains pending",
      );
    });
  return true;
}

export async function runThreadDeletionCleanupSweep(
  deps: LoggedPendingInteractionWorkSessionDeps,
  args: RunThreadDeletionCleanupSweepArgs = {},
): Promise<number> {
  const cleanups = listIncompleteThreadDeletionCleanups(deps.db, {
    ...(args.hostId !== undefined ? { hostId: args.hostId } : {}),
    ...(args.projectId !== undefined ? { projectId: args.projectId } : {}),
    ...(args.threadId !== undefined ? { threadId: args.threadId } : {}),
  });
  let completed = 0;
  for (const cleanup of cleanups) {
    if (runClaimedThreadDeletionCleanup(deps, cleanup.threadId)) {
      completed += 1;
    }
  }
  return completed;
}

export function requestThreadDeletionCleanup(
  deps: LoggedPendingInteractionWorkSessionDeps,
  threadId: string,
): void {
  deferAfterResponse({
    config: deps.config,
    context: { threadId },
    logger: deps.logger,
    name: "Thread deletion cleanup request",
    work: async () => {
      await runThreadDeletionCleanupSweep(deps, { threadId });
    },
  });
}
