import { randomUUID } from "node:crypto";
import {
  claimDueGitHubActionsMonitor,
  completeGitHubActionsMonitor,
  createGitHubActionsAttentionDelivery,
  expireGitHubActionsMonitor,
  getGitHubActionsAttentionDelivery,
  getThread,
  listPendingGitHubActionsMonitors,
  markThreadAttentionRequested,
  noopNotifier,
  recoverGitHubActionsMonitorClaims,
  releaseGitHubActionsMonitorClaim,
  upsertGitHubActionsMonitorInTransaction,
  upsertGitHubActionsRunAttempt,
  type DbQueryConnection,
  type DbTransaction,
  type GitHubActionsMonitorIdentity,
  type ReleaseGitHubActionsMonitorClaimArgs,
} from "@bb/db";
import type { HostDaemonOnlineRpcResult } from "@bb/host-daemon-contract";
import type {
  AppDeps,
  LoggedPendingInteractionWorkSessionDeps,
} from "../../types.js";
import { callHostRetryableOnlineRpc } from "../hosts/online-rpc.js";
import { deferAfterResponse } from "../lib/response-deferral.js";
import { appendGitHubActionsAttentionEventInTransaction } from "../threads/thread-events.js";

const ACTIONS_LOOKUP_TIMEOUT_MS = 15_000;
const MONITOR_CLAIM_LEASE_MS = 30_000;
const MONITOR_RETRY_BASE_MS = 1_000;
const MONITOR_RETRY_MAX_MS = 5 * 60_000;
const MONITOR_MAX_ATTEMPTS = 288;

export interface RegisterGitHubActionsMonitorArgs extends GitHubActionsMonitorIdentity {
  hostId: string;
}

interface RunGitHubActionsMonitorSweepArgs {
  hostId?: string;
  threadId?: string;
}

type SafeActionsRun =
  HostDaemonOnlineRpcResult<"github.actions_runs">["runs"][number];

interface DeliveredGitHubActionsAttention {
  projectId: string;
  threadId: string;
}

function retryDelayMs(attemptCount: number): number {
  return Math.min(
    MONITOR_RETRY_MAX_MS,
    MONITOR_RETRY_BASE_MS * 2 ** Math.min(attemptCount, 8),
  );
}

function isMatchingRun(
  run: SafeActionsRun,
  monitor: Pick<
    GitHubActionsMonitorIdentity,
    "repository" | "branch" | "commitSha"
  >,
): boolean {
  return (
    run.runUrl ===
      `https://github.com/${monitor.repository}/actions/runs/${run.runId}` &&
    /^[1-9][0-9]*$/u.test(run.runId)
  );
}

/**
 * Registers only the immutable identity returned from a managed Thread push.
 * This function deliberately takes the caller's transaction so the durable
 * monitor record is committed immediately with the Server-side push outcome.
 */
export function registerGitHubActionsMonitorInTransaction(
  db: DbTransaction,
  args: RegisterGitHubActionsMonitorArgs,
): void {
  upsertGitHubActionsMonitorInTransaction(db, args);
}

function releaseMonitorForRetry(
  db: DbQueryConnection,
  monitor: Pick<
    ReleaseGitHubActionsMonitorClaimArgs,
    "branch" | "claimToken" | "commitSha" | "repository" | "threadId"
  >,
  attemptCount: number,
  lastError: string | null,
  now: number,
): void {
  releaseGitHubActionsMonitorClaim(db, {
    ...monitor,
    lastError,
    nextAttemptAt: now + retryDelayMs(attemptCount),
    now,
  });
}

