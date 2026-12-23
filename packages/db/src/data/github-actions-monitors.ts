import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import type {
  DbConnection,
  DbQueryConnection,
  DbTransaction,
} from "../connection.js";
import {
  githubActionsAttentionDeliveries,
  githubActionsMonitors,
  githubActionsRunAttempts,
} from "../schema.js";

export type GitHubActionsMonitorRow =
  typeof githubActionsMonitors.$inferSelect;
export type GitHubActionsRunAttemptRow =
  typeof githubActionsRunAttempts.$inferSelect;
export type GitHubActionsAttentionDeliveryRow =
  typeof githubActionsAttentionDeliveries.$inferSelect;

export interface GitHubActionsMonitorIdentity {
  branch: string;
  commitSha: string;
  repository: string;
  threadId: string;
}

export interface CreateGitHubActionsMonitorInput
  extends GitHubActionsMonitorIdentity {
  hostId: string;
  now?: number;
}

export interface ClaimDueGitHubActionsMonitorArgs {
  claimToken: string;
  hostId?: string;
  identity?: GitHubActionsMonitorIdentity;
  leaseMs: number;
  now: number;
}

export interface ReleaseGitHubActionsMonitorClaimArgs
  extends GitHubActionsMonitorIdentity {
  claimToken: string;
  lastError: string | null;
  nextAttemptAt: number;
  now: number;
}

export interface CompleteGitHubActionsMonitorArgs
  extends GitHubActionsMonitorIdentity {
  claimToken: string;
  now: number;
}

export interface ExpireGitHubActionsMonitorArgs
  extends GitHubActionsMonitorIdentity {
  claimToken: string;
  lastError: string;
  now: number;
}

export interface UpsertGitHubActionsRunAttemptInput {
  attempt: number;
  branch: string;
  commitSha: string;
  conclusion: string | null;
  now?: number;
  repository: string;
  runId: string;
  runUrl: string;
  status: string;
}

export interface CreateGitHubActionsAttentionDeliveryInput {
  attempt: number;
  branch: string;
  commitSha: string;
  conclusion: string;
  deliveredAt: number;
  eventSequence: number;
  repository: string;
  runId: string;
  runUrl: string;
  threadId: string;
}

export interface GitHubActionsRunAttemptIdentity {
  attempt: number;
  commitSha: string;
  repository: string;
  runId: string;
}

function monitorIdentityPredicate(identity: GitHubActionsMonitorIdentity) {
  return and(
    eq(githubActionsMonitors.threadId, identity.threadId),
    eq(githubActionsMonitors.repository, identity.repository),
    eq(githubActionsMonitors.branch, identity.branch),
    eq(githubActionsMonitors.commitSha, identity.commitSha),
  );
}

function dueAndUnclaimedOrExpiredPredicate(now: number) {
  return and(
    eq(githubActionsMonitors.state, "pending"),
    sql`${githubActionsMonitors.nextAttemptAt} <= ${now}`,
    or(
      isNull(githubActionsMonitors.claimToken),
      isNull(githubActionsMonitors.leaseExpiresAt),
      sql`${githubActionsMonitors.leaseExpiresAt} <= ${now}`,
    ),
  );
}

/**
 * Establishes the durable ownership boundary before polling begins. A repeated
 * successful push of the same immutable identity reopens only that exact
 * monitor; it never infers a Thread from its Environment or Git state.
 */
export function upsertGitHubActionsMonitorInTransaction(
  tx: DbTransaction,
  input: CreateGitHubActionsMonitorInput,
): GitHubActionsMonitorRow {
  const now = input.now ?? Date.now();
  return tx
    .insert(githubActionsMonitors)
    .values({
      attemptCount: 0,
      branch: input.branch,
      claimToken: null,
      claimedAt: null,
      commitSha: input.commitSha,
      completedAt: null,
      createdAt: now,
      hostId: input.hostId,
      lastError: null,
      leaseExpiresAt: null,
      nextAttemptAt: now,
      repository: input.repository,
      state: "pending",
      threadId: input.threadId,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        githubActionsMonitors.threadId,
        githubActionsMonitors.repository,
        githubActionsMonitors.branch,
        githubActionsMonitors.commitSha,
      ],
      set: {
        claimToken: null,
        claimedAt: null,
        completedAt: null,
        hostId: input.hostId,
        lastError: null,
        leaseExpiresAt: null,
        nextAttemptAt: now,
        state: "pending",
        updatedAt: now,
      },
    })
    .returning()
    .get();
}

