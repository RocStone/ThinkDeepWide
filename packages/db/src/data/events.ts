import {
  and,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  max,
  notExists,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type {
  ClientTurnRequestId,
  PromptInput,
  ThreadEvent,
  StoredThreadEventDataForType,
  SystemThreadInterruptedReason,
  ThreadEventItemType,
  ThreadEventScope,
  ThreadEventScopeKind,
  ThreadEventType,
} from "@bb/domain";
import {
  LOCAL_AGENT_TASK_TYPE,
  LOCAL_BASH_TASK_TYPE,
  LOCAL_SUBAGENT_TASK_TYPE,
  LOCAL_WORKFLOW_TASK_TYPE,
  THREAD_CONTEXT_CLEAR_OPERATION,
  clientTurnRequestIdSchema,
  getThreadEventScopeTurnId,
  parseStoredThreadEvent,
  systemThreadInterruptedReasonSchema,
  threadTurnInitiatorSchema,
} from "@bb/domain";
import type {
  DbConnection,
  DbQueryConnection,
  DbTransaction,
} from "../connection.js";
import { alias, unionAll } from "drizzle-orm/sqlite-core";
import type { DbNotifier } from "../notifier.js";
import {
  environments,
  events,
  promptHistoryEntries,
  threadDynamicContextFileStates,
  threadSearchSegments,
  threads,
} from "../schema.js";
import { createEventId } from "../ids.js";
import { truncatedEventDataColumn } from "./event-output-truncation.js";
import { deriveStoredEventItemFieldsFromSource } from "../stored-event-item-fields.js";
import {
  upsertThreadSearchSegments,
  type UpsertThreadSearchSegmentInput,
} from "./threads.js";

const STORED_EVENT_SEQUENCE_LOOKUP_CHUNK_SIZE = 250;
export const STORED_TIMELINE_BYTE_PREFLIGHT_EVENT_LIMIT = 2_000;
const SQLITE_MAX_VARIABLE_NUMBER = 32_766;
const CLIENT_TURN_REQUEST_KEY_BATCH_SIZE = 995;
const RESOLVED_ITEM_DELTA_PRUNE_BATCH_SIZE = 500;

interface QueryInSqliteVariableBatchesArgs<TValue, TRow> {
  dedupeKey: (value: TValue) => string;
  fixedVariableCount: number;
  maximumValueCount?: number;
  queryBatch: (values: readonly TValue[]) => readonly TRow[];
  values: readonly TValue[];
  variableCountPerValue: number;
}

export function queryInSqliteVariableBatches<TValue, TRow>(
  args: QueryInSqliteVariableBatchesArgs<TValue, TRow>,
): TRow[] {
  const values = [
    ...new Map(
      args.values.map((value) => [args.dedupeKey(value), value]),
    ).values(),
  ];
  if (values.length === 0) {
    return [];
  }
  const variableBatchSize = Math.floor(
    (SQLITE_MAX_VARIABLE_NUMBER - args.fixedVariableCount) /
      args.variableCountPerValue,
  );
  const batchSize = Math.min(
    variableBatchSize,
    args.maximumValueCount ?? variableBatchSize,
  );
  if (batchSize < 1) {
    throw new Error("The fixed SQL variables exceed the SQLite limit");
  }

  const rows: TRow[] = [];
  for (let offset = 0; offset < values.length; offset += batchSize) {
    rows.push(...args.queryBatch(values.slice(offset, offset + batchSize)));
  }
  return rows;
}

const isRootTurnStartedEventData = isNull(events.parentToolCallId);
const isNotNestedTurnUsageEvent = sql`NOT EXISTS (
  SELECT 1
  FROM events AS nested_turn_started
  WHERE nested_turn_started.thread_id = ${events.threadId}
    AND nested_turn_started.turn_id = ${events.turnId}
    AND nested_turn_started.type = 'turn/started'
    AND nested_turn_started.parent_tool_call_id IS NOT NULL
)`;

function isNotSupersededBackgroundTaskProgress(
  snapshotBeforeSequence: number | undefined,
): SQL {
  return sql`NOT (
    ${events.type} = 'item/backgroundTask/progress'
    AND EXISTS (
      SELECT 1
      FROM events AS newer_task_state
      WHERE newer_task_state.thread_id = ${events.threadId}
        AND newer_task_state.item_kind = 'backgroundTask'
        AND newer_task_state.item_id = ${events.itemId}
        AND newer_task_state.type IN ('item/backgroundTask/progress', 'item/backgroundTask/completed')
        AND newer_task_state.sequence > ${events.sequence}
        ${snapshotBeforeSequence === undefined ? sql`` : sql`AND newer_task_state.sequence < ${snapshotBeforeSequence}`}
    )
  )`;
}

export interface InsertEventInput {
  threadId: string;
  environmentId?: string | null;
  scope: ThreadEventScope;
  providerThreadId?: string | null;
  sequence: number;
  type: ThreadEventType;
  itemId: string | null;
  itemKind: ThreadEventItemType | null;
  parentToolCallId: string | null;
  createdAt?: number;
  data: string;
}

export interface InsertEventsResult {
  insertedCount: number;
  insertedInputIndexes: number[];
}

export interface AppendDaemonEventInput {
  data: string;
  environmentId: string | null;
  itemId: string | null;
  itemKind: ThreadEventItemType | null;
  parentToolCallId: string | null;
  providerThreadId: string | null;
  scope: ThreadEventScope;
  threadId: string;
  type: ThreadEventType;
}

export interface AcceptedDaemonEvent {
  createdAt: number;
  sequence: number;
  threadId: string;
}

export interface AppendDaemonEventsResult {
  acceptedEvents: AcceptedDaemonEvent[];
  insertedInputIndexes: number[];
  skippedTurnUnstartedInputIndexes: number[];
}

interface ItemLifecycleLookupKey {
  itemId: string;
  threadId: string;
}

interface LatestItemLifecycleRow extends ItemLifecycleLookupKey {
  type: "item/started" | "item/completed" | "item/backgroundTask/completed";
}

const TERMINAL_ITEM_EVENT_TYPES = [
  "item/completed",
  "item/backgroundTask/completed",
] as const satisfies readonly ThreadEventType[];

function isTerminalItemEventType(
  type: ThreadEventType,
): type is (typeof TERMINAL_ITEM_EVENT_TYPES)[number] {
  return type === "item/completed" || type === "item/backgroundTask/completed";
}

function buildItemLifecycleKey(args: ItemLifecycleLookupKey): string {
  return `${args.threadId}\0${args.itemId}`;
}

function collectTerminalItemLookupKeys(
  eventInputs: readonly AppendDaemonEventInput[],
): ItemLifecycleLookupKey[] {
  return eventInputs.flatMap((input) =>
    input.itemId !== null && isTerminalItemEventType(input.type)
      ? [{ itemId: input.itemId, threadId: input.threadId }]
      : [],
  );
}

function listLatestItemLifecycleRows(
  db: DbQueryConnection,
  lookupKeys: readonly ItemLifecycleLookupKey[],
): LatestItemLifecycleRow[] {
  return queryInSqliteVariableBatches({
    dedupeKey: buildItemLifecycleKey,
    fixedVariableCount: 0,
    queryBatch: (keys) => {
      const requestedValues = sql.join(
        keys.map((key) => sql`(${key.threadId}, ${key.itemId})`),
        sql`, `,
      );
      return db.all<LatestItemLifecycleRow>(sql`
        WITH requested_item(thread_id, item_id) AS (
          VALUES ${requestedValues}
        )
        SELECT
          lifecycle.thread_id AS threadId,
          lifecycle.item_id AS itemId,
          lifecycle.type AS type
        FROM requested_item requested
        JOIN ${events} AS lifecycle
          INDEXED BY events_item_lifecycle_thread_item_sequence_idx
          ON lifecycle.thread_id = requested.thread_id
          AND lifecycle.item_id = requested.item_id
        WHERE lifecycle.type IN (
          'item/started',
          'item/completed',
          'item/backgroundTask/completed'
        )
          AND lifecycle.sequence = (
            SELECT MAX(candidate.sequence)
            FROM ${events} AS candidate
              INDEXED BY events_item_lifecycle_thread_item_sequence_idx
            WHERE candidate.thread_id = requested.thread_id
              AND candidate.item_id = requested.item_id
              AND candidate.type IN (
                'item/started',
                'item/completed',
                'item/backgroundTask/completed'
              )
          )
      `);
    },
    values: lookupKeys,
    variableCountPerValue: 2,
  });
}

export interface MissingStoredTurnStartedDetails {
  eventType: ThreadEventType;
  scopeKind: ThreadEventScopeKind;
  threadId: string;
  turnId: string;
}

export class MissingStoredTurnStartedError extends Error {
  readonly details: MissingStoredTurnStartedDetails;

  constructor(details: MissingStoredTurnStartedDetails) {
    super(
      `Cannot append ${details.eventType} for turn ${details.turnId} before turn/started is stored`,
    );
    this.name = "MissingStoredTurnStartedError";
    this.details = details;
  }
}

export type AppendStoredThreadEventArgs<
  TType extends ThreadEventType = ThreadEventType,
> = {
  [TEventType in TType]: {
    data: StoredThreadEventDataForType<TEventType>;
    environmentId?: string | null;
    providerThreadId?: string | null;
    scope: ThreadEventScope;
    threadId: string;
    type: TEventType;
  };
}[TType];

export interface StoredTurnRequestEventRow {
  data: string;
  sequence: number;
  threadId: string;
  type: ThreadEventType;
}

export interface CompletedStoredTurnRow {
  threadId: string;
  turnId: string;
}

export interface DeleteThreadEventSuffixArgs {
  cutoffSequence: number;
  oldMaxSequence: number;
  threadId: string;
}

export interface DeleteThreadEventSuffixResult {
  deletedEventCount: number;
}

export function deleteThreadEventSuffixInTransaction(
  db: DbTransaction,
  args: DeleteThreadEventSuffixArgs,
): DeleteThreadEventSuffixResult {
  db.delete(promptHistoryEntries)
    .where(
      and(
        eq(promptHistoryEntries.threadId, args.threadId),
        gte(promptHistoryEntries.requestSequence, args.cutoffSequence),
        lte(promptHistoryEntries.requestSequence, args.oldMaxSequence),
      ),
    )
    .run();
  db.delete(threadSearchSegments)
    .where(
      and(
        eq(threadSearchSegments.threadId, args.threadId),
        gte(threadSearchSegments.sourceSeq, args.cutoffSequence),
        lte(threadSearchSegments.sourceSeq, args.oldMaxSequence),
      ),
    )
    .run();
  db.delete(threadDynamicContextFileStates)
    .where(eq(threadDynamicContextFileStates.threadId, args.threadId))
    .run();
  const result = db
    .delete(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        gte(events.sequence, args.cutoffSequence),
        lte(events.sequence, args.oldMaxSequence),
      ),
    )
    .run();
  return { deletedEventCount: result.changes };
}

export interface ListThreadIdsWithLatestHostDaemonRestartInterruptionArgs {
  threadIds: readonly string[];
}

export interface ListThreadTurnInterruptionEventStatesArgs {
  threadIds: readonly string[];
}

export interface ThreadTurnInterruptionEventState {
  activeTurnId: string | null;
  latestProviderThreadId: string | null;
  threadId: string;
}

export function insertEvents(
  db: DbQueryConnection,
  notifier: DbNotifier,
  eventInputs: InsertEventInput[],
): InsertEventsResult {
  if (eventInputs.length === 0) {
    return {
      insertedCount: 0,
      insertedInputIndexes: [],
    };
  }

  let insertedCount = 0;
  const insertedInputIndexes: number[] = [];

  const eventTypesByThreadId = new Map<string, Set<ThreadEventType>>();

  for (const [index, input] of eventInputs.entries()) {
    const id = createEventId();
    const createdAt = input.createdAt ?? Date.now();
    const turnId = getThreadEventScopeTurnId(input.scope) ?? null;
    const result = db.run(
      sql`INSERT OR IGNORE INTO events (id, thread_id, environment_id, scope_kind, turn_id, provider_thread_id, sequence, type, item_id, item_kind, parent_tool_call_id, data, created_at)
          VALUES (${id}, ${input.threadId}, ${input.environmentId ?? null}, ${input.scope.kind}, ${turnId}, ${input.providerThreadId ?? null}, ${input.sequence}, ${input.type}, ${input.itemId}, ${input.itemKind}, ${input.parentToolCallId}, ${input.data}, ${createdAt})`,
    );
    if (result.changes > 0) {
      insertedCount++;
      insertedInputIndexes.push(index);
      const eventTypes = eventTypesByThreadId.get(input.threadId);
      if (eventTypes) {
        eventTypes.add(input.type);
      } else {
        eventTypesByThreadId.set(input.threadId, new Set([input.type]));
      }
    }
  }

  for (const [threadId, eventTypes] of eventTypesByThreadId) {
    notifier.notifyThread(threadId, ["events-appended"], {
      eventTypes: Array.from(eventTypes),
    });
  }

  return {
    insertedCount,
    insertedInputIndexes,
  };
}

function buildThreadTurnKey(args: ThreadTurnKey): string {
  return `${args.threadId}\0${args.turnId}`;
}

function listUniqueThreadTurnKeys(
  keys: readonly ThreadTurnKey[],
): ThreadTurnKey[] {
  const uniqueKeys: ThreadTurnKey[] = [];
  const seenKeys = new Set<string>();

  for (const key of keys) {
    const lookupKey = buildThreadTurnKey(key);
    if (seenKeys.has(lookupKey)) {
      continue;
    }
    seenKeys.add(lookupKey);
    uniqueKeys.push(key);
  }

  return uniqueKeys;
}

function collectDaemonTurnStartLookupKeys(
  eventInputs: readonly AppendDaemonEventInput[],
): ThreadTurnKey[] {
  const keys: ThreadTurnKey[] = [];

  for (const input of eventInputs) {
    const turnId = getThreadEventScopeTurnId(input.scope);
    if (turnId === undefined) {
      continue;
    }
    keys.push({ threadId: input.threadId, turnId });
  }

  return keys;
}

function listStoredTurnStartedKeySet(
  db: DbQueryConnection,
  keys: readonly ThreadTurnKey[],
): Set<string> {
  return new Set(
    listStoredTurnStartedKeys(db, { keys }).map((key) =>
      buildThreadTurnKey(key),
    ),
  );
}

function listStoredTurnInputAcceptedKeySet(
  db: DbQueryConnection,
  keys: readonly ThreadTurnKey[],
): Set<string> {
  if (keys.length === 0) {
    return new Set();
  }

  const storedKeys = new Set<string>();
  const uniqueKeys = listUniqueThreadTurnKeys(keys);
  for (
    let offset = 0;
    offset < uniqueKeys.length;
    offset += STORED_EVENT_SEQUENCE_LOOKUP_CHUNK_SIZE
  ) {
    const turnConditions = uniqueKeys
      .slice(offset, offset + STORED_EVENT_SEQUENCE_LOOKUP_CHUNK_SIZE)
      .map((key) =>
        and(eq(events.threadId, key.threadId), eq(events.turnId, key.turnId)),
      );
    const rows = db
      .select({
        data: events.data,
        threadId: events.threadId,
        turnId: events.turnId,
      })
      .from(events)
      .where(and(eq(events.type, "turn/input/accepted"), or(...turnConditions)))
      .all();
    for (const row of rows) {
      if (row.turnId === null) {
        continue;
      }
      const clientRequestId = readDaemonAcceptedInputClientRequestId(row.data);
      if (clientRequestId !== null) {
        storedKeys.add(
          buildThreadTurnAcceptedInputKey({
            clientRequestId,
            threadId: row.threadId,
            turnId: row.turnId,
          }),
        );
      }
    }
  }
  return storedKeys;
}

interface ThreadTurnAcceptedInputKey extends ThreadTurnKey {
  clientRequestId: string;
}

function buildThreadTurnAcceptedInputKey(
  args: ThreadTurnAcceptedInputKey,
): string {
  return `${buildThreadTurnKey(args)}\0${args.clientRequestId}`;
}

function readDaemonAcceptedInputClientRequestId(data: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  if (!isStoredEventPayload(parsed)) {
    return null;
  }
  return typeof parsed.clientRequestId === "string" &&
    parsed.clientRequestId.length > 0
    ? parsed.clientRequestId
    : null;
}

const ORPHAN_DROPPABLE_TURN_EVENT_TYPES: ReadonlySet<ThreadEventType> = new Set(
  [
    "thread/tokenUsage/updated",
    "thread/contextWindowUsage/updated",
    "provider/unhandled",
  ],
);

type DaemonTurnStartDisposition =
  | "append"
  | "skip-duplicate-turn-start"
  | "skip-orphan-snapshot";

function resolveDaemonTurnStartDisposition(
  input: AppendDaemonEventInput,
  startedTurnKeys: ReadonlySet<string>,
): DaemonTurnStartDisposition {
  const turnId = getThreadEventScopeTurnId(input.scope);
  if (turnId === undefined) {
    return "append";
  }

  const key = buildThreadTurnKey({ threadId: input.threadId, turnId });
  if (input.type === "turn/started") {
    return startedTurnKeys.has(key) ? "skip-duplicate-turn-start" : "append";
  }

  if (startedTurnKeys.has(key)) {
    return "append";
  }

  if (ORPHAN_DROPPABLE_TURN_EVENT_TYPES.has(input.type)) {
    return "skip-orphan-snapshot";
  }

  throw new MissingStoredTurnStartedError({
    eventType: input.type,
    scopeKind: input.scope.kind,
    threadId: input.threadId,
    turnId,
  });
}

