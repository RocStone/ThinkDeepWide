import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import type {
  DbConnection,
  DbQueryConnection,
  DbTransaction,
} from "../connection.js";
import { threadDeletionCleanups } from "../schema.js";

export type ThreadDeletionCleanupRow =
  typeof threadDeletionCleanups.$inferSelect;

export interface UpsertThreadDeletionCleanupInput {
  archiveRequired: boolean;
  environmentId: string;
  hostId: string;
  projectId: string;
  providerId: string;
  providerSessionId: string | null;
  providerThreadId: string | null;
  threadId: string;
  now?: number;
}

export interface ClaimDueThreadDeletionCleanupArgs {
  claimToken: string;
  hostId?: string;
  leaseMs: number;
  now: number;
  threadId?: string;
}

export interface CompleteThreadDeletionCleanupArgs {
  claimToken: string;
  threadId: string;
}

export interface FailThreadDeletionCleanupArgs {
  claimToken: string;
  lastError: string;
  nextAttemptAt: number;
  now: number;
  threadId: string;
}

export interface DeferThreadDeletionCleanupArgs {
  claimToken: string;
  nextAttemptAt: number;
  now: number;
  threadId: string;
}

export interface ListIncompleteThreadDeletionCleanupsArgs {
  hostId?: string;
  projectId?: string;
  threadId?: string;
}

export interface HasIncompleteThreadDeletionCleanupsArgs {
  projectId: string;
}

export interface RecoverThreadDeletionCleanupClaimsArgs {
  now: number;
}

export interface MakeThreadDeletionCleanupsDueForHostArgs {
  hostId: string;
  now: number;
}

export interface MakeThreadDeletionCleanupsDueForProjectArgs {
  projectId: string;
  now: number;
}

function dueAndUnclaimedOrExpiredPredicate(now: number) {
  return and(
    sql`${threadDeletionCleanups.nextAttemptAt} <= ${now}`,
    or(
      isNull(threadDeletionCleanups.claimToken),
      isNull(threadDeletionCleanups.leaseExpiresAt),
      sql`${threadDeletionCleanups.leaseExpiresAt} <= ${now}`,
    ),
  );
}

function scopedDuePredicate(args: ClaimDueThreadDeletionCleanupArgs) {
  const predicates = [dueAndUnclaimedOrExpiredPredicate(args.now)];
  if (args.hostId) {
    predicates.push(eq(threadDeletionCleanups.hostId, args.hostId));
  }
  if (args.threadId) {
    predicates.push(eq(threadDeletionCleanups.threadId, args.threadId));
  }
  return and(...predicates);
}

/**
 * Stores the command-ready cleanup snapshot in the caller's delete
 * transaction. The record is independent from the product rows it describes,
 * so a following cascade cannot erase an unacknowledged Host cleanup.
 */
export function upsertThreadDeletionCleanupInTransaction(
  tx: DbTransaction,
  input: UpsertThreadDeletionCleanupInput,
): ThreadDeletionCleanupRow {
  const now = input.now ?? Date.now();
  return tx
    .insert(threadDeletionCleanups)
    .values({
      archiveRequired: input.archiveRequired,
      attemptCount: 0,
      claimedAt: null,
      claimToken: null,
      createdAt: now,
      environmentId: input.environmentId,
      hostId: input.hostId,
      lastError: null,
      leaseExpiresAt: null,
      nextAttemptAt: now,
      projectId: input.projectId,
      providerId: input.providerId,
      providerSessionId: input.providerSessionId,
      providerThreadId: input.providerThreadId,
      threadId: input.threadId,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: threadDeletionCleanups.threadId,
      set: {
        archiveRequired: input.archiveRequired,
        environmentId: input.environmentId,
        hostId: input.hostId,
        projectId: input.projectId,
        providerId: input.providerId,
        providerSessionId: input.providerSessionId,
        providerThreadId: input.providerThreadId,
        updatedAt: now,
      },
    })
    .returning()
    .get();
}

/**
 * Atomically leases the oldest due job in the selected scope. The conditional
 * update is the compare-and-swap: another claimer that observed the same row
 * cannot overwrite a still-live lease.
 */
export function claimDueThreadDeletionCleanup(
  db: DbConnection,
  args: ClaimDueThreadDeletionCleanupArgs,
): ThreadDeletionCleanupRow | null {
  if (args.leaseMs <= 0) {
    throw new Error("leaseMs must be greater than zero");
  }

  return db.transaction((tx) => {
    const predicate = scopedDuePredicate(args);
    const candidate = tx
      .select({ threadId: threadDeletionCleanups.threadId })
      .from(threadDeletionCleanups)
      .where(predicate)
      .orderBy(
        asc(threadDeletionCleanups.nextAttemptAt),
        asc(threadDeletionCleanups.createdAt),
        asc(threadDeletionCleanups.threadId),
      )
      .limit(1)
      .get();
    if (!candidate) {
      return null;
    }

    return (
      tx
        .update(threadDeletionCleanups)
        .set({
          attemptCount: sql`${threadDeletionCleanups.attemptCount} + 1`,
          claimedAt: args.now,
          claimToken: args.claimToken,
          leaseExpiresAt: args.now + args.leaseMs,
          updatedAt: args.now,
        })
        .where(
          and(
            eq(threadDeletionCleanups.threadId, candidate.threadId),
            scopedDuePredicate(args),
          ),
        )
        .returning()
        .get() ?? null
    );
  });
}