export function claimDueGitHubActionsMonitor(
  db: DbConnection,
  args: ClaimDueGitHubActionsMonitorArgs,
): GitHubActionsMonitorRow | null {
  if (args.leaseMs <= 0) {
    throw new Error("leaseMs must be greater than zero");
  }
  return db.transaction((tx) => {
    const predicates = [dueAndUnclaimedOrExpiredPredicate(args.now)];
    if (args.hostId) {
      predicates.push(eq(githubActionsMonitors.hostId, args.hostId));
    }
    if (args.identity) {
      predicates.push(monitorIdentityPredicate(args.identity));
    }
    const due = and(...predicates);
    const candidate = tx
      .select({
        branch: githubActionsMonitors.branch,
        commitSha: githubActionsMonitors.commitSha,
        repository: githubActionsMonitors.repository,
        threadId: githubActionsMonitors.threadId,
      })
      .from(githubActionsMonitors)
      .where(due)
      .orderBy(
        asc(githubActionsMonitors.nextAttemptAt),
        asc(githubActionsMonitors.createdAt),
        asc(githubActionsMonitors.threadId),
      )
      .limit(1)
      .get();
    if (!candidate) return null;

    return (
      tx
        .update(githubActionsMonitors)
        .set({
          attemptCount: sql`${githubActionsMonitors.attemptCount} + 1`,
          claimedAt: args.now,
          claimToken: args.claimToken,
          leaseExpiresAt: args.now + args.leaseMs,
          updatedAt: args.now,
        })
        .where(and(monitorIdentityPredicate(candidate), due))
        .returning()
        .get() ?? null
    );
  });
}

export function releaseGitHubActionsMonitorClaim(
  db: DbQueryConnection,
  args: ReleaseGitHubActionsMonitorClaimArgs,
): boolean {
  return Boolean(
    db
      .update(githubActionsMonitors)
      .set({
        claimToken: null,
        claimedAt: null,
        lastError: args.lastError,
        leaseExpiresAt: null,
        nextAttemptAt: args.nextAttemptAt,
        updatedAt: args.now,
      })
      .where(
        and(
          monitorIdentityPredicate(args),
          eq(githubActionsMonitors.claimToken, args.claimToken),
        ),
      )
      .returning({ threadId: githubActionsMonitors.threadId })
      .get(),
  );
}

export function completeGitHubActionsMonitor(
  db: DbQueryConnection,
  args: CompleteGitHubActionsMonitorArgs,
): boolean {
  return Boolean(
    db
      .update(githubActionsMonitors)
      .set({
        claimToken: null,
        claimedAt: null,
        completedAt: args.now,
        lastError: null,
        leaseExpiresAt: null,
        state: "completed",
        updatedAt: args.now,
      })
      .where(
        and(
          monitorIdentityPredicate(args),
          eq(githubActionsMonitors.claimToken, args.claimToken),
        ),
      )
      .returning({ threadId: githubActionsMonitors.threadId })
      .get(),
  );
}

/**
 * Bounded polling must eventually reach a durable terminal state. This keeps
 * the last generic outcome for UI attention without retaining host or Actions
 * text, and still protects against a late worker with the claim token.
 */
export function expireGitHubActionsMonitor(
  db: DbQueryConnection,
  args: ExpireGitHubActionsMonitorArgs,
): boolean {
  return Boolean(
    db
      .update(githubActionsMonitors)
      .set({
        claimToken: null,
        claimedAt: null,
        completedAt: args.now,
        lastError: args.lastError,
        leaseExpiresAt: null,
        state: "timed_out",
        updatedAt: args.now,
      })
      .where(
        and(
          monitorIdentityPredicate(args),
          eq(githubActionsMonitors.claimToken, args.claimToken),
        ),
      )
      .returning({ threadId: githubActionsMonitors.threadId })
      .get(),
  );
}

export function recoverGitHubActionsMonitorClaims(
  db: DbConnection,
  args: { now: number },
): number {
  return db
    .update(githubActionsMonitors)
    .set({
      claimToken: null,
      claimedAt: null,
      leaseExpiresAt: null,
      nextAttemptAt: args.now,
      updatedAt: args.now,
    })
    .where(sql`${githubActionsMonitors.claimToken} IS NOT NULL`)
    .run().changes;
}

/**
 * A reconnected Host should not wait for a previous backoff window. Only
 * pending, unclaimed monitor work is made due; a live lease remains protected
 * so reconnect cannot duplicate an in-flight lookup.
 */
export function makeGitHubActionsMonitorsDueForHost(
  db: DbConnection,
  args: { hostId: string; now: number },
): number {
  return db
    .update(githubActionsMonitors)
    .set({
      nextAttemptAt: args.now,
      updatedAt: args.now,
    })
    .where(
      and(
        eq(githubActionsMonitors.hostId, args.hostId),
        eq(githubActionsMonitors.state, "pending"),
        isNull(githubActionsMonitors.claimToken),
      ),
    )
    .run().changes;
}