function isStoredEventPayload(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractVisiblePromptText(input: readonly PromptInput[]): string {
  return input
    .filter((part) => part.visibility !== "agent-only")
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n")
    .trim();
}

function buildThreadEventSearchSegment(args: {
  sequence: number;
  sourceKind: UpsertThreadSearchSegmentInput["sourceKind"];
  text: string;
  threadId: string;
}): UpsertThreadSearchSegmentInput[] {
  const text = args.text.trim();
  if (text.length === 0) {
    return [];
  }
  return [
    {
      threadId: args.threadId,
      sourceKind: args.sourceKind,
      sourceKey: `event:${args.sequence}`,
      sourceSeq: args.sequence,
      text,
    },
  ];
}

function listThreadSearchSegmentsForStoredEventArgs(args: {
  eventArgs: AppendStoredThreadEventArgs;
  sequence: number;
}): UpsertThreadSearchSegmentInput[] {
  switch (args.eventArgs.type) {
    case "client/turn/requested":
      return buildThreadEventSearchSegment({
        threadId: args.eventArgs.threadId,
        sequence: args.sequence,
        sourceKind: "user_message",
        text: extractVisiblePromptText(args.eventArgs.data.input),
      });
    case "item/completed":
      if (args.eventArgs.data.item.type !== "agentMessage") {
        return [];
      }
      return buildThreadEventSearchSegment({
        threadId: args.eventArgs.threadId,
        sequence: args.sequence,
        sourceKind: "assistant_message",
        text: args.eventArgs.data.item.text,
      });
    case "system/manager/user_message":
      return buildThreadEventSearchSegment({
        threadId: args.eventArgs.threadId,
        sequence: args.sequence,
        sourceKind: "system_message",
        text: args.eventArgs.data.text,
      });
    default:
      return [];
  }
}

function listThreadSearchSegmentsForThreadEvent(args: {
  event: ThreadEvent;
  sequence: number;
}): UpsertThreadSearchSegmentInput[] {
  switch (args.event.type) {
    case "client/turn/requested":
      return buildThreadEventSearchSegment({
        threadId: args.event.threadId,
        sequence: args.sequence,
        sourceKind: "user_message",
        text: extractVisiblePromptText(args.event.input),
      });
    case "item/completed":
      if (args.event.item.type !== "agentMessage") {
        return [];
      }
      return buildThreadEventSearchSegment({
        threadId: args.event.threadId,
        sequence: args.sequence,
        sourceKind: "assistant_message",
        text: args.event.item.text,
      });
    case "system/manager/user_message":
      return buildThreadEventSearchSegment({
        threadId: args.event.threadId,
        sequence: args.sequence,
        sourceKind: "system_message",
        text: args.event.text,
      });
    default:
      return [];
  }
}

function parseDaemonThreadEvent(
  input: AppendDaemonEventInput,
): ThreadEvent | null {
  let data: unknown;
  try {
    data = JSON.parse(input.data);
  } catch {
    return null;
  }
  if (!isStoredEventPayload(data)) {
    return null;
  }
  try {
    return parseStoredThreadEvent({
      data,
      providerThreadId: input.providerThreadId,
      scope: input.scope,
      threadId: input.threadId,
      type: input.type,
    });
  } catch {
    return null;
  }
}

export function appendDaemonEventsInTransaction(
  db: DbTransaction,
  eventInputs: readonly AppendDaemonEventInput[],
): AppendDaemonEventsResult {
  if (eventInputs.length === 0) {
    return {
      acceptedEvents: [],
      insertedInputIndexes: [],
      skippedTurnUnstartedInputIndexes: [],
    };
  }

  const threadIds = [...new Set(eventInputs.map((input) => input.threadId))];
  const highWaterMarks = getHighWaterMarks(db, threadIds);
  const nextSequencesByThreadId = new Map(
    threadIds.map((threadId) => [
      threadId,
      (highWaterMarks[threadId] ?? 0) + 1,
    ]),
  );
  const acceptedEvents: AcceptedDaemonEvent[] = [];
  const insertedInputIndexes: number[] = [];
  const skippedTurnUnstartedInputIndexes: number[] = [];

  const startedTurnKeys = listStoredTurnStartedKeySet(
    db,
    collectDaemonTurnStartLookupKeys(eventInputs),
  );
  const acceptedInputKeys = listStoredTurnInputAcceptedKeySet(
    db,
    collectDaemonTurnStartLookupKeys(eventInputs),
  );
  const settledItemKeys = new Set(
    listLatestItemLifecycleRows(db, collectTerminalItemLookupKeys(eventInputs))
      .filter((row) => isTerminalItemEventType(row.type))
      .map(buildItemLifecycleKey),
  );
  const now = Date.now();
  for (const [index, input] of eventInputs.entries()) {
    const turnStartDisposition = resolveDaemonTurnStartDisposition(
      input,
      startedTurnKeys,
    );
    if (turnStartDisposition === "skip-orphan-snapshot") {
      skippedTurnUnstartedInputIndexes.push(index);
      continue;
    }
    if (turnStartDisposition === "skip-duplicate-turn-start") {
      continue;
    }

    const turnId = getThreadEventScopeTurnId(input.scope) ?? null;
    const acceptedInputKey =
      input.type === "turn/input/accepted" && turnId !== null
        ? readDaemonAcceptedInputClientRequestId(input.data)
        : null;
    const acceptedInputLookupKey =
      acceptedInputKey === null || turnId === null
        ? null
        : buildThreadTurnAcceptedInputKey({
            clientRequestId: acceptedInputKey,
            threadId: input.threadId,
            turnId,
          });
    if (
      acceptedInputLookupKey !== null &&
      acceptedInputKeys.has(acceptedInputLookupKey)
    ) {
      continue;
    }
    const itemLifecycleKey =
      input.itemId === null
        ? null
        : buildItemLifecycleKey({
            itemId: input.itemId,
            threadId: input.threadId,
          });
    if (input.type === "item/started" && itemLifecycleKey !== null) {
      settledItemKeys.delete(itemLifecycleKey);
    } else if (
      isTerminalItemEventType(input.type) &&
      itemLifecycleKey !== null
    ) {
      if (settledItemKeys.has(itemLifecycleKey)) {
        continue;
      }
      settledItemKeys.add(itemLifecycleKey);
    }

    const sequence = nextSequencesByThreadId.get(input.threadId);
    if (sequence === undefined) {
      throw new Error(`Missing event sequence for thread: ${input.threadId}`);
    }
    db.run(
      sql`INSERT INTO events
        (id, thread_id, environment_id, scope_kind, turn_id, provider_thread_id, sequence, type, item_id, item_kind, parent_tool_call_id, data, created_at)
        VALUES (
          ${createEventId()},
          ${input.threadId},
          ${input.environmentId},
          ${input.scope.kind},
          ${turnId},
          ${input.providerThreadId},
          ${sequence},
          ${input.type},
          ${input.itemId},
          ${input.itemKind},
          ${input.parentToolCallId},
          ${input.data},
          ${now}
        )`,
    );
    const event = parseDaemonThreadEvent(input);
    if (event !== null) {
      upsertThreadSearchSegments(db, {
        updatedAt: now,
        segments: listThreadSearchSegmentsForThreadEvent({
          event,
          sequence,
        }),
      });
    }

    const acceptedEvent: AcceptedDaemonEvent = {
      createdAt: now,
      sequence,
      threadId: input.threadId,
    };
    acceptedEvents.push(acceptedEvent);
    insertedInputIndexes.push(index);
    if (input.type === "turn/started") {
      const turnId = getThreadEventScopeTurnId(input.scope);
      if (turnId !== undefined) {
        startedTurnKeys.add(
          buildThreadTurnKey({ threadId: input.threadId, turnId }),
        );
      }
    }
    if (acceptedInputLookupKey !== null) {
      acceptedInputKeys.add(acceptedInputLookupKey);
    }
    nextSequencesByThreadId.set(input.threadId, sequence + 1);
  }

  return {
    acceptedEvents,
    insertedInputIndexes,
    skippedTurnUnstartedInputIndexes,
  };
}

export interface CopyStoredThreadEventsArgs {
  rows: readonly StoredEventRow[];
  targetEnvironmentId: string | null;
  targetThreadId: string;
}

export function copyStoredThreadEventsInTransaction(
  db: DbTransaction,
  args: CopyStoredThreadEventsArgs,
): number {
  if (args.rows.length === 0) {
    return 0;
  }
  const highWaterMarks = getHighWaterMarks(db, [args.targetThreadId]);
  let sequence = (highWaterMarks[args.targetThreadId] ?? 0) + 1;
  const now = Date.now();
  for (const row of args.rows) {
    db.run(
      sql`INSERT INTO events
        (id, thread_id, environment_id, scope_kind, turn_id, provider_thread_id, sequence, type, item_id, item_kind, parent_tool_call_id, data, created_at)
        VALUES (
          ${createEventId()},
          ${args.targetThreadId},
          ${args.targetEnvironmentId},
          ${row.scopeKind},
          ${row.turnId},
          ${row.providerThreadId},
          ${sequence},
          ${row.type},
          ${row.itemId},
          ${row.itemKind},
          ${row.parentToolCallId},
          ${row.data},
          ${row.createdAt}
        )`,
    );
    const event = parseDaemonThreadEvent({
      data: row.data,
      environmentId: args.targetEnvironmentId,
      itemId: row.itemId,
      itemKind: row.itemKind,
      parentToolCallId: row.parentToolCallId,
      providerThreadId: row.providerThreadId,
      scope:
        row.turnId === null
          ? { kind: "thread" }
          : { kind: "turn", turnId: row.turnId },
      threadId: args.targetThreadId,
      type: row.type,
    });
    if (event !== null) {
      upsertThreadSearchSegments(db, {
        updatedAt: now,
        segments: listThreadSearchSegmentsForThreadEvent({
          event,
          sequence,
        }),
      });
    }
    sequence += 1;
  }
  return args.rows.length;
}

export function appendStoredThreadEventInTransaction<
  TType extends ThreadEventType,
>(db: DbTransaction, args: AppendStoredThreadEventArgs<TType>): number;
export function appendStoredThreadEventInTransaction(
  db: DbTransaction,
  args: AppendStoredThreadEventArgs,
): number {
  const [sequence] = appendStoredThreadEventsInTransaction(db, [args]);
  if (sequence === undefined) {
    throw new Error("Expected one appended thread event sequence");
  }
  return sequence;
}

export function appendStoredThreadEventsInTransaction(
  db: DbTransaction,
  eventArgs: readonly AppendStoredThreadEventArgs[],
): number[] {
  if (eventArgs.length === 0) {
    return [];
  }

  const now = Date.now();
  const threadIds = [...new Set(eventArgs.map((args) => args.threadId))];
  const highWaterMarks = getHighWaterMarks(db, threadIds);
  const nextSequencesByThreadId = new Map(
    threadIds.map((threadId) => [
      threadId,
      (highWaterMarks[threadId] ?? 0) + 1,
    ]),
  );

  const sequences: number[] = [];
  for (const args of eventArgs) {
    const sequence = nextSequencesByThreadId.get(args.threadId);
    if (sequence === undefined) {
      throw new Error(`Missing event sequence for thread: ${args.threadId}`);
    }

    const itemFields = deriveStoredEventItemFieldsFromSource({
      type: args.type,
      item: "item" in args.data ? args.data.item : undefined,
      itemId: "itemId" in args.data ? args.data.itemId : undefined,
      parentToolCallId:
        "parentToolCallId" in args.data
          ? args.data.parentToolCallId
          : undefined,
    });
    const turnId = getThreadEventScopeTurnId(args.scope) ?? null;

    db.run(
      sql`INSERT INTO events
        (id, thread_id, environment_id, scope_kind, turn_id, provider_thread_id, sequence, type, item_id, item_kind, parent_tool_call_id, data, created_at)
        VALUES (
          ${createEventId()},
          ${args.threadId},
          ${args.environmentId ?? null},
          ${args.scope.kind},
          ${turnId},
          ${args.providerThreadId ?? null},
          ${sequence},
          ${args.type},
          ${itemFields.itemId},
          ${itemFields.itemKind},
          ${itemFields.parentToolCallId},
          ${JSON.stringify(args.data)},
          ${now}
        )`,
    );
    upsertThreadSearchSegments(db, {
      updatedAt: now,
      segments: listThreadSearchSegmentsForStoredEventArgs({
        eventArgs: args,
        sequence,
      }),
    });

    sequences.push(sequence);
    nextSequencesByThreadId.set(args.threadId, sequence + 1);
  }

  return sequences;
}

export function appendStoredThreadEvent<TType extends ThreadEventType>(
  db: DbConnection,
  notifier: DbNotifier,
  args: AppendStoredThreadEventArgs<TType>,
): number;
export function appendStoredThreadEvent(
  db: DbConnection,
  notifier: DbNotifier,
  args: AppendStoredThreadEventArgs,
): number {
  const sequence = db.transaction(
    (tx) => appendStoredThreadEventInTransaction(tx, args),
    { behavior: "immediate" },
  );
  notifier.notifyThread(args.threadId, ["events-appended"], {
    eventTypes: [args.type],
  });
  return sequence;
}

export function getHighWaterMarks(
  db: DbQueryConnection,
  threadIds?: string[],
): Record<string, number> {
  const result: Record<string, number> = {};

  if (threadIds && threadIds.length > 0) {
    const rows = db
      .select({
        threadId: events.threadId,
        maxSeq: max(events.sequence),
      })
      .from(events)
      .where(inArray(events.threadId, threadIds))
      .groupBy(events.threadId)
      .all();
    for (const row of rows) {
      if (row.maxSeq != null) {
        result[row.threadId] = row.maxSeq;
      }
    }
  } else {
    const rows = db
      .select({
        threadId: events.threadId,
        maxSeq: max(events.sequence),
      })
      .from(events)
      .groupBy(events.threadId)
      .all();
    for (const row of rows) {
      if (row.maxSeq != null) {
        result[row.threadId] = row.maxSeq;
      }
    }
  }

  return result;
}

export interface ListEventsOptions {
  threadId: string;
  afterSequence?: number;
  limit?: number;
}

const storedEventRowFields = {
  createdAt: events.createdAt,
  data: events.data,
  id: events.id,
  itemId: events.itemId,
  itemKind: events.itemKind,
  parentToolCallId: events.parentToolCallId,
  providerThreadId: events.providerThreadId,
  scopeKind: events.scopeKind,
  sequence: events.sequence,
  threadId: events.threadId,
  turnId: events.turnId,
  type: events.type,
};

export type StoredEventRow = Pick<
  typeof events.$inferSelect,
  keyof typeof storedEventRowFields
>;

export type InlineOutputCharLimit = number | null;

function storedEventRowFieldsWithInlineOutputLimit(
  maxInlineOutputChars: InlineOutputCharLimit,
) {
  return maxInlineOutputChars === null
    ? storedEventRowFields
    : {
        ...storedEventRowFields,
        data: truncatedEventDataColumn(maxInlineOutputChars),
      };
}

export interface ListStoredEventRowsArgs {
  afterSequence?: number;
  beforeSequence?: number;
  limit?: number;
  order?: "asc" | "desc";
  threadId: string;
  types?: readonly ThreadEventType[];
}

export interface ListStoredEventRowsInRangeArgs {
  seqEnd: number;
  seqStart: number;
  threadId: string;
}

export interface FindStoredEventRowArgs {
  afterSequence?: number;
  threadId: string;
  type: ThreadEventType;
}

export interface ListStoredEventRowsByParentToolCallIdsArgs {
  beforeSequence?: number;
  snapshotBeforeSequence?: number;
  excludedTypes?: readonly ThreadEventType[];
  maxInlineOutputChars: InlineOutputCharLimit;
  parentToolCallIds: readonly string[];
  sequenceStart?: number;
  threadId: string;
}

export type GetStoredEventRowsByParentToolCallIdsDataBytesArgs =
  ListStoredEventRowsByParentToolCallIdsArgs;

export interface ListLatestThreadStateEventRowsByThreadIdsArgs {
  beforeSequence?: number;
  threadIds: readonly string[];
  kind: string;
}

export interface ListOpenTurnInputAcceptedRowsByThreadIdsArgs {
  threadIds: readonly string[];
}

export interface ThreadClientTurnRequestKey {
  requestId: ClientTurnRequestId;
  threadId: string;
}

export interface ListStoredClientTurnRequestRowsByKeysArgs {
  keys: readonly ThreadClientTurnRequestKey[];
}

export interface ListStoredToolCallRowsByItemIdsArgs {
  beforeSequence?: number;
  itemIds: readonly string[];
  maxInlineOutputChars: InlineOutputCharLimit;
  threadId: string;
}

export interface ListStoredTurnInputAcceptedRowsByClientRequestIdsArgs {
  afterSequence: number;
  beforeSequence?: number;
  clientRequestIds: readonly ClientTurnRequestId[];
  threadId: string;
}

export interface ListStoredTurnRejectedRowsByClientRequestIdsArgs {
  afterSequence: number;
  beforeSequence?: number;
  clientRequestIds: readonly ClientTurnRequestId[];
  threadId: string;
}

export interface ListStoredClientTurnRequestIdsInRangeArgs {
  seqEnd: number;
  seqStart: number;
  threadId: string;
}

export interface GetStoredTurnRequestEventForTurnArgs {
  threadId: string;
  turnId: string;
}

export interface FindLastRootStoredTurnStartedArgs {
  atOrBeforeSequence?: number;
  threadId: string;
}

export interface StoredTurnStartedKey {
  sequence: number;
  turnId: string;
}

export interface CompletedRootStoredTurn {
  completedSequence: number;
  startedSequence: number;
  turnId: string;
}

export interface ListStoredThreadProvisioningRowsByProvisioningIdArgs {
  provisioningId: string;
  threadId: string;
}

export interface GetLatestThreadInterruptedReasonArgs {
  threadId: string;
}

export interface ListStoredTurnStartedRowsByTurnIdsUpToSequenceArgs {
  sequenceCutoff: number;
  threadId: string;
  turnIds: readonly string[];
}

export interface ListStoredTurnCompletedRowsByTurnIdsArgs {
  beforeSequence?: number;
  threadId: string;
  turnIds: readonly string[];
}

export interface HasStoredTurnStartedArgs {
  threadId: string;
  turnId: string;
}

export interface ThreadTurnKey {
  threadId: string;
  turnId: string;
}

export interface ListStoredTurnStartedKeysArgs {
  keys: readonly ThreadTurnKey[];
}

export interface ListRecentStoredEventRowsArgs {
  beforeSequence?: number;
  excludedTypes?: readonly ThreadEventType[];
  maxInlineOutputChars: InlineOutputCharLimit;
  sequenceStart: number;
  threadId: string;
}

export interface ListStoredConversationOutlineEventRowsArgs {
  beforeSequence?: number;
  sequenceStart: number;
  threadId: string;
}

export interface GetLatestStoredConversationOutlineSequenceArgs {
  beforeSequence?: number;
  threadId: string;
}

export interface ListStoredTimelineWindowEventRowsArgs {
  beforeSequence?: number;
  snapshotBeforeSequence?: number;
  excludedTypes?: readonly ThreadEventType[];
  maxInlineOutputChars: InlineOutputCharLimit;
  sequenceStart: number;
  threadId: string;
}

export type GetStoredTimelineWindowEventDataBytesArgs =
  ListStoredTimelineWindowEventRowsArgs;

export interface FindStoredTimelineWindowByteBudgetFloorArgs extends ListStoredTimelineWindowEventRowsArgs {
  maxDataBytes: number;
}

export type StoredTimelineWindowByteBudgetFloor =
  | { eventDataBytes: number; kind: "fits" }
  | { eventDataBytes: number; kind: "floor"; sequenceStart: number }
  | {
      createdAt: number;
      eventDataBytes: number;
      hasOlderRows: boolean;
      kind: "single-event-too-large";
      sequenceStart: number;
      turnId: string | null;
    };

export interface ListContextWindowUsageRowsArgs {
  beforeSequence?: number;
  sequenceStart: number;
  threadId: string;
}

export interface GetLatestCompletedThreadContextClearSequenceArgs {
  atOrBeforeSequence?: number;
  threadId: string;
}

export interface GetLatestThreadOutputEventRowArgs {
  threadId: string;
}

export interface GetLatestThreadSystemErrorEventRowArgs {
  threadId: string;
}

export interface GetLatestThreadSequenceArgs {
  threadId: string;
}

export interface PruneThreadEventsBeforeSequenceArgs {
  sequenceCutoff: number;
  threadId: string;
  types: readonly ThreadEventType[];
}

export interface PruneContextWindowUsageEventsBeforeSequenceArgs {
  sequenceCutoff: number;
  threadId: string;
}

export interface PruneTokenUsageEventsBeforeSequenceArgs {
  sequenceCutoff: number;
  threadId: string;
}

export interface PruneResolvedItemDeltasArgs {
  threadId: string;
}

export interface PruneBackgroundTaskProgressEventsArgs {
  threadId: string;
}

export interface ListOpenBackgroundTaskItemRowsForHostArgs {
  hostId: string;
}

export interface ListOpenBackgroundTaskItemRowsForThreadArgs {
  threadId: string;
}

export interface OpenBackgroundTaskItemRow {
  data: string;
  environmentId: string | null;
  itemId: string;
  providerThreadId: string | null;
  threadId: string;
}

export function listEvents(db: DbConnection, options: ListEventsOptions) {
  const { threadId, afterSequence, limit } = options;

  if (afterSequence != null) {
    const q = db
      .select()
      .from(events)
      .where(
        sql`${events.threadId} = ${threadId} AND ${events.sequence} > ${afterSequence}`,
      )
      .orderBy(events.sequence);
    if (limit) return q.limit(limit).all();
    return q.all();
  }

  const q = db
    .select()
    .from(events)
    .where(eq(events.threadId, threadId))
    .orderBy(events.sequence);
  if (limit) return q.limit(limit).all();
  return q.all();
}

export function listStoredEventRows(
  db: DbConnection,
  args: ListStoredEventRowsArgs,
): StoredEventRow[] {
  if (args.types?.length === 0) {
    return [];
  }

  const limit = args.limit ?? Number.MAX_SAFE_INTEGER;
  const order = args.order ?? "asc";
  const listTypePage = (
    type: ThreadEventType | undefined,
  ): StoredEventRow[] => {
    return db
      .select(storedEventRowFields)
      .from(events)
      .where(
        and(
          eq(events.threadId, args.threadId),
          args.afterSequence === undefined
            ? undefined
            : gt(events.sequence, args.afterSequence),
          args.beforeSequence === undefined
            ? undefined
            : lt(events.sequence, args.beforeSequence),
          type === undefined ? undefined : eq(events.type, type),
        ),
      )
      .orderBy(order === "desc" ? desc(events.sequence) : events.sequence)
      .limit(limit)
      .all();
  };

  if (args.types === undefined) {
    return listTypePage(undefined);
  }

  const rowsByType = [...new Set(args.types)].map((type) => listTypePage(type));
  const offsets = rowsByType.map(() => 0);
  const merged: StoredEventRow[] = [];
  while (merged.length < limit) {
    let selectedTypeIndex = -1;
    let selectedRow: StoredEventRow | undefined;
    for (let typeIndex = 0; typeIndex < rowsByType.length; typeIndex += 1) {
      const row = rowsByType[typeIndex]?.[offsets[typeIndex] ?? 0];
      if (
        row !== undefined &&
        (selectedRow === undefined ||
          (order === "desc"
            ? row.sequence > selectedRow.sequence
            : row.sequence < selectedRow.sequence))
      ) {
        selectedTypeIndex = typeIndex;
        selectedRow = row;
      }
    }
    if (selectedRow === undefined || selectedTypeIndex === -1) break;
    merged.push(selectedRow);
    offsets[selectedTypeIndex] = (offsets[selectedTypeIndex] ?? 0) + 1;
  }
  return merged;
}

export function listStoredEventRowsInRange(
  db: DbConnection,
  args: ListStoredEventRowsInRangeArgs,
): StoredEventRow[] {
  return db
    .select(storedEventRowFields)
    .from(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        gte(events.sequence, args.seqStart),
        lte(events.sequence, args.seqEnd),
      ),
    )
    .orderBy(events.sequence)
    .all();
}

