import { and, desc, eq, inArray } from "drizzle-orm";
import {
  computerUseActionProposalSchema,
  computerUseActionSchema,
  computerUseRunSchema,
  type ComputerUseAction,
  type ComputerUseActionProposal,
  type ComputerUseActionStatus,
  type ComputerUseFailureCode,
  type ComputerUseRun,
  type ComputerUseRunStatus,
  type ComputerUseTarget,
} from "@bb/domain";
import type { DbConnection, DbTransaction } from "../connection.js";
import {
  createComputerUseActionId,
  createComputerUseRunId,
} from "../ids.js";
import { computerUseActions, computerUseRuns } from "../schema.js";

type ComputerUseReadConnection = DbConnection | DbTransaction;
type ComputerUseWriteConnection = DbConnection | DbTransaction;

export type ComputerUseRunRow = typeof computerUseRuns.$inferSelect;
export type ComputerUseActionRow = typeof computerUseActions.$inferSelect;

const ACTIVE_RUN_STATUSES: readonly ComputerUseRunStatus[] = [
  "planning",
  "awaiting-action-confirmation",
  "executing",
  "verifying",
  "paused",
];
const EXECUTING_ACTION_STATUSES: readonly ComputerUseActionStatus[] = [
  "executing",
  "verifying",
];

export interface CreateComputerUseRunInput {
  hostId: string;
  target: ComputerUseTarget;
  threadId: string;
}

export interface CreateComputerUseActionInput {
  approvalInteractionId: string | null;
  hostId: string;
  proposal: ComputerUseActionProposal;
  providerToolCallId: string;
  providerTurnId: string;
  runId: string;
  threadId: string;
}

export interface UpdateComputerUseRunStateArgs {
  allowedCurrentStatuses: readonly ComputerUseRunStatus[];
  completedAt: number | null;
  currentActionId: string | null;
  failureCode: ComputerUseFailureCode | null;
  failureMessage: string | null;
  id: string;
  status: ComputerUseRunStatus;
}

export interface UpdateComputerUseActionStateArgs {
  allowedCurrentStatuses: readonly ComputerUseActionStatus[];
  approvalInteractionId?: string | null;
  completedAt: number | null;
  failureCode: ComputerUseFailureCode | null;
  failureMessage: string | null;
  id: string;
  startedAt?: number | null;
  status: ComputerUseActionStatus;
  verificationSummary: string | null;
}

function toComputerUseRun(row: ComputerUseRunRow): ComputerUseRun {
  return computerUseRunSchema.parse({
    id: row.id,
    threadId: row.threadId,
    hostId: row.hostId,
    target: {
      appId: row.appId,
      appDisplayName: row.appDisplayName,
    },
    status: row.status,
    currentActionId: row.currentActionId,
    failureCode: row.failureCode,
    failureMessage: row.failureMessage,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    completedAt: row.completedAt,
  });
}

function toComputerUseAction(row: ComputerUseActionRow): ComputerUseAction {
  const proposal = computerUseActionProposalSchema.parse(
    JSON.parse(row.proposalJson),
  );
  return computerUseActionSchema.parse({
    id: row.id,
    runId: row.runId,
    threadId: row.threadId,
    hostId: row.hostId,
    providerTurnId: row.providerTurnId,
    providerToolCallId: row.providerToolCallId,
    kind: row.kind,
    risk: row.risk,
    status: row.status,
    proposal,
    approvalInteractionId: row.approvalInteractionId,
    verificationSummary: row.verificationSummary,
    failureCode: row.failureCode,
    failureMessage: row.failureMessage,
    createdAt: row.createdAt,
    startedAt: row.startedAt,
    completedAt: row.completedAt,
  });
}