export function completeThreadDeletionCleanup(
  db: DbConnection,
  args: CompleteThreadDeletionCleanupArgs,
): boolean {
  return Boolean(
    db
      .delete(threadDeletionCleanups)
      .where(
        and(
          eq(threadDeletionCleanups.threadId, args.threadId),
          eq(threadDeletionCleanups.claimToken, args.claimToken),
        ),
      )
      .returning({ threadId: threadDeletionCleanups.threadId })
      .get(),
  );
}

export function failThreadDeletionCleanup(
  db: DbConnection,
  args: FailThreadDeletionCleanupArgs,
): boolean {
  return Boolean(
    db
      .update(threadDeletionCleanups)
      .set({
        claimedAt: null,
        claimToken: null,
        lastError: args.lastError,
        leaseExpiresAt: null,
        nextAttemptAt: args.nextAttemptAt,
        updatedAt: args.now,
      })
      .where(
        and(
          eq(threadDeletionCleanups.threadId, args.threadId),
          eq(threadDeletionCleanups.claimToken, args.claimToken),
        ),
      )
      .returning({ threadId: threadDeletionCleanups.threadId })
      .get(),
  );
}

export function deferThreadDeletionCleanup(
  db: DbConnection,
  args: DeferThreadDeletionCleanupArgs,
): boolean {
  return Boolean(
    db
      .update(threadDeletionCleanups)
      .set({
        claimedAt: null,
        claimToken: null,
        lastError: null,
        leaseExpiresAt: null,
        nextAttemptAt: args.nextAttemptAt,
        updatedAt: args.now,
      })
      .where(
        and(
          eq(threadDeletionCleanups.threadId, args.threadId),
          eq(threadDeletionCleanups.claimToken, args.claimToken),
        ),
      )
      .returning({ threadId: threadDeletionCleanups.threadId })
      .get(),
  );
}

/**
 * Server startup owns every lease left by the previous process. Releasing
 * those claims immediately avoids waiting for lease expiry after a crash; the
 * Host command is idempotent if the old process completed an external side
 * effect before it exited.
 */
export function recoverThreadDeletionCleanupClaims(
  db: DbConnection,
  args: RecoverThreadDeletionCleanupClaimsArgs,
): number {
  return db
    .update(threadDeletionCleanups)
    .set({
      claimedAt: null,
      claimToken: null,
      leaseExpiresAt: null,
      nextAttemptAt: args.now,
      updatedAt: args.now,
    })
    .where(sql`${threadDeletionCleanups.claimToken} IS NOT NULL`)
    .run().changes;
}

export function makeThreadDeletionCleanupsDueForHost(
  db: DbConnection,
  args: MakeThreadDeletionCleanupsDueForHostArgs,
): number {
  return db
    .update(threadDeletionCleanups)
    .set({ nextAttemptAt: args.now, updatedAt: args.now })
    .where(
      and(
        eq(threadDeletionCleanups.hostId, args.hostId),
        isNull(threadDeletionCleanups.claimToken),
      ),
    )
    .run().changes;
}

export function makeThreadDeletionCleanupsDueForProject(
  db: DbConnection,
  args: MakeThreadDeletionCleanupsDueForProjectArgs,
): number {
  return db
    .update(threadDeletionCleanups)
    .set({ nextAttemptAt: args.now, updatedAt: args.now })
    .where(
      and(
        eq(threadDeletionCleanups.projectId, args.projectId),
        isNull(threadDeletionCleanups.claimToken),
      ),
    )
    .run().changes;
}

export function listIncompleteThreadDeletionCleanups(
  db: DbQueryConnection,
  args: ListIncompleteThreadDeletionCleanupsArgs = {},
): ThreadDeletionCleanupRow[] {
  const predicates = [];
  if (args.hostId) {
    predicates.push(eq(threadDeletionCleanups.hostId, args.hostId));
  }
  if (args.projectId) {
    predicates.push(eq(threadDeletionCleanups.projectId, args.projectId));
  }
  if (args.threadId) {
    predicates.push(eq(threadDeletionCleanups.threadId, args.threadId));
  }
  return db
    .select()
    .from(threadDeletionCleanups)
    .where(predicates.length > 0 ? and(...predicates) : undefined)
    .orderBy(
      asc(threadDeletionCleanups.nextAttemptAt),
      asc(threadDeletionCleanups.createdAt),
      asc(threadDeletionCleanups.threadId),
    )
    .all();
}

export function hasIncompleteThreadDeletionCleanups(
  db: DbQueryConnection,
  args: HasIncompleteThreadDeletionCleanupsArgs,
): boolean {
  return Boolean(
    db
      .select({ threadId: threadDeletionCleanups.threadId })
      .from(threadDeletionCleanups)
      .where(eq(threadDeletionCleanups.projectId, args.projectId))
      .limit(1)
      .get(),
  );
}