export function listLatestThreadStateEventRowsByThreadIds(
  db: DbQueryConnection,
  args: ListLatestThreadStateEventRowsByThreadIdsArgs,
): StoredEventRow[] {
  return queryInSqliteVariableBatches({
    dedupeKey: (threadId) => threadId,
    fixedVariableCount: 1,
    queryBatch: (threadIds) => {
      const stateTypes = [
        "thread/goal/updated",
        "thread/goal/cleared",
        "thread/extensionState/updated",
      ] as const satisfies readonly ThreadEventType[];
      const stateTypesPredicate = sql.raw(
        `IN (${stateTypes.map((type) => `'${type}'`).join(", ")})`,
      );
      const kindPredicate = sql`(
        candidate.type <> 'thread/extensionState/updated'
        OR json_extract(candidate.data, '$.kind') = ${args.kind}
      )`;
      const threadIdList = sql.join(
        threadIds.map((threadId) => sql`${threadId}`),
        sql`, `,
      );
      return db
        .select(storedEventRowFields)
        .from(events)
        .where(
          sql`${events}.rowid IN (
        SELECT latest_state.rowid
        FROM ${events} AS latest_state INDEXED BY events_thread_state_thread_sequence_idx
        WHERE latest_state.thread_id IN (${threadIdList})
          AND latest_state.type ${stateTypesPredicate}
          ${args.beforeSequence === undefined ? sql`` : sql`AND latest_state.sequence < ${args.beforeSequence}`}
          AND latest_state.sequence = (
            SELECT MAX(candidate.sequence)
            FROM ${events} AS candidate INDEXED BY events_thread_state_thread_sequence_idx
            WHERE candidate.thread_id = latest_state.thread_id
              AND candidate.type ${stateTypesPredicate}
              AND ${kindPredicate}
              ${args.beforeSequence === undefined ? sql`` : sql`AND candidate.sequence < ${args.beforeSequence}`}
          )
      )`,
        )
        .all();
    },

    values: args.threadIds,
    variableCountPerValue: 1,
  });
}

export function listOpenTurnInputAcceptedRowsByThreadIds(
  db: DbQueryConnection,
  args: ListOpenTurnInputAcceptedRowsByThreadIdsArgs,
): StoredEventRow[] {
  const rows = queryInSqliteVariableBatches({
    dedupeKey: (threadId) => threadId,
    fixedVariableCount: 3,
    queryBatch: (threadIds) => {
      const acceptedType = "turn/input/accepted" satisfies ThreadEventType;
      const completedType = "turn/completed" satisfies ThreadEventType;
      const interruptedType =
        "system/thread/interrupted" satisfies ThreadEventType;
      const completed = alias(events, "completed_turn_for_accepted_input");
      return db
        .select(storedEventRowFields)
        .from(events)
        .where(
          and(
            inArray(events.threadId, [...threadIds]),
            eq(events.type, acceptedType),
            isNotNull(events.turnId),
            sql`${events.sequence} > COALESCE((
          SELECT MAX(interrupted.sequence)
          FROM events interrupted
          WHERE interrupted.thread_id = ${events.threadId}
            AND interrupted.type = ${interruptedType}
        ), -1)`,
            notExists(
              db
                .select({ one: sql`1` })
                .from(completed)
                .where(
                  and(
                    eq(completed.threadId, events.threadId),
                    eq(completed.turnId, events.turnId),
                    eq(completed.type, completedType),
                  ),
                ),
            ),
          ),
        )
        .orderBy(events.threadId, events.sequence)
        .all();
    },
    values: args.threadIds,
    variableCountPerValue: 1,
  });
  return rows.sort(
    (left, right) =>
      left.threadId.localeCompare(right.threadId) ||
      left.sequence - right.sequence,
  );
}

export function listStoredClientTurnRequestRowsByKeys(
  db: DbQueryConnection,
  args: ListStoredClientTurnRequestRowsByKeysArgs,
): StoredEventRow[] {
  const rows = queryInSqliteVariableBatches({
    dedupeKey: (key) => `${key.threadId}\0${key.requestId}`,
    fixedVariableCount: 1,
    maximumValueCount: CLIENT_TURN_REQUEST_KEY_BATCH_SIZE,
    queryBatch: (keys) => {
      const requestType = "client/turn/requested" satisfies ThreadEventType;
      const keyConditions = keys.map((key) =>
        and(
          eq(events.threadId, key.threadId),
          sql`json_extract(${events.data}, '$.requestId') = ${key.requestId}`,
        ),
      );
      return db
        .select(storedEventRowFields)
        .from(events)
        .where(and(eq(events.type, requestType), or(...keyConditions)))
        .orderBy(events.threadId, events.sequence)
        .all();
    },
    values: args.keys,
    variableCountPerValue: 2,
  });
  return rows.sort(
    (left, right) =>
      left.threadId.localeCompare(right.threadId) ||
      left.sequence - right.sequence,
  );
}

export function findStoredEventRow(
  db: DbQueryConnection,
  args: FindStoredEventRowArgs,
): StoredEventRow | null {
  return (
    db
      .select(storedEventRowFields)
      .from(events)
      .where(
        args.afterSequence !== undefined
          ? and(
              eq(events.threadId, args.threadId),
              eq(events.type, args.type),
              gt(events.sequence, args.afterSequence),
            )
          : and(eq(events.threadId, args.threadId), eq(events.type, args.type)),
      )
      .orderBy(events.sequence)
      .limit(1)
      .get() ?? null
  );
}

export function listStoredEventRowsByParentToolCallIds(
  db: DbConnection,
  args: ListStoredEventRowsByParentToolCallIdsArgs,
): StoredEventRow[] {
  const conditions = storedEventRowsByParentToolCallIdsConditions(args);
  if (conditions === null) {
    return [];
  }

  return db
    .select(
      storedEventRowFieldsWithInlineOutputLimit(args.maxInlineOutputChars),
    )
    .from(events)
    .where(and(...conditions))
    .orderBy(events.sequence)
    .all();
}

function storedEventRowsByParentToolCallIdsConditions(
  args: ListStoredEventRowsByParentToolCallIdsArgs,
): SQL[] | null {
  const parentToolCallIds = [...new Set(args.parentToolCallIds)].filter(
    (parentToolCallId) => parentToolCallId.length > 0,
  );
  if (parentToolCallIds.length === 0) {
    return null;
  }

  const conditions: SQL[] = [
    eq(events.threadId, args.threadId),
    isNotSupersededBackgroundTaskProgress(args.snapshotBeforeSequence),
    inArray(events.parentToolCallId, parentToolCallIds),
  ];
  if (args.excludedTypes && args.excludedTypes.length > 0) {
    conditions.push(notInArray(events.type, [...args.excludedTypes]));
  }
  if (args.sequenceStart !== undefined) {
    conditions.push(gte(events.sequence, args.sequenceStart));
  }
  if (args.beforeSequence !== undefined) {
    conditions.push(lt(events.sequence, args.beforeSequence));
  }

  return conditions;
}

export function getStoredEventRowsByParentToolCallIdsDataBytes(
  db: DbConnection,
  args: GetStoredEventRowsByParentToolCallIdsDataBytesArgs,
): number {
  const conditions = storedEventRowsByParentToolCallIdsConditions(args);
  if (conditions === null) {
    return 0;
  }
  const data = storedTimelineWindowDataColumn(args.maxInlineOutputChars);
  const row = db
    .select({
      dataBytes: sql<number>`COALESCE(SUM(length(CAST(${data} AS BLOB))), 0)`,
    })
    .from(events)
    .where(and(...conditions))
    .get();
  return row?.dataBytes ?? 0;
}

export function listStoredDelegatingItemRowsByItemIds(
  db: DbConnection,
  args: ListStoredToolCallRowsByItemIdsArgs,
): StoredEventRow[] {
  const itemIds = [...new Set(args.itemIds)].filter(
    (itemId) => itemId.length > 0,
  );
  if (itemIds.length === 0) {
    return [];
  }

  return db
    .select(
      storedEventRowFieldsWithInlineOutputLimit(args.maxInlineOutputChars),
    )
    .from(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        inArray(events.itemId, itemIds),
        sql`${events.itemKind} IN ('toolCall', 'delegation')`,
        inArray(events.type, ["item/started", "item/completed"]),
        args.beforeSequence === undefined
          ? undefined
          : lt(events.sequence, args.beforeSequence),
      ),
    )
    .orderBy(events.sequence)
    .all();
}

export function isTimelineCursorSequencePresent(
  db: DbConnection,
  args: TimelineSegmentAnchorLookupArgs,
): boolean {
  const row = db
    .select({ sequence: events.sequence })
    .from(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        eq(events.sequence, args.sequence),
      ),
    )
    .limit(1)
    .get();
  return row !== undefined;
}

export interface ScopedItemRef {
  itemId: string;
  scopeKind: ThreadEventScopeKind;
  turnId: string | null;
}

export function scopedItemRefKey(ref: ScopedItemRef): string {
  return `${ref.scopeKind} ${ref.turnId ?? ""} ${ref.itemId}`;
}

function dedupeScopedItemRefs(
  items: readonly ScopedItemRef[],
): ScopedItemRef[] {
  const byKey = new Map<string, ScopedItemRef>();
  for (const item of items) {
    if (item.itemId.length === 0) {
      continue;
    }
    byKey.set(scopedItemRefKey(item), item);
  }
  return [...byKey.values()];
}

function scopedItemRefsPredicate(
  items: readonly ScopedItemRef[],
): SQL | undefined {
  const itemIds = [...new Set(items.map((item) => item.itemId))];
  const scopeGroups = new Map<
    string,
    {
      itemIds: Set<string>;
      scopeKind: ThreadEventScopeKind;
      turnId: string | null;
    }
  >();
  for (const item of items) {
    const scopeKey = `${item.scopeKind}\u0000${item.turnId ?? ""}`;
    const existing = scopeGroups.get(scopeKey);
    if (existing) {
      existing.itemIds.add(item.itemId);
      continue;
    }
    scopeGroups.set(scopeKey, {
      itemIds: new Set([item.itemId]),
      scopeKind: item.scopeKind,
      turnId: item.turnId,
    });
  }
  const scopePredicates = [...scopeGroups.values()].map((group) =>
    and(
      inArray(events.itemId, [...group.itemIds]),
      eq(events.scopeKind, group.scopeKind),
      group.turnId === null
        ? isNull(events.turnId)
        : eq(events.turnId, group.turnId),
    ),
  );
  return and(inArray(events.itemId, itemIds), or(...scopePredicates));
}

export interface ItemEventSpanRow {
  itemId: string;
  maxSequence: number;
  minSequence: number;
  scopeKind: ThreadEventScopeKind;
  turnId: string | null;
}

export interface ListItemEventSpansByItemsArgs {
  beforeSequence?: number;
  items: readonly ScopedItemRef[];
  threadId: string;
}

export function listItemEventSpansByItems(
  db: DbConnection,
  args: ListItemEventSpansByItemsArgs,
): ItemEventSpanRow[] {
  const items = dedupeScopedItemRefs(args.items);
  if (items.length === 0) {
    return [];
  }

  return db
    .select({
      itemId: sql<string>`${events.itemId}`,
      maxSequence: sql<number>`MAX(${events.sequence})`,
      minSequence: sql<number>`MIN(${events.sequence})`,
      scopeKind: events.scopeKind,
      turnId: events.turnId,
    })
    .from(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        scopedItemRefsPredicate(items),
        args.beforeSequence === undefined
          ? undefined
          : lt(events.sequence, args.beforeSequence),
      ),
    )
    .groupBy(events.scopeKind, events.turnId, events.itemId)
    .all();
}