export function createComputerUseRun(
  db: ComputerUseWriteConnection,
  input: CreateComputerUseRunInput,
): ComputerUseRun {
  const now = Date.now();
  const row = db
    .insert(computerUseRuns)
    .values({
      id: createComputerUseRunId(),
      threadId: input.threadId,
      hostId: input.hostId,
      appId: input.target.appId,
      appDisplayName: input.target.appDisplayName,
      status: "planning",
      currentActionId: null,
      failureCode: null,
      failureMessage: null,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    })
    .returning()
    .get();
  return toComputerUseRun(row);
}

export function getComputerUseRun(
  db: ComputerUseReadConnection,
  id: string,
): ComputerUseRun | null {
  const row = db
    .select()
    .from(computerUseRuns)
    .where(eq(computerUseRuns.id, id))
    .get();
  return row ? toComputerUseRun(row) : null;
}

export function getActiveComputerUseRunForThread(
  db: ComputerUseReadConnection,
  threadId: string,
): ComputerUseRun | null {
  const row = db
    .select()
    .from(computerUseRuns)
    .where(
      and(
        eq(computerUseRuns.threadId, threadId),
        inArray(computerUseRuns.status, [...ACTIVE_RUN_STATUSES]),
      ),
    )
    .orderBy(desc(computerUseRuns.updatedAt), desc(computerUseRuns.id))
    .get();
  return row ? toComputerUseRun(row) : null;
}

export function getLatestComputerUseRunForThread(
  db: ComputerUseReadConnection,
  threadId: string,
): ComputerUseRun | null {
  const active = getActiveComputerUseRunForThread(db, threadId);
  if (active) return active;
  const row = db
    .select()
    .from(computerUseRuns)
    .where(eq(computerUseRuns.threadId, threadId))
    .orderBy(desc(computerUseRuns.updatedAt), desc(computerUseRuns.id))
    .get();
  return row ? toComputerUseRun(row) : null;
}

export function createComputerUseAction(
  db: ComputerUseWriteConnection,
  input: CreateComputerUseActionInput,
): ComputerUseAction {
  const now = Date.now();
  const proposal = computerUseActionProposalSchema.parse(input.proposal);
  const row = db
    .insert(computerUseActions)
    .values({
      id: createComputerUseActionId(),
      runId: input.runId,
      threadId: input.threadId,
      hostId: input.hostId,
      providerTurnId: input.providerTurnId,
      providerToolCallId: input.providerToolCallId,
      kind: "scroll",
      risk: "reversible",
      status: "awaiting-confirmation",
      proposalJson: JSON.stringify(proposal),
      approvalInteractionId: input.approvalInteractionId,
      verificationSummary: null,
      failureCode: null,
      failureMessage: null,
      createdAt: now,
      startedAt: null,
      completedAt: null,
    })
    .returning()
    .get();
  return toComputerUseAction(row);
}

export function getComputerUseAction(
  db: ComputerUseReadConnection,
  id: string,
): ComputerUseAction | null {
  const row = db
    .select()
    .from(computerUseActions)
    .where(eq(computerUseActions.id, id))
    .get();
  return row ? toComputerUseAction(row) : null;
}

export function getComputerUseActionByToolCall(
  db: ComputerUseReadConnection,
  args: { providerToolCallId: string; threadId: string },
): ComputerUseAction | null {
  const row = db
    .select()
    .from(computerUseActions)
    .where(
      and(
        eq(computerUseActions.threadId, args.threadId),
        eq(computerUseActions.providerToolCallId, args.providerToolCallId),
      ),
    )
    .get();
  return row ? toComputerUseAction(row) : null;
}

export function listComputerUseActionsForRun(
  db: ComputerUseReadConnection,
  runId: string,
  options: { limit?: number; offset?: number } = {},
): ComputerUseAction[] {
  const query = db
    .select()
    .from(computerUseActions)
    .where(eq(computerUseActions.runId, runId))
    .orderBy(desc(computerUseActions.createdAt), desc(computerUseActions.id));
  const rows =
    options.limit === undefined
      ? query.all()
      : query.limit(options.limit).offset(options.offset ?? 0).all();
  return rows.map(toComputerUseAction);
}