async function runClaimedGitHubActionsMonitor(
  deps: LoggedPendingInteractionWorkSessionDeps,
  monitor: ReturnType<typeof claimDueGitHubActionsMonitor>,
): Promise<void> {
  if (!monitor || !monitor.claimToken) return;

  const identity = {
    branch: monitor.branch,
    commitSha: monitor.commitSha,
    repository: monitor.repository,
    threadId: monitor.threadId,
  };
  const claimToken = monitor.claimToken;
  try {
    const { runs } = await callHostRetryableOnlineRpc(deps, {
      command: {
        type: "github.actions_runs",
        branch: monitor.branch,
        commitSha: monitor.commitSha,
        repository: monitor.repository,
      },
      hostId: monitor.hostId,
      timeoutMs: ACTIONS_LOOKUP_TIMEOUT_MS,
    });
    const verifiedRuns = runs.filter((run) => isMatchingRun(run, monitor));
    const now = Date.now();
    const deliveredAttentions = deps.db.transaction(
      (tx): DeliveredGitHubActionsAttention[] => {
        const delivered: DeliveredGitHubActionsAttention[] = [];
        for (const run of verifiedRuns) {
          upsertGitHubActionsRunAttempt(tx, {
            attempt: run.attempt,
            branch: monitor.branch,
            commitSha: monitor.commitSha,
            conclusion: run.conclusion,
            now,
            repository: monitor.repository,
            runId: run.runId,
            runUrl: run.runUrl,
            status: run.status,
          });
        }
        if (
          verifiedRuns.length > 0 &&
          verifiedRuns.every((run) => run.status === "completed")
        ) {
          completeGitHubActionsMonitor(tx, { ...identity, claimToken, now });
          const thread = getThread(tx, monitor.threadId);
          if (!thread) return delivered;
          for (const run of verifiedRuns) {
            // The product wakes a Thread for GitHub's explicit failure
            // conclusion. Other terminal outcomes remain durable monitor
            // facts without creating unexpected attention noise.
            if (run.conclusion !== "failure") continue;
            const deliveryIdentity = {
              attempt: run.attempt,
              commitSha: monitor.commitSha,
              repository: monitor.repository,
              runId: run.runId,
              threadId: monitor.threadId,
            };
            if (getGitHubActionsAttentionDelivery(tx, deliveryIdentity)) {
              continue;
            }
            const eventSequence =
              appendGitHubActionsAttentionEventInTransaction(tx, {
                attempt: run.attempt,
                branch: monitor.branch,
                commitSha: monitor.commitSha,
                conclusion: run.conclusion,
                repository: monitor.repository,
                runId: run.runId,
                runUrl: run.runUrl,
                threadId: monitor.threadId,
              });
            const inserted = createGitHubActionsAttentionDelivery(tx, {
              ...deliveryIdentity,
              branch: monitor.branch,
              conclusion: run.conclusion,
              deliveredAt: now,
              eventSequence,
              runUrl: run.runUrl,
            });
            if (!inserted) {
              throw new Error(
                "GitHub Actions attention delivery lost its transaction guard",
              );
            }
            markThreadAttentionRequested(tx, noopNotifier, {
              threadId: monitor.threadId,
            });
            delivered.push({
              projectId: thread.projectId,
              threadId: thread.id,
            });
          }
          return delivered;
        }
        if (monitor.attemptCount >= MONITOR_MAX_ATTEMPTS) {
          expireGitHubActionsMonitor(tx, {
            ...identity,
            claimToken,
            lastError: "github_actions_timeout",
            now,
          });
          return delivered;
        }
        releaseMonitorForRetry(
          tx,
          { ...identity, claimToken },
          monitor.attemptCount,
          null,
          now,
        );
        return delivered;
      },
      { behavior: "immediate" },
    );
    for (const delivered of deliveredAttentions) {
      deps.hub.notifyThread(
        delivered.threadId,
        ["events-appended", "read-state-changed"],
        {
          eventTypes: ["system/github-actions/attention"],
          projectId: delivered.projectId,
        },
      );
    }
  } catch (error) {
    const now = Date.now();
    if (monitor.attemptCount >= MONITOR_MAX_ATTEMPTS) {
      expireGitHubActionsMonitor(deps.db, {
        ...identity,
        claimToken,
        lastError: "github_actions_unavailable",
        now,
      });
    } else {
      releaseMonitorForRetry(
        deps.db,
        { ...identity, claimToken },
        monitor.attemptCount,
        "github_actions_unavailable",
        now,
      );
    }
    deps.logger.warn(
      {
        err: error,
        hostId: monitor.hostId,
        threadId: monitor.threadId,
      },
      "GitHub Actions monitor lookup failed; durable retry remains pending",
    );
  }
}

async function claimAndRunGitHubActionsMonitor(
  deps: LoggedPendingInteractionWorkSessionDeps,
  monitor: GitHubActionsMonitorIdentity,
): Promise<boolean> {
  const claimed = claimDueGitHubActionsMonitor(deps.db, {
    claimToken: `github_actions_${randomUUID()}`,
    identity: monitor,
    leaseMs: MONITOR_CLAIM_LEASE_MS,
    now: Date.now(),
  });
  if (
    !claimed ||
    claimed.threadId !== monitor.threadId ||
    claimed.repository !== monitor.repository ||
    claimed.branch !== monitor.branch ||
    claimed.commitSha !== monitor.commitSha
  ) {
    return false;
  }
  await runClaimedGitHubActionsMonitor(deps, claimed);
  return true;
}

/** Runs due monitors; duplicated sweeps/restarts remain safe through leasing. */
export async function runGitHubActionsMonitorSweep(
  deps: LoggedPendingInteractionWorkSessionDeps,
  args: RunGitHubActionsMonitorSweepArgs = {},
): Promise<number> {
  const monitors = listPendingGitHubActionsMonitors(deps.db, {
    ...(args.hostId !== undefined ? { hostId: args.hostId } : {}),
  });
  let started = 0;
  for (const monitor of monitors) {
    if (args.threadId !== undefined && monitor.threadId !== args.threadId) {
      continue;
    }
    if (await claimAndRunGitHubActionsMonitor(deps, monitor)) {
      started += 1;
    }
  }
  return started;
}

export function requestGitHubActionsMonitor(
  deps: AppDeps,
  threadId: string,
): void {
  deferAfterResponse({
    config: deps.config,
    context: { threadId },
    logger: deps.logger,
    name: "GitHub Actions monitor request",
    work: async () => {
      await runGitHubActionsMonitorSweep(deps, { threadId });
    },
  });
}

export function recoverGitHubActionsMonitors(deps: Pick<AppDeps, "db">): void {
  recoverGitHubActionsMonitorClaims(deps.db, { now: Date.now() });
}