export interface ListStoredItemLifecycleRowsByItemsArgs {
  beforeSequence?: number;
  items: readonly ScopedItemRef[];
  maxInlineOutputChars: InlineOutputCharLimit;
  threadId: string;
}

export function listStoredItemLifecycleRowsByItems(
  db: DbConnection,
  args: ListStoredItemLifecycleRowsByItemsArgs,
): StoredEventRow[] {
  const items = dedupeScopedItemRefs(args.items);
  if (items.length === 0) {
    return [];
  }

  return db
    .select(
      storedEventRowFieldsWithInlineOutputLimit(args.maxInlineOutputChars),
    )
    .from(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        scopedItemRefsPredicate(items),
        inArray(events.type, ["item/started", "item/completed"]),
        args.beforeSequence === undefined
          ? undefined
          : lt(events.sequence, args.beforeSequence),
      ),
    )
    .orderBy(events.sequence)
    .all();
}

export interface ListStoredBufferedTextDeltaRowsByItemsArgs {
  beforeSequence: number;
  items: readonly ScopedItemRef[];
  threadId: string;
}

export function listStoredBufferedTextDeltaRowsByItems(
  db: DbConnection,
  args: ListStoredBufferedTextDeltaRowsByItemsArgs,
): StoredEventRow[] {
  const items = dedupeScopedItemRefs(args.items);
  if (items.length === 0) {
    return [];
  }

  return db
    .select(storedEventRowFields)
    .from(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        scopedItemRefsPredicate(items),
        lt(events.sequence, args.beforeSequence),
        inArray(events.type, [
          "item/agentMessage/delta",
          "item/plan/delta",
          "item/reasoning/summaryTextDelta",
          "item/reasoning/textDelta",
        ]),
      ),
    )
    .orderBy(events.sequence)
    .all();
}

export function listStoredClientTurnRequestIdsInRange(
  db: DbConnection,
  args: ListStoredClientTurnRequestIdsInRangeArgs,
): ClientTurnRequestId[] {
  const rows = db
    .select({
      requestId: sql<
        string | null
      >`json_extract(${events.data}, '$.requestId')`,
    })
    .from(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        eq(events.type, "client/turn/requested"),
        gte(events.sequence, args.seqStart),
        lte(events.sequence, args.seqEnd),
      ),
    )
    .orderBy(events.sequence)
    .all();

  return rows.map((row) => clientTurnRequestIdSchema.parse(row.requestId));
}

export function getStoredTurnRequestEventForTurn(
  db: DbQueryConnection,
  args: GetStoredTurnRequestEventForTurnArgs,
): StoredTurnRequestEventRow | null {
  const acceptedInput =
    db
      .select({
        clientRequestId: sql<
          string | null
        >`json_extract(${events.data}, '$.clientRequestId')`,
      })
      .from(events)
      .where(
        and(
          eq(events.threadId, args.threadId),
          eq(events.turnId, args.turnId),
          eq(events.type, "turn/input/accepted"),
        ),
      )
      .orderBy(desc(events.sequence))
      .limit(1)
      .get() ?? null;
  const requestIdResult = clientTurnRequestIdSchema.safeParse(
    acceptedInput?.clientRequestId,
  );
  if (!requestIdResult.success) {
    return null;
  }

  return (
    db
      .select({
        data: events.data,
        sequence: events.sequence,
        threadId: events.threadId,
        type: events.type,
      })
      .from(events)
      .where(
        and(
          eq(events.threadId, args.threadId),
          eq(events.type, "client/turn/requested"),
          sql`json_extract(${events.data}, '$.requestId') = ${requestIdResult.data}`,
        ),
      )
      .limit(1)
      .get() ?? null
  );
}

/**
 * The `client/turn/requested` row for one request id.
 *
 * A retry hold stores only the request id it re-submits, so releasing it needs
 * exactly this lookup — the turn-keyed variant above cannot serve it, because a
 * request whose turn never started has no `turn/input/accepted` to join through.
 */
export function getStoredTurnRequestEventByRequestId(
  db: DbQueryConnection,
  args: { threadId: string; requestId: string },
): StoredTurnRequestEventRow | null {
  return (
    db
      .select({
        data: events.data,
        sequence: events.sequence,
        threadId: events.threadId,
        type: events.type,
      })
      .from(events)
      .where(
        and(
          eq(events.threadId, args.threadId),
          eq(events.type, "client/turn/requested"),
          sql`json_extract(${events.data}, '$.requestId') = ${args.requestId}`,
        ),
      )
      .limit(1)
      .get() ?? null
  );
}

export interface StoredThreadEventDataRow {
  data: string;
  sequence: number;
  turnId: string | null;
  type: ThreadEventType;
}

/**
 * The newest row of any of `types`, optionally restricted to what came after a
 * sequence.
 *
 * Assembling a turn's failure context means asking two questions of the log —
 * "how did the provider describe this failure" and "what rate-limit windows did
 * it last report" — and both are one indexed row, not a scan the caller filters.
 */
export function getLatestStoredThreadEventOfTypes(
  db: DbQueryConnection,
  args: {
    threadId: string;
    types: readonly ThreadEventType[];
    afterSequence?: number;
  },
): StoredThreadEventDataRow | null {
  if (args.types.length === 0) {
    return null;
  }
  return (
    db
      .select({
        data: events.data,
        sequence: events.sequence,
        turnId: events.turnId,
        type: events.type,
      })
      .from(events)
      .where(
        and(
          eq(events.threadId, args.threadId),
          inArray(events.type, [...args.types]),
          ...(args.afterSequence === undefined
            ? []
            : [gt(events.sequence, args.afterSequence)]),
        ),
      )
      .orderBy(desc(events.sequence))
      .limit(1)
      .get() ?? null
  );
}

/**
 * The newest rate-limit snapshot this thread saw for one provider.
 *
 * Filtered on the provider inside the query: a thread's log can carry snapshots
 * from more than one provider id, and the caller wants its own thread's
 * provider rather than whatever reported last.
 */
export function getLatestStoredRateLimitsEventForProvider(
  db: DbQueryConnection,
  args: { threadId: string; providerId: string },
): StoredThreadEventDataRow | null {
  return (
    db
      .select({
        data: events.data,
        sequence: events.sequence,
        turnId: events.turnId,
        type: events.type,
      })
      .from(events)
      .where(
        and(
          eq(events.threadId, args.threadId),
          eq(events.type, "provider/rateLimits/updated"),
          sql`json_extract(${events.data}, '$.rateLimits.providerId') = ${args.providerId}`,
        ),
      )
      .orderBy(desc(events.sequence))
      .limit(1)
      .get() ?? null
  );
}

export function listStoredTurnInputAcceptedRowsByClientRequestIds(
  db: DbConnection,
  args: ListStoredTurnInputAcceptedRowsByClientRequestIdsArgs,
): StoredEventRow[] {
  if (args.clientRequestIds.length === 0) {
    return [];
  }

  const clientRequestIdConditions = args.clientRequestIds.map(
    (clientRequestId) =>
      sql`json_extract(${events.data}, '$.clientRequestId') = ${clientRequestId}`,
  );

  return db
    .select(storedEventRowFields)
    .from(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        eq(events.type, "turn/input/accepted"),
        gt(events.sequence, args.afterSequence),
        args.beforeSequence === undefined
          ? undefined
          : lt(events.sequence, args.beforeSequence),
        or(...clientRequestIdConditions),
      ),
    )
    .orderBy(events.sequence)
    .all();
}

export function listStoredTurnRejectedRowsByClientRequestIds(
  db: DbConnection,
  args: ListStoredTurnRejectedRowsByClientRequestIdsArgs,
): StoredEventRow[] {
  if (args.clientRequestIds.length === 0) {
    return [];
  }

  const clientRequestIdConditions = args.clientRequestIds.map(
    (clientRequestId) =>
      sql`json_extract(${events.data}, '$.requestId') = ${clientRequestId}`,
  );

  return db
    .select(storedEventRowFields)
    .from(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        eq(events.type, "client/turn/rejected"),
        gt(events.sequence, args.afterSequence),
        args.beforeSequence === undefined
          ? undefined
          : lt(events.sequence, args.beforeSequence),
        or(...clientRequestIdConditions),
      ),
    )
    .orderBy(events.sequence)
    .all();
}

export function listStoredThreadProvisioningRowsByProvisioningId(
  db: DbQueryConnection,
  args: ListStoredThreadProvisioningRowsByProvisioningIdArgs,
): StoredEventRow[] {
  return db
    .select(storedEventRowFields)
    .from(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        eq(events.type, "system/thread-provisioning"),
        sql`json_extract(${events.data}, '$.provisioningId') = ${args.provisioningId}`,
      ),
    )
    .orderBy(events.sequence)
    .all();
}

export function getLatestThreadInterruptedReason(
  db: DbQueryConnection,
  args: GetLatestThreadInterruptedReasonArgs,
): SystemThreadInterruptedReason | null {
  const row = db
    .select({
      reason: sql<string>`json_extract(${events.data}, '$.reason')`,
    })
    .from(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        eq(events.type, "system/thread/interrupted"),
      ),
    )
    .orderBy(desc(events.sequence))
    .limit(1)
    .get();
  if (!row) {
    return null;
  }
  return systemThreadInterruptedReasonSchema.parse(row.reason);
}

export function listStoredTurnStartedRowsByTurnIdsUpToSequence(
  db: DbConnection,
  args: ListStoredTurnStartedRowsByTurnIdsUpToSequenceArgs,
): StoredEventRow[] {
  if (args.turnIds.length === 0) {
    return [];
  }

  return db
    .select(storedEventRowFields)
    .from(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        eq(events.type, "turn/started"),
        inArray(events.turnId, [...args.turnIds]),
        lte(events.sequence, args.sequenceCutoff),
      ),
    )
    .orderBy(events.sequence)
    .all();
}

export function listStoredTurnCompletedRowsByTurnIds(
  db: DbConnection,
  args: ListStoredTurnCompletedRowsByTurnIdsArgs,
): StoredEventRow[] {
  if (args.turnIds.length === 0) {
    return [];
  }

  return db
    .select(storedEventRowFields)
    .from(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        eq(events.type, "turn/completed"),
        inArray(events.turnId, [...args.turnIds]),
        args.beforeSequence === undefined
          ? undefined
          : lt(events.sequence, args.beforeSequence),
      ),
    )
    .orderBy(events.sequence)
    .all();
}

export interface ListLatestBackgroundTaskStateRowsByItemIdsArgs {
  beforeSequence?: number;
  itemIds: readonly string[];
  threadId: string;
}

export interface ListLatestOpenBackgroundTaskStateRowsForThreadArgs {
  beforeSequence?: number;
  threadId: string;
}

export interface ListTodoSnapshotEventRowsForThreadArgs {
  beforeSequence?: number;
  threadId: string;
}

export function listTodoSnapshotEventRowsForThread(
  db: DbConnection,
  args: ListTodoSnapshotEventRowsForThreadArgs,
): StoredEventRow[] {
  const row = db
    .select(storedEventRowFields)
    .from(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        sql`((${events.itemKind} = 'planSteps' AND ${events.type} = 'item/completed') OR ${events.type} = 'turn/plan/updated')`,
        args.beforeSequence === undefined
          ? undefined
          : lt(events.sequence, args.beforeSequence),
      ),
    )
    .orderBy(desc(events.sequence))
    .limit(1)
    .get();
  return row ? [row] : [];
}

export interface ListActiveBackgroundTaskCountsByThreadIdsArgs {
  threadIds: readonly string[];
}

export interface ActiveBackgroundTaskCountRow {
  activeBackgroundAgentCount: number;
  activeBackgroundCommandCount: number;
  activeWorkflowCount: number;
  threadId: string;
}

export function listLatestBackgroundTaskStateRowsByItemIds(
  db: DbConnection,
  args: ListLatestBackgroundTaskStateRowsByItemIdsArgs,
): StoredEventRow[] {
  if (args.itemIds.length === 0) {
    return [];
  }

  const stateTypes = [
    "item/backgroundTask/progress",
    "item/backgroundTask/completed",
  ] satisfies ThreadEventType[];
  const latest = alias(events, "latest_background_task_state");

  return db
    .select(storedEventRowFields)
    .from(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        inArray(
          events.sequence,
          db
            .select({ sequence: max(latest.sequence) })
            .from(latest)
            .where(
              and(
                eq(latest.threadId, args.threadId),
                inArray(latest.itemId, [...args.itemIds]),
                inArray(latest.type, stateTypes),
                args.beforeSequence === undefined
                  ? undefined
                  : lt(latest.sequence, args.beforeSequence),
              ),
            )
            .groupBy(latest.itemId),
        ),
      ),
    )
    .orderBy(events.sequence)
    .all();
}

export function listLatestOpenBackgroundTaskStateRowsForThread(
  db: DbConnection,
  args: ListLatestOpenBackgroundTaskStateRowsForThreadArgs,
): StoredEventRow[] {
  const startedType = "item/started" satisfies ThreadEventType;
  const progressType = "item/backgroundTask/progress" satisfies ThreadEventType;
  const completedType =
    "item/backgroundTask/completed" satisfies ThreadEventType;
  const completed = alias(events, "completed_background_task_state");
  const latest = alias(events, "latest_open_background_task_state");

  const latestSequences = db
    .select({ sequence: max(latest.sequence) })
    .from(latest)
    .where(
      and(
        eq(latest.threadId, args.threadId),
        eq(latest.itemKind, "backgroundTask"),
        inArray(latest.type, [startedType, progressType]),
        isNotNull(latest.itemId),
        args.beforeSequence === undefined
          ? undefined
          : lt(latest.sequence, args.beforeSequence),
      ),
    )
    .groupBy(latest.itemId);
  const completedItemIds = db
    .select({ itemId: completed.itemId })
    .from(completed)
    .where(
      and(
        eq(completed.threadId, args.threadId),
        eq(completed.type, completedType),
        isNotNull(completed.itemId),
        args.beforeSequence === undefined
          ? undefined
          : lt(completed.sequence, args.beforeSequence),
      ),
    );

  const rows = db
    .select(storedEventRowFields)
    .from(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        inArray(events.sequence, latestSequences),
        sql`json_extract(${events.data}, '$.item.status') = 'pending'`,
        notInArray(events.itemId, completedItemIds),
      ),
    )
    .all();

  return rows.sort((left, right) => left.sequence - right.sequence);
}

export function listActiveBackgroundTaskCountsByThreadIds(
  db: DbQueryConnection,
  args: ListActiveBackgroundTaskCountsByThreadIdsArgs,
): ActiveBackgroundTaskCountRow[] {
  const rows = queryInSqliteVariableBatches({
    dedupeKey: (threadId) => threadId,
    fixedVariableCount: 14,
    queryBatch: (threadIds) => {
      const startedType = "item/started" satisfies ThreadEventType;
      const progressType =
        "item/backgroundTask/progress" satisfies ThreadEventType;
      const completedType =
        "item/backgroundTask/completed" satisfies ThreadEventType;
      const backgroundTaskItemKind =
        "backgroundTask" satisfies ThreadEventItemType;
      const backgroundTaskItemKindPredicate = sql.raw(
        `= '${backgroundTaskItemKind}'`,
      );
      return db.all<ActiveBackgroundTaskCountRow>(sql`
    WITH latest_background_task_state AS (
      SELECT
        ${events.threadId} AS thread_id,
        ${events.itemId} AS item_id,
        MAX(
          CASE
            WHEN ${inArray(events.type, [startedType, progressType])}
              THEN ${events.sequence}
            ELSE NULL
          END
        ) AS sequence,
        MAX(
          CASE
            WHEN ${eq(events.type, completedType)} THEN 1
            ELSE 0
          END
        ) AS is_completed
      FROM ${events} INDEXED BY events_background_task_thread_type_item_sequence_idx
      WHERE ${inArray(events.threadId, [...threadIds])}
        AND ${events.itemKind} ${backgroundTaskItemKindPredicate}
        AND ${inArray(events.type, [startedType, progressType, completedType])}
        AND ${isNotNull(events.itemId)}
      GROUP BY ${events.threadId}, ${events.itemId}
    )
    SELECT
      active_event.thread_id AS threadId,
      SUM(
        CASE
          WHEN json_extract(active_event.data, '$.item.taskType') =
            ${LOCAL_WORKFLOW_TASK_TYPE}
          THEN 1
          ELSE 0
        END
      ) AS activeWorkflowCount,
      SUM(
        CASE
          WHEN json_extract(active_event.data, '$.item.taskType') IN (
            ${LOCAL_AGENT_TASK_TYPE},
            ${LOCAL_SUBAGENT_TASK_TYPE}
          )
          THEN 1
          ELSE 0
        END
      ) AS activeBackgroundAgentCount,
      SUM(
        CASE
          WHEN json_extract(active_event.data, '$.item.taskType') =
            ${LOCAL_BASH_TASK_TYPE}
          THEN 1
          ELSE 0
        END
      ) AS activeBackgroundCommandCount
    FROM latest_background_task_state latest
    JOIN events active_event
      ON active_event.thread_id = latest.thread_id
      AND active_event.sequence = latest.sequence
    WHERE latest.is_completed = 0
      AND latest.sequence IS NOT NULL
      AND json_extract(active_event.data, '$.item.status') = 'pending'
      AND json_extract(active_event.data, '$.item.taskType') IN (
        ${LOCAL_WORKFLOW_TASK_TYPE},
        ${LOCAL_AGENT_TASK_TYPE},
        ${LOCAL_SUBAGENT_TASK_TYPE},
        ${LOCAL_BASH_TASK_TYPE}
      )
      AND COALESCE(
        json_extract(active_event.data, '$.item.skipTranscript'),
        0
      ) = 0
    GROUP BY active_event.thread_id
    ORDER BY active_event.thread_id
  `);
    },
    values: args.threadIds,
    variableCountPerValue: 1,
  });

  return rows.sort((left, right) =>
    left.threadId < right.threadId
      ? -1
      : left.threadId > right.threadId
        ? 1
        : 0,
  );
}