export function listComputerUseActionsForThread(
  db: ComputerUseReadConnection,
  threadId: string,
  options: { limit: number; offset: number },
): ComputerUseAction[] {
  return db
    .select()
    .from(computerUseActions)
    .where(eq(computerUseActions.threadId, threadId))
    .orderBy(desc(computerUseActions.createdAt), desc(computerUseActions.id))
    .limit(options.limit)
    .offset(options.offset)
    .all()
    .map(toComputerUseAction);
}

export function listExecutingComputerUseActions(
  db: ComputerUseReadConnection,
  hostId?: string,
): ComputerUseAction[] {
  return db
    .select()
    .from(computerUseActions)
    .where(
      and(
        inArray(computerUseActions.status, [...EXECUTING_ACTION_STATUSES]),
        hostId ? eq(computerUseActions.hostId, hostId) : undefined,
      ),
    )
    .all()
    .map(toComputerUseAction);
}

export function listAwaitingComputerUseActions(
  db: ComputerUseReadConnection,
): ComputerUseAction[] {
  return db
    .select()
    .from(computerUseActions)
    .where(eq(computerUseActions.status, "awaiting-confirmation"))
    .all()
    .map(toComputerUseAction);
}

export function updateComputerUseRunState(
  db: ComputerUseWriteConnection,
  args: UpdateComputerUseRunStateArgs,
): ComputerUseRun | null {
  const row = db
    .update(computerUseRuns)
    .set({
      status: args.status,
      currentActionId: args.currentActionId,
      failureCode: args.failureCode,
      failureMessage: args.failureMessage,
      completedAt: args.completedAt,
      updatedAt: Date.now(),
    })
    .where(
      and(
        eq(computerUseRuns.id, args.id),
        inArray(computerUseRuns.status, [...args.allowedCurrentStatuses]),
      ),
    )
    .returning()
    .get();
  return row ? toComputerUseRun(row) : null;
}

export function updateComputerUseActionState(
  db: ComputerUseWriteConnection,
  args: UpdateComputerUseActionStateArgs,
): ComputerUseAction | null {
  const row = db
    .update(computerUseActions)
    .set({
      status: args.status,
      ...(args.approvalInteractionId !== undefined
        ? { approvalInteractionId: args.approvalInteractionId }
        : {}),
      ...(args.startedAt !== undefined ? { startedAt: args.startedAt } : {}),
      completedAt: args.completedAt,
      verificationSummary: args.verificationSummary,
      failureCode: args.failureCode,
      failureMessage: args.failureMessage,
    })
    .where(
      and(
        eq(computerUseActions.id, args.id),
        inArray(computerUseActions.status, [
          ...args.allowedCurrentStatuses,
        ]),
      ),
    )
    .returning()
    .get();
  return row ? toComputerUseAction(row) : null;
}

export function failInterruptedComputerUseExecutions(
  db: ComputerUseWriteConnection,
  args: {
    failureCode: "host-disconnected" | "server-restarted";
    failureMessage: string;
    hostId?: string;
  },
): { actionCount: number; runCount: number } {
  const now = Date.now();
  const actions = db
    .update(computerUseActions)
    .set({
      status: "failed",
      failureCode: args.failureCode,
      failureMessage: args.failureMessage,
      completedAt: now,
    })
    .where(
      and(
        inArray(computerUseActions.status, [...EXECUTING_ACTION_STATUSES]),
        args.hostId ? eq(computerUseActions.hostId, args.hostId) : undefined,
      ),
    )
    .returning({ id: computerUseActions.id })
    .all();
  const runs = db
    .update(computerUseRuns)
    .set({
      status: "failed",
      currentActionId: null,
      failureCode: args.failureCode,
      failureMessage: args.failureMessage,
      completedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        inArray(computerUseRuns.status, ["executing", "verifying"]),
        args.hostId ? eq(computerUseRuns.hostId, args.hostId) : undefined,
      ),
    )
    .returning({ id: computerUseRuns.id })
    .all();
  return { actionCount: actions.length, runCount: runs.length };
}