export function listPendingGitHubActionsMonitors(
  db: DbQueryConnection,
  args: { hostId?: string } = {},
): GitHubActionsMonitorRow[] {
  return db
    .select()
    .from(githubActionsMonitors)
    .where(
      args.hostId
        ? and(
            eq(githubActionsMonitors.state, "pending"),
            eq(githubActionsMonitors.hostId, args.hostId),
          )
        : eq(githubActionsMonitors.state, "pending"),
    )
    .orderBy(
      asc(githubActionsMonitors.nextAttemptAt),
      asc(githubActionsMonitors.createdAt),
      asc(githubActionsMonitors.threadId),
    )
    .all();
}

export function upsertGitHubActionsRunAttempt(
  db: DbQueryConnection,
  input: UpsertGitHubActionsRunAttemptInput,
): GitHubActionsRunAttemptRow {
  const now = input.now ?? Date.now();
  return db
    .insert(githubActionsRunAttempts)
    .values({
      attempt: input.attempt,
      branch: input.branch,
      commitSha: input.commitSha,
      conclusion: input.conclusion,
      createdAt: now,
      observedAt: now,
      repository: input.repository,
      runId: input.runId,
      runUrl: input.runUrl,
      status: input.status,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        githubActionsRunAttempts.repository,
        githubActionsRunAttempts.commitSha,
        githubActionsRunAttempts.runId,
        githubActionsRunAttempts.attempt,
      ],
      set: {
        branch: input.branch,
        conclusion: input.conclusion,
        observedAt: now,
        runUrl: input.runUrl,
        status: input.status,
        updatedAt: now,
      },
    })
    .returning()
    .get();
}

/**
 * Records a Thread-visible failure delivery atomically with the event that it
 * names. A repeated poll or restart returns false and must not append another
 * Timeline attention row.
 */
export function createGitHubActionsAttentionDelivery(
  db: DbQueryConnection,
  input: CreateGitHubActionsAttentionDeliveryInput,
): boolean {
  return (
    db
      .insert(githubActionsAttentionDeliveries)
      .values(input)
      .onConflictDoNothing()
      .run().changes === 1
  );
}

export function getGitHubActionsAttentionDelivery(
  db: DbQueryConnection,
  args: GitHubActionsRunAttemptIdentity & { threadId: string },
): GitHubActionsAttentionDeliveryRow | null {
  return (
    db
      .select()
      .from(githubActionsAttentionDeliveries)
      .where(
        and(
          eq(githubActionsAttentionDeliveries.threadId, args.threadId),
          eq(githubActionsAttentionDeliveries.repository, args.repository),
          eq(githubActionsAttentionDeliveries.commitSha, args.commitSha),
          eq(githubActionsAttentionDeliveries.runId, args.runId),
          eq(githubActionsAttentionDeliveries.attempt, args.attempt),
        ),
      )
      .get() ?? null
  );
}

export function getGitHubActionsAttentionDeliveryByEventSequence(
  db: DbQueryConnection,
  args: { eventSequence: number; threadId: string },
): GitHubActionsAttentionDeliveryRow | null {
  return (
    db
      .select()
      .from(githubActionsAttentionDeliveries)
      .where(
        and(
          eq(githubActionsAttentionDeliveries.threadId, args.threadId),
          eq(githubActionsAttentionDeliveries.eventSequence, args.eventSequence),
        ),
      )
      .limit(1)
      .get() ?? null
  );
}

export function getGitHubActionsMonitor(
  db: DbQueryConnection,
  identity: GitHubActionsMonitorIdentity,
): GitHubActionsMonitorRow | null {
  return (
    db
      .select()
      .from(githubActionsMonitors)
      .where(monitorIdentityPredicate(identity))
      .limit(1)
      .get() ?? null
  );
}

export function listGitHubActionsRunAttemptsForMonitor(
  db: DbQueryConnection,
  identity: Pick<
    GitHubActionsMonitorIdentity,
    "repository" | "branch" | "commitSha"
  >,
): GitHubActionsRunAttemptRow[] {
  return db
    .select()
    .from(githubActionsRunAttempts)
    .where(
      and(
        eq(githubActionsRunAttempts.repository, identity.repository),
        eq(githubActionsRunAttempts.branch, identity.branch),
        eq(githubActionsRunAttempts.commitSha, identity.commitSha),
      ),
    )
    .orderBy(asc(githubActionsRunAttempts.runId), asc(githubActionsRunAttempts.attempt))
    .all();
}