function listStoredTurnStartedKeysChunk(
  db: DbQueryConnection,
  keys: readonly ThreadTurnKey[],
): ThreadTurnKey[] {
  const turnConditions = keys.map((key) =>
    and(eq(events.threadId, key.threadId), eq(events.turnId, key.turnId)),
  );

  const rows = db
    .select({ threadId: events.threadId, turnId: events.turnId })
    .from(events)
    .where(and(eq(events.type, "turn/started"), or(...turnConditions)))
    .all();

  return rows.flatMap((row) =>
    row.turnId === null ? [] : [{ threadId: row.threadId, turnId: row.turnId }],
  );
}

export function listStoredTurnStartedKeys(
  db: DbQueryConnection,
  args: ListStoredTurnStartedKeysArgs,
): ThreadTurnKey[] {
  if (args.keys.length === 0) {
    return [];
  }

  const uniqueKeys = listUniqueThreadTurnKeys(args.keys);
  const rows: ThreadTurnKey[] = [];
  for (
    let offset = 0;
    offset < uniqueKeys.length;
    offset += STORED_EVENT_SEQUENCE_LOOKUP_CHUNK_SIZE
  ) {
    rows.push(
      ...listStoredTurnStartedKeysChunk(
        db,
        uniqueKeys.slice(
          offset,
          offset + STORED_EVENT_SEQUENCE_LOOKUP_CHUNK_SIZE,
        ),
      ),
    );
  }
  return rows;
}

export function hasStoredTurnStarted(
  db: DbQueryConnection,
  args: HasStoredTurnStartedArgs,
): boolean {
  const row = db
    .select({ sequence: events.sequence })
    .from(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        eq(events.type, "turn/started"),
        eq(events.turnId, args.turnId),
      ),
    )
    .limit(1)
    .get();

  return row !== undefined;
}

export function hasRootStoredTurnStarted(
  db: DbQueryConnection,
  args: HasStoredTurnStartedArgs,
): boolean {
  const row = db
    .select({ sequence: events.sequence })
    .from(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        eq(events.type, "turn/started"),
        eq(events.turnId, args.turnId),
        isRootTurnStartedEventData,
      ),
    )
    .limit(1)
    .get();

  return row !== undefined;
}

export function findLastCompletedRootStoredTurn(
  db: DbQueryConnection,
  args: FindLastRootStoredTurnStartedArgs,
): CompletedRootStoredTurn | null {
  const completed = alias(events, "completed");
  const row = db
    .select({
      completedSequence: completed.sequence,
      startedSequence: events.sequence,
      turnId: events.turnId,
    })
    .from(events)
    .innerJoin(
      completed,
      and(
        eq(completed.threadId, events.threadId),
        eq(completed.turnId, events.turnId),
        eq(completed.type, "turn/completed"),
      ),
    )
    .where(
      and(
        eq(events.threadId, args.threadId),
        eq(events.type, "turn/started"),
        isRootTurnStartedEventData,
        args.atOrBeforeSequence === undefined
          ? undefined
          : lte(events.sequence, args.atOrBeforeSequence),
      ),
    )
    .orderBy(desc(events.sequence), desc(completed.sequence))
    .limit(1)
    .get();
  return row?.turnId
    ? {
        completedSequence: row.completedSequence,
        startedSequence: row.startedSequence,
        turnId: row.turnId,
      }
    : null;
}

export function findLastRootStoredTurnStarted(
  db: DbQueryConnection,
  args: FindLastRootStoredTurnStartedArgs,
): StoredTurnStartedKey | null {
  const row = db
    .select({ sequence: events.sequence, turnId: events.turnId })
    .from(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        eq(events.type, "turn/started"),
        isRootTurnStartedEventData,
        args.atOrBeforeSequence === undefined
          ? undefined
          : lte(events.sequence, args.atOrBeforeSequence),
      ),
    )
    .orderBy(desc(events.sequence))
    .limit(1)
    .get();
  return row?.turnId ? { sequence: row.sequence, turnId: row.turnId } : null;
}

export function listRecentStoredEventRows(
  db: DbConnection,
  args: ListRecentStoredEventRowsArgs,
): StoredEventRow[] {
  const conditions: SQL[] = [
    eq(events.threadId, args.threadId),
    gte(events.sequence, args.sequenceStart),
    isNotSupersededBackgroundTaskProgress(args.beforeSequence),
  ];
  if (args.beforeSequence !== undefined) {
    conditions.push(lt(events.sequence, args.beforeSequence));
  }
  if (args.excludedTypes && args.excludedTypes.length > 0) {
    conditions.push(notInArray(events.type, [...args.excludedTypes]));
  }

  return db
    .select(
      storedEventRowFieldsWithInlineOutputLimit(args.maxInlineOutputChars),
    )
    .from(events)
    .where(and(...conditions))
    .orderBy(events.sequence)
    .all();
}

const conversationOutlineLifecycleTypes = [
  "client/turn/requested",
  "turn/input/accepted",
  "turn/started",
  "turn/completed",
  "system/manager/user_message",
  "system/thread/interrupted",
  "system/error",
  "provider/error",
  "item/agentMessage/delta",
  "item/plan/delta",
] satisfies ThreadEventType[];
const conversationOutlineItemKinds = [
  "agentMessage",
  "plan",
] satisfies ThreadEventItemType[];
const conversationOutlineStructuralItemKinds = [
  "backgroundTask",
  "toolCall",
] satisfies ThreadEventItemType[];
const conversationOutlineStructuralLifecycleTypes = [
  "item/started",
  "item/completed",
  "item/backgroundTask/progress",
  "item/backgroundTask/completed",
] satisfies ThreadEventType[];

function storedConversationOutlineLifecycleWhere(
  threadId: string,
  sequenceStart: number,
  beforeSequence: number | undefined,
): SQL {
  return and(
    eq(events.threadId, threadId),
    gte(events.sequence, sequenceStart),
    beforeSequence === undefined
      ? undefined
      : lt(events.sequence, beforeSequence),
    inArray(events.type, conversationOutlineLifecycleTypes),
  )!;
}

function storedConversationOutlineCompletedWhere(
  threadId: string,
  sequenceStart: number,
  beforeSequence: number | undefined,
): SQL {
  return and(
    eq(events.threadId, threadId),
    gte(events.sequence, sequenceStart),
    beforeSequence === undefined
      ? undefined
      : lt(events.sequence, beforeSequence),
    eq(events.type, "item/completed"),
    inArray(events.itemKind, conversationOutlineItemKinds),
  )!;
}

function storedConversationOutlineStructuralWhere(
  threadId: string,
  sequenceStart: number,
  beforeSequence: number | undefined,
): SQL {
  return and(
    eq(events.threadId, threadId),
    gte(events.sequence, sequenceStart),
    beforeSequence === undefined
      ? undefined
      : lt(events.sequence, beforeSequence),
    inArray(events.type, conversationOutlineStructuralLifecycleTypes),
    inArray(events.itemKind, conversationOutlineStructuralItemKinds),
  )!;
}

function storedConversationOutlineStructuralEventRowFields() {
  return {
    ...storedEventRowFields,
    data: sql<string>`CASE ${events.itemKind}
      WHEN 'toolCall' THEN json_remove(
        ${events.data},
        '$.item.arguments',
        '$.item.result',
        '$.item.error',
        '$.item.durationMs',
        '$.item.truncation'
      )
      WHEN 'backgroundTask' THEN json_remove(
        ${events.data},
        '$.item.workflow',
        '$.item.usage',
        '$.item.summary',
        '$.item.error',
        '$.item.outputFile'
      )
      ELSE ${events.data}
    END`,
  };
}

export function getLatestStoredConversationOutlineSequence(
  db: DbConnection,
  args: GetLatestStoredConversationOutlineSequenceArgs,
): number {
  const lifecycle = db
    .select({ sequence: max(events.sequence) })
    .from(events)
    .where(
      storedConversationOutlineLifecycleWhere(
        args.threadId,
        0,
        args.beforeSequence,
      ),
    );
  const completedConversation = db
    .select({ sequence: max(events.sequence) })
    .from(events)
    .where(
      storedConversationOutlineCompletedWhere(
        args.threadId,
        0,
        args.beforeSequence,
      ),
    );
  const structural = db
    .select({ sequence: max(events.sequence) })
    .from(events)
    .where(
      storedConversationOutlineStructuralWhere(
        args.threadId,
        0,
        args.beforeSequence,
      ),
    );
  const contextClear = db
    .select({ sequence: max(events.sequence) })
    .from(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        eq(events.type, "system/operation"),
        sql`json_extract(${events.data}, '$.operation') = ${THREAD_CONTEXT_CLEAR_OPERATION}`,
        sql`json_extract(${events.data}, '$.status') = 'completed'`,
        args.beforeSequence === undefined
          ? undefined
          : lt(events.sequence, args.beforeSequence),
      ),
    );

  return unionAll(lifecycle, completedConversation, structural, contextClear)
    .all()
    .reduce((latest, row) => Math.max(latest, row.sequence ?? 0), 0);
}

export function listStoredConversationOutlineEventRows(
  db: DbConnection,
  args: ListStoredConversationOutlineEventRowsArgs,
): StoredEventRow[] {
  const lifecycleRows = db
    .select(storedEventRowFields)
    .from(events)
    .where(
      storedConversationOutlineLifecycleWhere(
        args.threadId,
        args.sequenceStart,
        args.beforeSequence,
      ),
    );
  const completedConversationRows = db
    .select(storedEventRowFields)
    .from(events)
    .where(
      storedConversationOutlineCompletedWhere(
        args.threadId,
        args.sequenceStart,
        args.beforeSequence,
      ),
    );
  const structuralRows = db
    .select(storedConversationOutlineStructuralEventRowFields())
    .from(events)
    .where(
      and(
        storedConversationOutlineStructuralWhere(
          args.threadId,
          args.sequenceStart,
          args.beforeSequence,
        ),
        or(
          eq(events.type, "item/started"),
          sql`json_extract(${events.data}, '$.item.status') <> 'completed'`,
          sql`NOT EXISTS (
            SELECT 1
            FROM events AS earlier_structural_start
              INDEXED BY events_item_lifecycle_thread_item_sequence_idx
            WHERE earlier_structural_start.thread_id = ${events.threadId}
              AND earlier_structural_start.item_id = ${events.itemId}
              AND earlier_structural_start.type IN (
                'item/started',
                'item/completed',
                'item/backgroundTask/completed'
              )
              AND earlier_structural_start.type = 'item/started'
              AND earlier_structural_start.item_kind = ${events.itemKind}
              AND earlier_structural_start.sequence < ${events.sequence}
          )`,
        ),
        isNotSupersededBackgroundTaskProgress(args.beforeSequence),
      ),
    );

  const rows = unionAll(
    lifecycleRows,
    completedConversationRows,
    structuralRows,
  ).all();
  return rows.sort((left, right) => left.sequence - right.sequence);
}

export interface StandardTimelineSegmentAnchorRow {
  rowId: string;
  sequence: number;
}

function timelineSegmentAnchorSelection() {
  return {
    rowId: sql<string>`CASE
      WHEN ${events.type} = 'system/operation' THEN ${events.id}
      ELSE ${events.threadId} || ':user-seed:' || ${events.sequence}
    END`,
    sequence: events.sequence,
  };
}

function timelineSegmentAnchorConditions(threadId: string): SQL | undefined {
  return and(
    eq(events.threadId, threadId),
    or(
      and(
        eq(events.type, "client/turn/requested"),
        sql`(
          COALESCE(json_extract(${events.data}, '$.target.kind'), 'new-turn')
            IN ('thread-start', 'new-turn')
          OR (
            json_extract(${events.data}, '$.target.kind') IN ('auto', 'steer')
            AND json_extract(${events.data}, '$.target.expectedTurnId') IS NULL
          )
        )`,
        sql`EXISTS (
          SELECT 1
          FROM json_each(${events.data}, '$.input') AS input_part
          WHERE (
            json_extract(input_part.value, '$.type') = 'text'
            AND COALESCE(json_extract(input_part.value, '$.text'), '') <> ''
          )
          OR json_extract(input_part.value, '$.type')
            IN ('image', 'localImage', 'localFile')
        )`,
      ),
      and(
        eq(events.type, "system/operation"),
        sql`json_extract(${events.data}, '$.operation') = ${THREAD_CONTEXT_CLEAR_OPERATION}`,
        sql`json_extract(${events.data}, '$.status') = 'completed'`,
      ),
    ),
  );
}

export interface ListTimelineSegmentAnchorsDescendingArgs {
  threadId: string;
  beforeSequence?: number;
  limit: number;
  sequenceStart: number;
}

export interface FindTimelineWindowBudgetFloorSequenceArgs {
  excludedTypes: readonly ThreadEventType[];
  eventBudget: number;
  sequenceStart: number;
  threadId: string;
  beforeSequence?: number;
  snapshotBeforeSequence?: number;
}

export function findTimelineWindowBudgetFloorSequence(
  db: DbConnection,
  args: FindTimelineWindowBudgetFloorSequenceArgs,
): number | undefined {
  const conditions: SQL[] = [
    eq(events.threadId, args.threadId),
    gte(events.sequence, args.sequenceStart),
    isNotSupersededBackgroundTaskProgress(args.snapshotBeforeSequence),
  ];
  if (args.excludedTypes.length > 0) {
    conditions.push(notInArray(events.type, [...args.excludedTypes]));
  }
  if (args.beforeSequence !== undefined) {
    conditions.push(lt(events.sequence, args.beforeSequence));
  }

  const row = db
    .select({ sequence: events.sequence })
    .from(events)
    .where(and(...conditions))
    .orderBy(desc(events.sequence))
    .limit(1)
    .offset(args.eventBudget)
    .get();
  return row?.sequence;
}

export interface TimelineTurnBoundaryLookupArgs {
  beforeSequence?: number;
  sequence: number;
  threadId: string;
}

export function hasParentedEventCrossingSequence(
  db: DbConnection,
  args: TimelineTurnBoundaryLookupArgs,
): boolean {
  const row = db
    .select({ sequence: events.sequence })
    .from(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        gte(events.sequence, args.sequence),
        args.beforeSequence === undefined
          ? undefined
          : lt(events.sequence, args.beforeSequence),
        isNotNull(events.parentToolCallId),
        sql`EXISTS (
          SELECT 1
          FROM events AS parent_event
          WHERE parent_event.thread_id = ${events.threadId}
            AND parent_event.item_id = ${events.parentToolCallId}
            AND parent_event.item_kind IN ('toolCall', 'delegation')
            AND parent_event.sequence < ${args.sequence}
        )`,
      ),
    )
    .limit(1)
    .get();
  return row !== undefined;
}

export function findUnfinishedTurnCoveringSequence(
  db: DbConnection,
  args: TimelineTurnBoundaryLookupArgs,
): string | null {
  const turnRows = db
    .selectDistinct({ turnId: events.turnId })
    .from(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        gte(events.sequence, args.sequence),
        args.beforeSequence === undefined
          ? undefined
          : lt(events.sequence, args.beforeSequence),
        isNotNull(events.turnId),
      ),
    )
    .limit(2)
    .all();
  const turnId = turnRows[0]?.turnId;
  if (turnRows.length !== 1 || !turnId) {
    return null;
  }

  const completed = db
    .select({ sequence: events.sequence })
    .from(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        eq(events.type, "turn/completed"),
        eq(events.turnId, turnId),
        args.beforeSequence === undefined
          ? undefined
          : lt(events.sequence, args.beforeSequence),
      ),
    )
    .limit(1)
    .get();
  return completed === undefined ? turnId : null;
}

export function listTimelineSegmentAnchorsDescending(
  db: DbConnection,
  args: ListTimelineSegmentAnchorsDescendingArgs,
): StandardTimelineSegmentAnchorRow[] {
  const conditions = and(
    timelineSegmentAnchorConditions(args.threadId),
    gte(events.sequence, args.sequenceStart),
  );
  const where =
    args.beforeSequence === undefined
      ? conditions
      : and(conditions, lt(events.sequence, args.beforeSequence));
  return db
    .select(timelineSegmentAnchorSelection())
    .from(events)
    .where(where)
    .orderBy(desc(events.sequence))
    .limit(args.limit)
    .all();
}

export interface TimelineSegmentAnchorLookupArgs {
  threadId: string;
  sequence: number;
}

export function getTimelineSegmentAnchorAtSequence(
  db: DbConnection,
  args: TimelineSegmentAnchorLookupArgs,
): StandardTimelineSegmentAnchorRow | undefined {
  return db
    .select(timelineSegmentAnchorSelection())
    .from(events)
    .where(
      and(
        timelineSegmentAnchorConditions(args.threadId),
        eq(events.sequence, args.sequence),
      ),
    )
    .limit(1)
    .get();
}

function storedTimelineWindowConditions(
  args: ListStoredTimelineWindowEventRowsArgs,
): SQL[] {
  const conditions: SQL[] = [
    eq(events.threadId, args.threadId),
    gte(events.sequence, args.sequenceStart),
    isNotSupersededBackgroundTaskProgress(args.snapshotBeforeSequence),
  ];
  if (args.beforeSequence !== undefined) {
    conditions.push(lt(events.sequence, args.beforeSequence));
  }
  if (args.excludedTypes && args.excludedTypes.length > 0) {
    conditions.push(notInArray(events.type, [...args.excludedTypes]));
  }
  return conditions;
}

function storedTimelineWindowDataColumn(
  maxInlineOutputChars: InlineOutputCharLimit,
) {
  return maxInlineOutputChars === null
    ? events.data
    : truncatedEventDataColumn(maxInlineOutputChars);
}

export function getStoredTimelineWindowEventDataBytes(
  db: DbConnection,
  args: GetStoredTimelineWindowEventDataBytesArgs,
): number {
  const data = storedTimelineWindowDataColumn(args.maxInlineOutputChars);
  const row = db
    .select({
      dataBytes: sql<number>`COALESCE(SUM(length(CAST(${data} AS BLOB))), 0)`,
    })
    .from(events)
    .where(and(...storedTimelineWindowConditions(args)))
    .get();
  return row?.dataBytes ?? 0;
}

function getStoredTimelineWindowEventDataBytesPreflight(
  db: DbConnection,
  args: GetStoredTimelineWindowEventDataBytesArgs,
): { dataBytes: number; isComplete: boolean } {
  const data = storedTimelineWindowDataColumn(args.maxInlineOutputChars);
  const boundedWindow = db
    .select({ data: sql<string>`${data}`.as("data") })
    .from(events)
    .where(and(...storedTimelineWindowConditions(args)))
    .orderBy(desc(events.sequence))
    .limit(STORED_TIMELINE_BYTE_PREFLIGHT_EVENT_LIMIT + 1)
    .as("bounded_timeline_byte_window");
  const row = db
    .select({
      dataBytes: sql<number>`COALESCE(SUM(length(CAST(${boundedWindow.data} AS BLOB))), 0)`,
      eventCount: sql<number>`COUNT(*)`,
    })
    .from(boundedWindow)
    .get();
  return {
    dataBytes: row?.dataBytes ?? 0,
    isComplete:
      (row?.eventCount ?? 0) <= STORED_TIMELINE_BYTE_PREFLIGHT_EVENT_LIMIT,
  };
}

export function findStoredTimelineWindowByteBudgetFloor(
  db: DbConnection,
  args: FindStoredTimelineWindowByteBudgetFloorArgs,
): StoredTimelineWindowByteBudgetFloor {
  const preflight = getStoredTimelineWindowEventDataBytesPreflight(db, {
    beforeSequence: args.beforeSequence,
    snapshotBeforeSequence: args.snapshotBeforeSequence,
    excludedTypes: args.excludedTypes,
    maxInlineOutputChars: args.maxInlineOutputChars,
    sequenceStart: args.sequenceStart,
    threadId: args.threadId,
  });
  if (preflight.isComplete && preflight.dataBytes <= args.maxDataBytes) {
    return { eventDataBytes: preflight.dataBytes, kind: "fits" };
  }

  const data = storedTimelineWindowDataColumn(args.maxInlineOutputChars);
  const query = db
    .select({
      createdAt: events.createdAt,
      dataBytes: sql<number>`length(CAST(${data} AS BLOB))`.as("data_bytes"),
      sequence: events.sequence,
      turnId: events.turnId,
    })
    .from(events)
    .where(and(...storedTimelineWindowConditions(args)))
    .orderBy(desc(events.sequence))
    .toSQL();
  const statement = db.$client.prepare<
    unknown[],
    {
      created_at: number;
      data_bytes: number;
      sequence: number;
      turn_id: string | null;
    }
  >(query.sql);
  let includedDataBytes = 0;
  let sequenceStart: number | null = null;
  let result: StoredTimelineWindowByteBudgetFloor | null = null;
  let oversizedEvent: Extract<
    StoredTimelineWindowByteBudgetFloor,
    { kind: "single-event-too-large" }
  > | null = null;

  for (const row of statement.iterate(...query.params)) {
    if (oversizedEvent !== null) {
      oversizedEvent.hasOlderRows = true;
      result = oversizedEvent;
      break;
    }
    if (includedDataBytes + row.data_bytes > args.maxDataBytes) {
      if (sequenceStart === null) {
        oversizedEvent = {
          createdAt: row.created_at,
          eventDataBytes: row.data_bytes,
          hasOlderRows: false,
          kind: "single-event-too-large",
          sequenceStart: row.sequence,
          turnId: row.turn_id,
        };
        continue;
      }
      result = {
        eventDataBytes: includedDataBytes,
        kind: "floor",
        sequenceStart,
      };
      break;
    }
    includedDataBytes += row.data_bytes;
    sequenceStart = row.sequence;
  }

  if (result !== null) {
    return result;
  }
  if (oversizedEvent !== null) {
    return oversizedEvent;
  }
  return { eventDataBytes: includedDataBytes, kind: "fits" };
}

export function listStoredTimelineWindowEventRows(
  db: DbConnection,
  args: ListStoredTimelineWindowEventRowsArgs,
): StoredEventRow[] {
  return db
    .select(
      storedEventRowFieldsWithInlineOutputLimit(args.maxInlineOutputChars),
    )
    .from(events)
    .where(and(...storedTimelineWindowConditions(args)))
    .orderBy(events.sequence)
    .all();
}

function listLatestRowsForContextWindowUsage(
  db: DbConnection,
  args: {
    contextWindowJsonPath: string;
    eventType:
      | "thread/contextWindowUsage/updated"
      | "thread/tokenUsage/updated";
    beforeSequence?: number;
    sequenceStart: number;
    threadId: string;
  },
): StoredEventRow[] {
  const latestRow = db
    .select(storedEventRowFields)
    .from(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        gte(events.sequence, args.sequenceStart),
        eq(events.type, args.eventType),
        isNotNestedTurnUsageEvent,
        args.beforeSequence === undefined
          ? undefined
          : lt(events.sequence, args.beforeSequence),
      ),
    )
    .orderBy(desc(events.sequence))
    .limit(1)
    .get();

  if (!latestRow) {
    return [];
  }

  const latestContextRow = db
    .select(storedEventRowFields)
    .from(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        gte(events.sequence, args.sequenceStart),
        eq(events.type, args.eventType),
        isNotNestedTurnUsageEvent,
        args.beforeSequence === undefined
          ? undefined
          : lt(events.sequence, args.beforeSequence),
        sql`json_extract(${events.data}, ${args.contextWindowJsonPath}) IS NOT NULL`,
      ),
    )
    .orderBy(desc(events.sequence))
    .limit(1)
    .get();

  if (!latestContextRow || latestContextRow.id === latestRow.id) {
    return [latestRow];
  }

  return [latestContextRow, latestRow];
}

export function listContextWindowUsageRows(
  db: DbConnection,
  args: ListContextWindowUsageRowsArgs,
): StoredEventRow[] {
  return listLatestRowsForContextWindowUsage(db, {
    threadId: args.threadId,
    beforeSequence: args.beforeSequence,
    sequenceStart: args.sequenceStart,
    eventType: "thread/contextWindowUsage/updated",
    contextWindowJsonPath: "$.contextWindowUsage.modelContextWindow",
  });
}

export function getLatestThreadOutputEventRow(
  db: DbConnection,
  args: GetLatestThreadOutputEventRowArgs,
): StoredEventRow | null {
  return (
    db
      .select(storedEventRowFields)
      .from(events)
      .where(
        sql`${events.threadId} = ${args.threadId} AND (
        (
          ${events.type} = 'system/manager/user_message'
          AND COALESCE(json_extract(${events.data}, '$.text'), '') <> ''
        )
        OR (
          ${events.type} = 'item/completed'
          AND ${events.itemKind} = 'agentMessage'
          AND COALESCE(json_extract(${events.data}, '$.item.text'), '') <> ''
        )
      )`,
      )
      .orderBy(desc(events.sequence))
      .limit(1)
      .get() ?? null
  );
}

export function getLatestThreadSystemErrorEventRow(
  db: DbConnection,
  args: GetLatestThreadSystemErrorEventRowArgs,
): StoredEventRow | null {
  return (
    db
      .select(storedEventRowFields)
      .from(events)
      .where(
        and(
          eq(events.threadId, args.threadId),
          eq(events.type, "system/error"),
        ),
      )
      .orderBy(desc(events.sequence))
      .limit(1)
      .get() ?? null
  );
}

export function getLatestThreadSequence(
  db: DbConnection,
  args: GetLatestThreadSequenceArgs,
): number {
  const row = db
    .select({
      maxSequence: max(events.sequence),
    })
    .from(events)
    .where(eq(events.threadId, args.threadId))
    .get();

  return row?.maxSequence ?? 0;
}

export function getActiveStoredTurnId(
  db: DbQueryConnection,
  threadId: string,
): string | null {
  const latestStarted = db
    .select({ turnId: events.turnId })
    .from(events)
    .where(
      and(
        eq(events.threadId, threadId),
        eq(events.type, "turn/started"),
        isNotNull(events.turnId),
        isRootTurnStartedEventData,
      ),
    )
    .orderBy(desc(events.sequence))
    .limit(1)
    .get();

  if (!latestStarted?.turnId) {
    return null;
  }

  const completed = db
    .select({ sequence: events.sequence })
    .from(events)
    .where(
      and(
        eq(events.threadId, threadId),
        eq(events.turnId, latestStarted.turnId),
        eq(events.type, "turn/completed"),
      ),
    )
    .limit(1)
    .get();

  return completed ? null : latestStarted.turnId;
}

export function getLatestCompletedThreadContextClearSequence(
  db: DbQueryConnection,
  args: GetLatestCompletedThreadContextClearSequenceArgs,
): number | null {
  const conditions: SQL[] = [
    eq(events.threadId, args.threadId),
    eq(events.type, "system/operation"),
    sql`json_extract(${events.data}, '$.operation') = ${THREAD_CONTEXT_CLEAR_OPERATION}`,
    sql`json_extract(${events.data}, '$.status') = 'completed'`,
  ];
  if (args.atOrBeforeSequence !== undefined) {
    conditions.push(lte(events.sequence, args.atOrBeforeSequence));
  }
  const row = db
    .select({ sequence: events.sequence })
    .from(events)
    .where(and(...conditions))
    .orderBy(desc(events.sequence))
    .limit(1)
    .get();
  return row?.sequence ?? null;
}

export function getLastStoredProviderThreadId(
  db: DbQueryConnection,
  threadId: string,
): string | null {
  const latestProviderRow = db
    .select({ providerThreadId: events.providerThreadId })
    .from(events)
    .where(
      sql`${events.threadId} = ${threadId}
        AND ${events.providerThreadId} IS NOT NULL
        AND ${events.sequence} > COALESCE((
          SELECT MAX(context_clear.sequence)
          FROM events AS context_clear
          WHERE context_clear.thread_id = ${threadId}
            AND context_clear.type = 'system/operation'
            AND json_extract(context_clear.data, '$.operation') = ${THREAD_CONTEXT_CLEAR_OPERATION}
            AND json_extract(context_clear.data, '$.status') = 'completed'
        ), 0)`,
    )
    .orderBy(sql`${events.sequence} DESC`)
    .limit(1)
    .get();
  if (!latestProviderRow?.providerThreadId) {
    return null;
  }

  return latestProviderRow.providerThreadId;
}

export function listThreadTurnInterruptionEventStates(
  db: DbQueryConnection,
  args: ListThreadTurnInterruptionEventStatesArgs,
): ThreadTurnInterruptionEventState[] {
  const threadIds = [...new Set(args.threadIds)];
  if (threadIds.length === 0) {
    return [];
  }

  const statesByThreadId = new Map<string, ThreadTurnInterruptionEventState>(
    threadIds.map((threadId) => [
      threadId,
      {
        activeTurnId: null,
        latestProviderThreadId: null,
        threadId,
      },
    ]),
  );

  const latestStartedTurnRows = db
    .select({
      threadId: events.threadId,
      turnId: events.turnId,
    })
    .from(events)
    .where(
      and(
        inArray(events.threadId, threadIds),
        eq(events.type, "turn/started"),
        isNotNull(events.turnId),
        isRootTurnStartedEventData,
        sql`${events.sequence} = (
          SELECT MAX(latest.sequence)
          FROM events AS latest
          WHERE latest.thread_id = ${events.threadId}
            AND latest.type = 'turn/started'
            AND latest.turn_id IS NOT NULL
            AND latest.parent_tool_call_id IS NULL
        )`,
        sql`NOT EXISTS (
          SELECT 1
          FROM events AS completed
          WHERE completed.thread_id = ${events.threadId}
            AND completed.turn_id = ${events.turnId}
            AND completed.type = 'turn/completed'
        )`,
      ),
    )
    .all();
  for (const row of latestStartedTurnRows) {
    if (row.turnId === null) {
      continue;
    }
    const state = statesByThreadId.get(row.threadId);
    if (state) {
      state.activeTurnId = row.turnId;
    }
  }

  const latestProviderRows = db
    .select({
      providerThreadId: events.providerThreadId,
      threadId: events.threadId,
    })
    .from(events)
    .where(
      and(
        inArray(events.threadId, threadIds),
        isNotNull(events.providerThreadId),
        sql`${events.sequence} = (
          SELECT MAX(latest.sequence)
          FROM events AS latest
          WHERE latest.thread_id = ${events.threadId}
            AND latest.provider_thread_id IS NOT NULL
            AND latest.sequence > COALESCE((
              SELECT MAX(context_clear.sequence)
              FROM events AS context_clear
              WHERE context_clear.thread_id = ${events.threadId}
                AND context_clear.type = 'system/operation'
                AND json_extract(context_clear.data, '$.operation') = ${THREAD_CONTEXT_CLEAR_OPERATION}
                AND json_extract(context_clear.data, '$.status') = 'completed'
            ), 0)
        )`,
      ),
    )
    .all();
  for (const row of latestProviderRows) {
    if (row.providerThreadId === null) {
      continue;
    }
    const state = statesByThreadId.get(row.threadId);
    if (state) {
      state.latestProviderThreadId = row.providerThreadId;
    }
  }

  return threadIds.flatMap((threadId) => {
    const state = statesByThreadId.get(threadId);
    return state ? [state] : [];
  });
}

export function listThreadIdsWithLatestHostDaemonRestartInterruption(
  db: DbConnection,
  args: ListThreadIdsWithLatestHostDaemonRestartInterruptionArgs,
): string[] {
  if (args.threadIds.length === 0) {
    return [];
  }

  return db
    .select({ threadId: events.threadId })
    .from(events)
    .where(
      and(
        inArray(events.threadId, [...args.threadIds]),
        eq(events.type, "system/thread/interrupted"),
        sql`json_extract(${events.data}, '$.reason') = 'host-daemon-restarted'`,
        sql`${events.sequence} = (
          SELECT MAX(latest.sequence)
          FROM events AS latest
          WHERE latest.thread_id = ${events.threadId}
        )`,
      ),
    )
    .all()
    .map((row) => row.threadId);
}

export function getLastStoredTurnRequestEvent(
  db: DbQueryConnection,
  threadId: string,
): StoredTurnRequestEventRow | null {
  return (
    db
      .select({
        data: events.data,
        sequence: events.sequence,
        threadId: events.threadId,
        type: events.type,
      })
      .from(events)
      .where(
        sql`${events.threadId} = ${threadId}
        AND (
          ${events.type} = 'client/turn/requested'
          OR (
            ${events.type} IN ('client/thread/start', 'client/turn/start')
            AND json_type(${events.data}, '$.input') IS NOT NULL
          )
        )`,
      )
      .orderBy(sql`${events.sequence} DESC`)
      .limit(1)
      .get() ?? null
  );
}

export interface RootTokenUsageAggregateRow {
  cachedInputTokens: number | null;
  completedTurnCount: number;
  inputTokens: number | null;
  latestCompletedTurnId: string | null;
  latestModel: string | null;
  measuredTurnCount: number;
  outputTokens: number | null;
  providerThreadId: string | null;
  threadId: string;
  totalTokens: number | null;
  validMeasuredTurnCount: number;
}

interface RootTokenUsageAggregateSqlRow {
  cached_input_tokens: number | null;
  completed_turn_count: number;
  input_tokens: number | null;
  latest_completed_turn_id: string | null;
  latest_model: string | null;
  measured_turn_count: number;
  output_tokens: number | null;
  provider_thread_id: string | null;
  thread_id: string;
  total_tokens: number | null;
  valid_measured_turn_count: number;
}

export interface RootTurnTokenUsageRow {
  cachedInputTokens: number | null;
  completedAt: number;
  completionSequence: number;
  hasPriorCompletedRootTurn: boolean;
  inputTokens: number | null;
  measurementValid: boolean;
  model: string | null;
  outputTokens: number | null;
  providerThreadId: string | null;
  threadId: string;
  totalTokens: number | null;
  turnId: string;
}

interface RootTurnTokenUsageSqlRow {
  cached_input_tokens: number | null;
  completed_at: number;
  completion_sequence: number;
  has_prior_completed_root_turn: number;
  input_tokens: number | null;
  measurement_valid: number;
  model: string | null;
  output_tokens: number | null;
  provider_thread_id: string | null;
  thread_id: string;
  total_tokens: number | null;
  turn_id: string;
}

export interface ListAcceptedTurnProjectionRowsArgs {
  afterSequence: number;
  limit: number;
  threadId: string;
}

/**
 * Metadata-only projection of one accepted input that is linked to a stored
 * client turn request. Prompt input and provider response content are
 * deliberately not part of this read model.
 */
export interface AcceptedTurnProjectionRow {
  acceptedAt: number;
  acceptedSequence: number;
  completedAt: number | null;
  completedSequence: number | null;
  terminalStatus: "completed" | "failed" | "interrupted" | null;
  clientRequestId: ClientTurnRequestId;
  executionThreadId: string;
  initiator: "user" | "agent" | "system";
  requestSequence: number;
  senderThreadId: string | null;
  turnId: string;
}

export interface ListAcceptedTurnProjectionPage {
  hasMore: boolean;
  items: AcceptedTurnProjectionRow[];
  nextAfterSequence: number | null;
}

interface AcceptedTurnProjectionCandidate {
  acceptedAt: number;
  acceptedSequence: number;
  completedAt: number | null;
  completedSequence: number | null;
  terminalStatus: string | null;
  acceptedClientRequestId: string | null;
  executionThreadId: string | null;
  requestData: string;
  requestSequence: number;
  turnId: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAcceptedTurnProjectionRecord(
  value: unknown,
): value is Record<string, unknown> {
  return isRecord(value);
}

function parseAcceptedTurnProjectionCandidate(
  candidate: AcceptedTurnProjectionCandidate,
): AcceptedTurnProjectionRow | null {
  const clientRequestId = clientTurnRequestIdSchema.safeParse(
    candidate.acceptedClientRequestId,
  );
  if (!clientRequestId.success) {
    return null;
  }

  let requestData: unknown;
  try {
    requestData = JSON.parse(candidate.requestData);
  } catch {
    return null;
  }
  if (!isAcceptedTurnProjectionRecord(requestData)) {
    return null;
  }
  const requestId = clientTurnRequestIdSchema.safeParse(requestData.requestId);
  const initiator = threadTurnInitiatorSchema.safeParse(requestData.initiator);
  const senderThreadId = requestData.senderThreadId;
  if (
    !requestId.success ||
    !initiator.success ||
    requestId.data !== clientRequestId.data ||
    (senderThreadId !== undefined &&
      senderThreadId !== null &&
      typeof senderThreadId !== "string") ||
    candidate.executionThreadId === null ||
    candidate.executionThreadId.length === 0 ||
    candidate.turnId === null ||
    candidate.turnId.length === 0
  ) {
    return null;
  }

  return {
    acceptedAt: candidate.acceptedAt,
    acceptedSequence: candidate.acceptedSequence,
    completedAt: candidate.completedAt,
    completedSequence: candidate.completedSequence,
    terminalStatus:
      candidate.terminalStatus === "completed" ||
      candidate.terminalStatus === "failed" ||
      candidate.terminalStatus === "interrupted"
        ? candidate.terminalStatus
        : null,
    clientRequestId: clientRequestId.data,
    executionThreadId: candidate.executionThreadId,
    initiator: initiator.data,
    requestSequence: candidate.requestSequence,
    senderThreadId: senderThreadId ?? null,
    turnId: candidate.turnId,
  };
}

/**
 * One bounded aggregate row per requested Thread. SQL selects the final usage
 * snapshot of each completed root turn before summing, so callers never scan
 * conversation rows or replay an unbounded event history in JavaScript.
 */
export function listRootTokenUsageAggregatesByThreadIds(
  db: DbConnection,
  args: { threadIds: readonly string[] },
): RootTokenUsageAggregateRow[] {
  if (args.threadIds.length === 0) {
    return [];
  }

  const requestedValues = args.threadIds.map(() => "(?)").join(", ");
  const rows = db.$client
    .prepare<string[], RootTokenUsageAggregateSqlRow>(
      `
        WITH requested(thread_id) AS (
          VALUES ${requestedValues}
        ),
        completed_root_turns AS (
          SELECT completed.thread_id, completed.turn_id,
                 MAX(completed.sequence) AS completed_sequence
          FROM events AS completed
          JOIN requested
            ON requested.thread_id = completed.thread_id
          WHERE completed.type = 'turn/completed'
            AND completed.turn_id IS NOT NULL
            AND EXISTS (
              SELECT 1
              FROM events AS started
              WHERE started.thread_id = completed.thread_id
                AND started.turn_id = completed.turn_id
                AND started.type = 'turn/started'
                AND COALESCE(
                  json_extract(started.data, '$.parentToolCallId'),
                  ''
                ) = ''
            )
          GROUP BY completed.thread_id, completed.turn_id
        ),
        ranked_usage AS (
          SELECT usage.thread_id, usage.turn_id, usage.provider_thread_id,
                 usage.sequence, usage.data,
                 ROW_NUMBER() OVER (
                   PARTITION BY usage.thread_id, usage.turn_id
                   ORDER BY usage.sequence DESC
                 ) AS usage_rank
          FROM events AS usage
          JOIN completed_root_turns
            ON completed_root_turns.thread_id = usage.thread_id
           AND completed_root_turns.turn_id = usage.turn_id
          WHERE usage.type = 'thread/tokenUsage/updated'
        ),
        latest_usage AS (
          SELECT thread_id, turn_id, provider_thread_id, sequence, data
          FROM ranked_usage
          WHERE usage_rank = 1
        ),
        latest_thread_usage AS (
          SELECT thread_id, turn_id, provider_thread_id, sequence,
                 ROW_NUMBER() OVER (
                   PARTITION BY thread_id
                   ORDER BY sequence DESC
                 ) AS thread_usage_rank
          FROM latest_usage
        )
        SELECT requested.thread_id AS thread_id,
               COUNT(completed_root_turns.turn_id) AS completed_turn_count,
               COUNT(latest_usage.turn_id) AS measured_turn_count,
               SUM(
                 CASE
                   WHEN latest_usage.turn_id IS NOT NULL
                    AND json_type(
                      latest_usage.data,
                      '$.tokenUsage.last.inputTokens'
                    ) IN ('integer', 'real')
                    AND json_type(
                      latest_usage.data,
                      '$.tokenUsage.last.cachedInputTokens'
                    ) IN ('integer', 'real')
                    AND json_type(
                      latest_usage.data,
                      '$.tokenUsage.last.outputTokens'
                    ) IN ('integer', 'real')
                    AND json_type(
                      latest_usage.data,
                      '$.tokenUsage.last.totalTokens'
                    ) IN ('integer', 'real')
                    AND json_extract(
                      latest_usage.data,
                      '$.tokenUsage.last.inputTokens'
                    ) >= 0
                    AND json_extract(
                      latest_usage.data,
                      '$.tokenUsage.last.cachedInputTokens'
                    ) >= 0
                    AND json_extract(
                      latest_usage.data,
                      '$.tokenUsage.last.cachedInputTokens'
                    ) <= json_extract(
                      latest_usage.data,
                      '$.tokenUsage.last.inputTokens'
                    )
                    AND json_extract(
                      latest_usage.data,
                      '$.tokenUsage.last.outputTokens'
                    ) >= 0
                    AND json_extract(
                      latest_usage.data,
                      '$.tokenUsage.last.totalTokens'
                    ) >= 0
                   THEN 1
                   ELSE 0
                 END
               ) AS valid_measured_turn_count,
               CASE WHEN COUNT(latest_usage.turn_id) = 0 THEN NULL ELSE
                 SUM(CAST(json_extract(
                   latest_usage.data,
                   '$.tokenUsage.last.inputTokens'
                 ) AS INTEGER)) END AS input_tokens,
               CASE WHEN COUNT(latest_usage.turn_id) = 0 THEN NULL ELSE
                 SUM(CAST(json_extract(
                   latest_usage.data,
                   '$.tokenUsage.last.cachedInputTokens'
                 ) AS INTEGER)) END AS cached_input_tokens,
               CASE WHEN COUNT(latest_usage.turn_id) = 0 THEN NULL ELSE
                 SUM(CAST(json_extract(
                   latest_usage.data,
                   '$.tokenUsage.last.outputTokens'
                 ) AS INTEGER)) END AS output_tokens,
               CASE WHEN COUNT(latest_usage.turn_id) = 0 THEN NULL ELSE
                 SUM(CAST(json_extract(
                   latest_usage.data,
                   '$.tokenUsage.last.totalTokens'
                 ) AS INTEGER)) END AS total_tokens,
               latest_identity.turn_id AS latest_completed_turn_id,
               latest_identity.provider_thread_id AS provider_thread_id,
               (
                 SELECT json_extract(request_event.data, '$.execution.model')
                 FROM events AS request_event
                 WHERE request_event.thread_id = requested.thread_id
                   AND request_event.turn_id = latest_identity.turn_id
                   AND request_event.type = 'client/turn/requested'
                 ORDER BY request_event.sequence DESC
                 LIMIT 1
               ) AS latest_model
        FROM requested
        LEFT JOIN completed_root_turns
          ON completed_root_turns.thread_id = requested.thread_id
        LEFT JOIN latest_usage
          ON latest_usage.thread_id = completed_root_turns.thread_id
         AND latest_usage.turn_id = completed_root_turns.turn_id
        LEFT JOIN latest_thread_usage AS latest_identity
          ON latest_identity.thread_id = requested.thread_id
         AND latest_identity.thread_usage_rank = 1
        GROUP BY requested.thread_id
        ORDER BY requested.thread_id
      `,
    )
    .all(...args.threadIds);

  return rows.map((row) => ({
    cachedInputTokens: row.cached_input_tokens,
    completedTurnCount: row.completed_turn_count,
    inputTokens: row.input_tokens,
    latestCompletedTurnId: row.latest_completed_turn_id,
    latestModel: row.latest_model,
    measuredTurnCount: row.measured_turn_count,
    outputTokens: row.output_tokens,
    providerThreadId: row.provider_thread_id,
    threadId: row.thread_id,
    totalTokens: row.total_tokens,
    validMeasuredTurnCount: row.valid_measured_turn_count,
  }));
}

/**
 * Returns one final provider-usage measurement for each explicitly requested
 * completed root Turn. The query is bounded by Turn identity and selects only
 * the last usage snapshot, so a timeline page never reads every streaming
 * usage event or another Turn's history.
 */
export function listRootTurnTokenUsageByTurnIds(
  db: DbConnection,
  args: { threadId: string; turnIds: readonly string[] },
): RootTurnTokenUsageRow[] {
  const turnIds = [...new Set(args.turnIds)];
  if (turnIds.length === 0) {
    return [];
  }

  const rows = db.$client
    .prepare<[string, string], RootTurnTokenUsageSqlRow>(
      `
        WITH requested(turn_id) AS (
          SELECT CAST(value AS TEXT)
          FROM json_each(?)
        ),
        ranked_completed AS (
          SELECT completed.thread_id, completed.turn_id,
                 completed.sequence AS completion_sequence,
                 completed.created_at AS completed_at,
                 ROW_NUMBER() OVER (
                   PARTITION BY completed.thread_id, completed.turn_id
                   ORDER BY completed.sequence DESC
                 ) AS completion_rank
          FROM events AS completed
          JOIN requested ON requested.turn_id = completed.turn_id
          WHERE completed.thread_id = ?
            AND completed.type = 'turn/completed'
            AND completed.turn_id IS NOT NULL
            AND EXISTS (
              SELECT 1
              FROM events AS started
              WHERE started.thread_id = completed.thread_id
                AND started.turn_id = completed.turn_id
                AND started.type = 'turn/started'
                AND COALESCE(
                  json_extract(started.data, '$.parentToolCallId'),
                  ''
                ) = ''
            )
        ),
        completed_root_turns AS (
          SELECT thread_id, turn_id, completion_sequence, completed_at
          FROM ranked_completed
          WHERE completion_rank = 1
        ),
        ranked_usage AS (
          SELECT usage.thread_id, usage.turn_id, usage.provider_thread_id,
                 usage.sequence, usage.data,
                 ROW_NUMBER() OVER (
                   PARTITION BY usage.thread_id, usage.turn_id
                   ORDER BY usage.sequence DESC
                 ) AS usage_rank
          FROM events AS usage
          JOIN completed_root_turns AS completed
            ON completed.thread_id = usage.thread_id
           AND completed.turn_id = usage.turn_id
          WHERE usage.type = 'thread/tokenUsage/updated'
        ),
        latest_usage AS (
          SELECT thread_id, turn_id, provider_thread_id, sequence, data
          FROM ranked_usage
          WHERE usage_rank = 1
        ),
        measured AS (
          SELECT completed.thread_id, completed.turn_id,
                 completed.completion_sequence, completed.completed_at,
                 latest_usage.provider_thread_id, latest_usage.data,
                 CASE
                   WHEN latest_usage.turn_id IS NOT NULL
                    AND json_type(
                      latest_usage.data,
                      '$.tokenUsage.last.inputTokens'
                    ) IN ('integer', 'real')
                    AND json_type(
                      latest_usage.data,
                      '$.tokenUsage.last.cachedInputTokens'
                    ) IN ('integer', 'real')
                    AND json_type(
                      latest_usage.data,
                      '$.tokenUsage.last.outputTokens'
                    ) IN ('integer', 'real')
                    AND json_type(
                      latest_usage.data,
                      '$.tokenUsage.last.totalTokens'
                    ) IN ('integer', 'real')
                    AND json_extract(
                      latest_usage.data,
                      '$.tokenUsage.last.inputTokens'
                    ) >= 0
                    AND json_extract(
                      latest_usage.data,
                      '$.tokenUsage.last.cachedInputTokens'
                    ) >= 0
                    AND json_extract(
                      latest_usage.data,
                      '$.tokenUsage.last.cachedInputTokens'
                    ) <= json_extract(
                      latest_usage.data,
                      '$.tokenUsage.last.inputTokens'
                    )
                    AND json_extract(
                      latest_usage.data,
                      '$.tokenUsage.last.outputTokens'
                    ) >= 0
                    AND json_extract(
                      latest_usage.data,
                      '$.tokenUsage.last.totalTokens'
                    ) >= 0
                   THEN 1
                   ELSE 0
                 END AS measurement_valid
          FROM completed_root_turns AS completed
          LEFT JOIN latest_usage
            ON latest_usage.thread_id = completed.thread_id
           AND latest_usage.turn_id = completed.turn_id
        )
        SELECT measured.thread_id, measured.turn_id,
               measured.completion_sequence, measured.completed_at,
               measured.measurement_valid,
               CASE WHEN measured.measurement_valid = 1 THEN CAST(
                 json_extract(measured.data, '$.tokenUsage.last.inputTokens')
                 AS INTEGER
               ) ELSE NULL END AS input_tokens,
               CASE WHEN measured.measurement_valid = 1 THEN CAST(
                 json_extract(
                   measured.data,
                   '$.tokenUsage.last.cachedInputTokens'
                 ) AS INTEGER
               ) ELSE NULL END AS cached_input_tokens,
               CASE WHEN measured.measurement_valid = 1 THEN CAST(
                 json_extract(measured.data, '$.tokenUsage.last.outputTokens')
                 AS INTEGER
               ) ELSE NULL END AS output_tokens,
               CASE WHEN measured.measurement_valid = 1 THEN CAST(
                 json_extract(measured.data, '$.tokenUsage.last.totalTokens')
                 AS INTEGER
               ) ELSE NULL END AS total_tokens,
               COALESCE(
                 measured.provider_thread_id,
                 (
                   SELECT identity.provider_thread_id
                   FROM events AS identity
                   WHERE identity.thread_id = measured.thread_id
                     AND identity.turn_id = measured.turn_id
                     AND identity.provider_thread_id IS NOT NULL
                   ORDER BY identity.sequence DESC
                   LIMIT 1
                 )
               ) AS provider_thread_id,
               (
                 SELECT json_extract(request_event.data, '$.execution.model')
                 FROM events AS request_event
                 WHERE request_event.thread_id = measured.thread_id
                   AND request_event.turn_id = measured.turn_id
                   AND request_event.type = 'client/turn/requested'
                 ORDER BY request_event.sequence DESC
                 LIMIT 1
               ) AS model,
               EXISTS (
                 SELECT 1
                 FROM events AS prior_completed
                 WHERE prior_completed.thread_id = measured.thread_id
                   AND prior_completed.type = 'turn/completed'
                   AND prior_completed.turn_id IS NOT NULL
                   AND prior_completed.sequence < measured.completion_sequence
                   AND EXISTS (
                     SELECT 1
                     FROM events AS prior_started
                     WHERE prior_started.thread_id = prior_completed.thread_id
                       AND prior_started.turn_id = prior_completed.turn_id
                       AND prior_started.type = 'turn/started'
                       AND COALESCE(
                         json_extract(
                           prior_started.data,
                           '$.parentToolCallId'
                         ),
                         ''
                       ) = ''
                   )
               ) AS has_prior_completed_root_turn
        FROM measured
        ORDER BY measured.completion_sequence
      `,
    )
    .all(JSON.stringify(turnIds), args.threadId);

  return rows.map((row) => ({
    cachedInputTokens: row.cached_input_tokens,
    completedAt: row.completed_at,
    completionSequence: row.completion_sequence,
    hasPriorCompletedRootTurn: row.has_prior_completed_root_turn === 1,
    inputTokens: row.input_tokens,
    measurementValid: row.measurement_valid === 1,
    model: row.model,
    outputTokens: row.output_tokens,
    providerThreadId: row.provider_thread_id,
    threadId: row.thread_id,
    totalTokens: row.total_tokens,
    turnId: row.turn_id,
  }));
}

/**
 * Reads the latest Engine session identity already persisted for each
 * explicitly requested bb Thread. This is product-safe diagnostic identity;
 * it is not a prompt-cache key and must never be used to infer one.
 */
export function listLatestProviderSessionIdsByThreadIds(
  db: DbQueryConnection,
  args: { threadIds: readonly string[] },
): Array<{ providerSessionId: string; threadId: string }> {
  const threadIds = [...new Set(args.threadIds)];
  if (threadIds.length === 0) return [];

  const identityType = "thread/identity" satisfies ThreadEventType;
  const rows = db
    .select({
      data: events.data,
      threadId: events.threadId,
    })
    .from(events)
    .where(
      and(
        inArray(events.threadId, threadIds),
        eq(events.type, identityType),
        sql`${events.sequence} = (
          SELECT MAX(latest.sequence)
          FROM events AS latest
          WHERE latest.thread_id = ${events.threadId}
            AND latest.type = ${identityType}
        )`,
      ),
    )
    .all();

  return rows.flatMap((row) => {
    let data: unknown;
    try {
      data = JSON.parse(row.data);
    } catch {
      return [];
    }
    if (
      !isRecord(data) ||
      typeof data.providerSessionId !== "string" ||
      data.providerSessionId.length === 0
    ) {
      return [];
    }
    return [
      { providerSessionId: data.providerSessionId, threadId: row.threadId },
    ];
  });
}

/**
 * Pages forward through accepted inputs that have a valid, preceding client
 * turn request. The query intentionally reads request JSON only to validate
 * the linkage and extract origin metadata; it never returns request input or
 * any assistant/provider output.
 */
export function listAcceptedTurnProjectionPage(
  db: DbQueryConnection,
  args: ListAcceptedTurnProjectionRowsArgs,
): ListAcceptedTurnProjectionPage {
  const acceptedType = "turn/input/accepted" satisfies ThreadEventType;
  const requestType = "client/turn/requested" satisfies ThreadEventType;
  const accepted = alias(events, "accepted_turn_projection");
  const request = alias(events, "accepted_turn_projection_request");
  const newerRequest = alias(events, "newer_accepted_turn_projection_request");
  const acceptedClientRequestId = sql<string | null>`CASE
    WHEN json_valid(${accepted.data})
    THEN json_extract(${accepted.data}, '$.clientRequestId')
    ELSE NULL
  END`;
  const requestClientRequestId = sql<string | null>`CASE
    WHEN json_valid(${request.data})
    THEN json_extract(${request.data}, '$.requestId')
    ELSE NULL
  END`;
  const newerRequestClientRequestId = sql<string | null>`CASE
    WHEN json_valid(${newerRequest.data})
    THEN json_extract(${newerRequest.data}, '$.requestId')
    ELSE NULL
  END`;
  const completedSequence = sql<number | null>`(
    SELECT MIN(completed.sequence)
    FROM events completed
    WHERE completed.thread_id = ${accepted.threadId}
      AND completed.turn_id = ${accepted.turnId}
      AND completed.type = 'turn/completed'
  )`;
  const completedAt = sql<number | null>`(
    SELECT completed.created_at
    FROM events completed
    WHERE completed.thread_id = ${accepted.threadId}
      AND completed.turn_id = ${accepted.turnId}
      AND completed.type = 'turn/completed'
    ORDER BY completed.sequence
    LIMIT 1
  )`;
  const terminalStatus = sql<string | null>`(
    SELECT CASE
      WHEN json_valid(completed.data)
        AND json_extract(completed.data, '$.status') IN ('completed', 'failed', 'interrupted')
      THEN json_extract(completed.data, '$.status')
      ELSE NULL
    END
    FROM events completed
    WHERE completed.thread_id = ${accepted.threadId}
      AND completed.turn_id = ${accepted.turnId}
      AND completed.type = 'turn/completed'
    ORDER BY completed.sequence
    LIMIT 1
  )`;
  const candidates: AcceptedTurnProjectionRow[] = [];
  let scanAfterSequence = args.afterSequence;

  while (candidates.length < args.limit + 1) {
    const rows = db
      .select({
        acceptedAt: accepted.createdAt,
        acceptedSequence: accepted.sequence,
        completedAt,
        completedSequence,
        terminalStatus,
        acceptedClientRequestId,
        executionThreadId: accepted.providerThreadId,
        requestData: request.data,
        requestSequence: request.sequence,
        turnId: accepted.turnId,
      })
      .from(accepted)
      .innerJoin(
        request,
        and(
          eq(request.threadId, accepted.threadId),
          eq(request.type, requestType),
          lt(request.sequence, accepted.sequence),
          eq(requestClientRequestId, acceptedClientRequestId),
          notExists(
            db
              .select({ one: sql`1` })
              .from(newerRequest)
              .where(
                and(
                  eq(newerRequest.threadId, accepted.threadId),
                  eq(newerRequest.type, requestType),
                  gt(newerRequest.sequence, request.sequence),
                  lt(newerRequest.sequence, accepted.sequence),
                  eq(newerRequestClientRequestId, acceptedClientRequestId),
                ),
              ),
          ),
        ),
      )
      .where(
        and(
          eq(accepted.threadId, args.threadId),
          eq(accepted.type, acceptedType),
          gt(accepted.sequence, scanAfterSequence),
        ),
      )
      .orderBy(accepted.sequence)
      .limit(args.limit + 1)
      .all();

    if (rows.length === 0) {
      break;
    }
    scanAfterSequence = rows[rows.length - 1].acceptedSequence;
    for (const row of rows) {
      const parsed = parseAcceptedTurnProjectionCandidate(row);
      if (parsed) {
        candidates.push(parsed);
        if (candidates.length === args.limit + 1) {
          break;
        }
      }
    }
    if (rows.length < args.limit + 1) {
      break;
    }
  }

  const hasMore = candidates.length > args.limit;
  const items = hasMore ? candidates.slice(0, args.limit) : candidates;
  return {
    hasMore,
    items,
    nextAfterSequence:
      hasMore && items.length > 0
        ? items[items.length - 1].acceptedSequence
        : null,
  };
}

export function listCompletedTurnsByThreadIds(
  db: DbQueryConnection,
  threadIds: readonly string[],
): CompletedStoredTurnRow[] {
  if (threadIds.length === 0) {
    return [];
  }

  return db
    .select({
      threadId: events.threadId,
      turnId: events.turnId,
    })
    .from(events)
    .where(
      and(
        inArray(events.threadId, [...threadIds]),
        eq(events.type, "turn/completed"),
        isNotNull(events.turnId),
      ),
    )
    .all()
    .flatMap((row) =>
      row.turnId === null
        ? []
        : [
            {
              threadId: row.threadId,
              turnId: row.turnId,
            },
          ],
    );
}

export function pruneThreadEventsBeforeSequence(
  db: DbConnection,
  args: PruneThreadEventsBeforeSequenceArgs,
): number {
  if (args.sequenceCutoff <= 0 || args.types.length === 0) {
    return 0;
  }

  const result = db
    .delete(events)
    .where(
      and(
        eq(events.threadId, args.threadId),
        lte(events.sequence, args.sequenceCutoff),
        inArray(events.type, [...args.types]),
      ),
    )
    .run();

  return result.changes;
}

function pruneLatestRowsForContextWindowUsageBeforeSequence(
  db: DbConnection,
  args: {
    contextWindowJsonPath: string;
    eventType:
      | "thread/contextWindowUsage/updated"
      | "thread/tokenUsage/updated";
    sequenceCutoff: number;
    threadId: string;
  },
): number {
  if (args.sequenceCutoff <= 0) {
    return 0;
  }

  const result = db.run(
    sql`WITH root_usage AS (
          SELECT usage.id, usage.sequence, usage.data
          FROM events AS usage
          WHERE usage.thread_id = ${args.threadId}
            AND usage.type = ${args.eventType}
            AND NOT EXISTS (
              SELECT 1
              FROM events AS nested_turn_started
              WHERE nested_turn_started.thread_id = usage.thread_id
                AND nested_turn_started.turn_id = usage.turn_id
                AND nested_turn_started.type = 'turn/started'
                AND nested_turn_started.parent_tool_call_id IS NOT NULL
            )
        )
        DELETE FROM events
        WHERE ${events.threadId} = ${args.threadId}
          AND ${events.type} = ${args.eventType}
          AND ${events.sequence} <= ${args.sequenceCutoff}
          AND ${events.id} NOT IN (
            SELECT root_usage.id
            FROM root_usage
            ORDER BY root_usage.sequence DESC
            LIMIT 1
          )
          AND ${events.id} NOT IN (
            SELECT root_usage.id
            FROM root_usage
            WHERE json_extract(root_usage.data, ${args.contextWindowJsonPath}) IS NOT NULL
            ORDER BY root_usage.sequence DESC
            LIMIT 1
          )`,
  );

  return result.changes;
}

export function pruneContextWindowUsageEventsBeforeSequence(
  db: DbConnection,
  args: PruneContextWindowUsageEventsBeforeSequenceArgs,
): number {
  return pruneLatestRowsForContextWindowUsageBeforeSequence(db, {
    threadId: args.threadId,
    sequenceCutoff: args.sequenceCutoff,
    eventType: "thread/contextWindowUsage/updated",
    contextWindowJsonPath: "$.contextWindowUsage.modelContextWindow",
  });
}

export function pruneTokenUsageEventsBeforeSequence(
  db: DbConnection,
  args: PruneTokenUsageEventsBeforeSequenceArgs,
): number {
  if (args.sequenceCutoff <= 0) {
    return 0;
  }

  const eventType = "thread/tokenUsage/updated" satisfies ThreadEventType;
  const result = db.run(
    sql`WITH root_usage AS (
          SELECT usage.id, usage.sequence, usage.data, usage.turn_id
          FROM events AS usage
          WHERE usage.thread_id = ${args.threadId}
            AND usage.type = ${eventType}
            AND NOT EXISTS (
              SELECT 1
              FROM events AS nested_turn_started
              WHERE nested_turn_started.thread_id = usage.thread_id
                AND nested_turn_started.turn_id = usage.turn_id
                AND nested_turn_started.type = 'turn/started'
                AND nested_turn_started.parent_tool_call_id IS NOT NULL
            )
        ),
        latest_by_turn AS (
          SELECT ranked.id
          FROM (
            SELECT root_usage.id,
                   ROW_NUMBER() OVER (
                     PARTITION BY root_usage.turn_id
                     ORDER BY root_usage.sequence DESC
                   ) AS usage_rank
            FROM root_usage
            WHERE root_usage.turn_id IS NOT NULL
          ) AS ranked
          WHERE ranked.usage_rank = 1
        )
        DELETE FROM events
        WHERE ${events.threadId} = ${args.threadId}
          AND ${events.type} = ${eventType}
          AND ${events.sequence} <= ${args.sequenceCutoff}
          AND ${events.id} NOT IN (SELECT latest_by_turn.id FROM latest_by_turn)
          AND ${events.id} NOT IN (
            SELECT root_usage.id
            FROM root_usage
            WHERE json_extract(root_usage.data, ${"$.tokenUsage.modelContextWindow"}) IS NOT NULL
            ORDER BY root_usage.sequence DESC
            LIMIT 1
          )`,
  );

  return result.changes;
}

export function pruneResolvedItemDeltas(
  db: DbConnection,
  args: PruneResolvedItemDeltasArgs,
): number {
  type PrunableResolvedDeltaEventType = Extract<
    ThreadEventType,
    | "item/agentMessage/delta"
    | "item/commandExecution/outputDelta"
    | "item/reasoning/summaryTextDelta"
    | "item/reasoning/textDelta"
  >;
  type PrunableResolvedDeltaCompletionItemKind = Extract<
    ThreadEventItemType,
    "agentMessage" | "commandExecution" | "reasoning"
  >;

  const prunableDeltaMatches = {
    "item/agentMessage/delta": "agentMessage",
    "item/commandExecution/outputDelta": "commandExecution",
    "item/reasoning/summaryTextDelta": "reasoning",
    "item/reasoning/textDelta": "reasoning",
  } satisfies Record<
    PrunableResolvedDeltaEventType,
    PrunableResolvedDeltaCompletionItemKind
  >;
  const itemCompletedType = "item/completed" satisfies ThreadEventType;

  const result = db.run(
    sql`DELETE FROM events
        WHERE rowid IN (
          SELECT candidate.rowid
          FROM events candidate
          WHERE candidate.thread_id = ${args.threadId}
          AND candidate.type IN (
            ${"item/agentMessage/delta" satisfies PrunableResolvedDeltaEventType},
            ${"item/commandExecution/outputDelta" satisfies PrunableResolvedDeltaEventType},
            ${"item/reasoning/summaryTextDelta" satisfies PrunableResolvedDeltaEventType},
            ${"item/reasoning/textDelta" satisfies PrunableResolvedDeltaEventType}
          )
          AND candidate.item_id IS NOT NULL
          AND candidate.turn_id IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM events completed
            WHERE completed.thread_id = candidate.thread_id
              AND completed.turn_id = candidate.turn_id
              AND completed.type = ${itemCompletedType}
              AND completed.item_kind = CASE
                WHEN candidate.type = ${"item/agentMessage/delta" satisfies PrunableResolvedDeltaEventType}
                  THEN ${prunableDeltaMatches["item/agentMessage/delta"]}
                WHEN candidate.type = ${"item/commandExecution/outputDelta" satisfies PrunableResolvedDeltaEventType}
                  THEN ${prunableDeltaMatches["item/commandExecution/outputDelta"]}
                WHEN candidate.type = ${"item/reasoning/summaryTextDelta" satisfies PrunableResolvedDeltaEventType}
                  THEN ${prunableDeltaMatches["item/reasoning/summaryTextDelta"]}
                WHEN candidate.type = ${"item/reasoning/textDelta" satisfies PrunableResolvedDeltaEventType}
                  THEN ${prunableDeltaMatches["item/reasoning/textDelta"]}
              END
              AND completed.item_id = candidate.item_id
              AND (
                candidate.type <> ${"item/commandExecution/outputDelta" satisfies PrunableResolvedDeltaEventType}
                OR json_type(completed.data, '$.item.aggregatedOutput') IS NOT NULL
              )
              AND completed.parent_tool_call_id IS candidate.parent_tool_call_id
          )
          AND EXISTS (
            SELECT 1
            FROM events earlier_delta
            WHERE earlier_delta.thread_id = candidate.thread_id
              AND earlier_delta.turn_id = candidate.turn_id
              AND earlier_delta.type = candidate.type
              AND earlier_delta.item_id = candidate.item_id
              AND earlier_delta.parent_tool_call_id IS candidate.parent_tool_call_id
              AND earlier_delta.sequence < candidate.sequence
          )
          LIMIT ${RESOLVED_ITEM_DELTA_PRUNE_BATCH_SIZE}
        )`,
  );

  return result.changes;
}

export function listOpenBackgroundTaskItemRowsForHost(
  db: DbQueryConnection,
  args: ListOpenBackgroundTaskItemRowsForHostArgs,
): OpenBackgroundTaskItemRow[] {
  const startedType = "item/started" satisfies ThreadEventType;
  const progressType = "item/backgroundTask/progress" satisfies ThreadEventType;
  const completedType =
    "item/backgroundTask/completed" satisfies ThreadEventType;
  const settled = alias(events, "settled_background_task");

  const rows = db
    .select({
      data: events.data,
      environmentId: threads.environmentId,
      itemId: events.itemId,
      providerThreadId: events.providerThreadId,
      threadId: events.threadId,
    })
    .from(events)
    .innerJoin(threads, eq(events.threadId, threads.id))
    .innerJoin(environments, eq(threads.environmentId, environments.id))
    .where(
      and(
        eq(environments.hostId, args.hostId),
        eq(events.itemKind, "backgroundTask"),
        inArray(events.type, [startedType, progressType]),
        isNotNull(events.itemId),
        notExists(
          db
            .select({ one: sql`1` })
            .from(settled)
            .where(
              and(
                eq(settled.threadId, events.threadId),
                eq(settled.itemId, events.itemId),
                eq(settled.type, completedType),
              ),
            ),
        ),
        sql`${events.sequence} = (
          SELECT MAX(latest.sequence)
          FROM events latest
          WHERE latest.thread_id = ${events.threadId}
            AND latest.item_id = ${events.itemId}
            AND latest.type IN (${startedType}, ${progressType})
        )`,
      ),
    )
    .orderBy(events.threadId, events.itemId)
    .all();

  return rows.flatMap((row) =>
    row.itemId === null ? [] : [{ ...row, itemId: row.itemId }],
  );
}

export function listOpenBackgroundTaskItemRowsForThread(
  db: DbQueryConnection,
  args: ListOpenBackgroundTaskItemRowsForThreadArgs,
): OpenBackgroundTaskItemRow[] {
  const startedType = "item/started" satisfies ThreadEventType;
  const progressType = "item/backgroundTask/progress" satisfies ThreadEventType;
  const completedType =
    "item/backgroundTask/completed" satisfies ThreadEventType;
  const settled = alias(events, "settled_thread_background_task");

  const rows = db
    .select({
      data: events.data,
      environmentId: threads.environmentId,
      itemId: events.itemId,
      providerThreadId: events.providerThreadId,
      threadId: events.threadId,
    })
    .from(events)
    .innerJoin(threads, eq(events.threadId, threads.id))
    .where(
      and(
        eq(events.threadId, args.threadId),
        eq(events.itemKind, "backgroundTask"),
        inArray(events.type, [startedType, progressType]),
        isNotNull(events.itemId),
        notExists(
          db
            .select({ one: sql`1` })
            .from(settled)
            .where(
              and(
                eq(settled.threadId, events.threadId),
                eq(settled.itemId, events.itemId),
                eq(settled.type, completedType),
              ),
            ),
        ),
        sql`${events.sequence} = (
          SELECT MAX(latest.sequence)
          FROM events latest
          WHERE latest.thread_id = ${events.threadId}
            AND latest.item_id = ${events.itemId}
            AND latest.type IN (${startedType}, ${progressType})
        )`,
      ),
    )
    .orderBy(events.itemId)
    .all();

  return rows.flatMap((row) =>
    row.itemId === null ? [] : [{ ...row, itemId: row.itemId }],
  );
}

export function pruneBackgroundTaskProgressEvents(
  db: DbConnection,
  args: PruneBackgroundTaskProgressEventsArgs,
): number {
  const progressType = "item/backgroundTask/progress" satisfies ThreadEventType;
  const completedType =
    "item/backgroundTask/completed" satisfies ThreadEventType;

  const result = db.run(
    sql`DELETE FROM events
        WHERE ${events.threadId} = ${args.threadId}
          AND ${events.type} = ${progressType}
          AND ${events.itemId} IS NOT NULL
          AND (
            EXISTS (
              SELECT 1
              FROM events completed
              WHERE completed.thread_id = ${events.threadId}
                AND completed.type = ${completedType}
                AND completed.item_id = ${events.itemId}
            )
            OR ${events.id} NOT IN (
              SELECT latest.id
              FROM events latest
              WHERE latest.thread_id = ${events.threadId}
                AND latest.type = ${progressType}
                AND latest.item_id = ${events.itemId}
              ORDER BY latest.sequence DESC
              LIMIT 1
            )
          )`,
  );

  return result.changes;
}
