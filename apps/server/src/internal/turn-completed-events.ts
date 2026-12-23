import {
  findLastRootStoredTurnStarted,
  getLatestStoredThreadEventOfTypes,
  getLatestThreadSystemErrorEventRow,
  getThread,
  hasRootStoredTurnStarted,
  listStoredEventRowsInRange,
  listStoredTurnCompletedRowsByTurnIds,
} from "@bb/db";
import {
  requireThreadEventScopeTurnId,
  type ThreadEvent,
  type ThreadLifecycleEvent,
  type ThreadStatus,
} from "@bb/domain";
import type { AppDeps } from "../types.js";
import {
  pruneThreadEventHistoryBestEffort,
  resetActiveThreadEventPruningState,
} from "../services/system/event-pruning.js";
import { applyLoggedThreadLifecycleEvent } from "../services/threads/lifecycle-outcome.js";
import { parseStoredEvent } from "../services/threads/thread-data.js";

interface ApplyTurnCompletedEventResult {
  isRootTurnCompletion: boolean;
  nextStatus: ThreadStatus | null;
  thread: ReturnType<typeof getThread>;
}

function lifecycleEventForTurnCompletion(
  status: Extract<ThreadEvent, { type: "turn/completed" }>["status"],
): ThreadLifecycleEvent {
  if (status === "failed") {
    return { type: "run.failed" };
  }
  if (status === "interrupted") {
    return { type: "stop.settled" };
  }
  return { type: "run.succeeded" };
}

function recoversDisconnectedTurn(
  deps: Pick<AppDeps, "db">,
  payload: Extract<ThreadEvent, { type: "turn/completed" }>,
  turnId: string,
): boolean {
  const latestTurn = findLastRootStoredTurnStarted(deps.db, {
    threadId: payload.threadId,
  });
  if (latestTurn?.turnId !== turnId) return false;
  const errorRow = getLatestThreadSystemErrorEventRow(deps.db, {
    threadId: payload.threadId,
  });
  if (!errorRow || errorRow.turnId !== turnId) return false;
  const latestInterruption = getLatestStoredThreadEventOfTypes(deps.db, {
    threadId: payload.threadId,
    types: ["system/thread/interrupted"],
  });
  if (latestInterruption?.sequence !== errorRow.sequence + 1) return false;
  const completions = listStoredTurnCompletedRowsByTurnIds(deps.db, {
    threadId: payload.threadId,
    turnIds: [turnId],
  });
  const previous = completions.at(-2);
  const latest = completions.at(-1);
  if (
    previous?.sequence !== errorRow.sequence - 1 ||
    !latest ||
    latest.sequence <= errorRow.sequence + 1
  )
    return false;
  const latestEvent = parseStoredEvent(latest);
  if (
    latestEvent.type !== "turn/completed" ||
    latestEvent.status !== "completed" ||
    latestEvent.providerCheckpointId !== payload.providerCheckpointId
  )
    return false;
  const triple = listStoredEventRowsInRange(deps.db, {
    threadId: payload.threadId,
    seqStart: errorRow.sequence - 1,
    seqEnd: errorRow.sequence + 1,
  }).map(parseStoredEvent);
  const [completion, error, interruption] = triple;
  return (
    triple.length === 3 &&
    completion?.type === "turn/completed" &&
    completion.status === "interrupted" &&
    completion.scope.kind === "turn" &&
    completion.scope.turnId === turnId &&
    error?.type === "system/error" &&
    error.code === "thread_command_failed" &&
    error.scope.kind === "turn" &&
    error.scope.turnId === turnId &&
    interruption?.type === "system/thread/interrupted" &&
    interruption.scope.kind === "thread" &&
    interruption.reason === "host-daemon-restarted" &&
    interruption.cause === "host-connection-lost"
  );
}

export function applyTurnCompletedEvent(
  deps: Pick<AppDeps, "db" | "hub" | "logger" | "providerRegistry">,
  payload: Extract<ThreadEvent, { type: "turn/completed" }>,
): ApplyTurnCompletedEventResult {
  const thread = getThread(deps.db, payload.threadId);
  if (!thread) {
    return { isRootTurnCompletion: false, nextStatus: null, thread: null };
  }

  const turnId = requireThreadEventScopeTurnId({
    type: payload.type,
    scope: payload.scope,
  });
  const isRootTurnCompletion = hasRootStoredTurnStarted(deps.db, {
    threadId: payload.threadId,
    turnId,
  });
  if (!isRootTurnCompletion) {
    return { isRootTurnCompletion, nextStatus: null, thread };
  }

  const outcome = applyLoggedThreadLifecycleEvent(deps, {
    event:
      thread.status === "error" &&
      payload.status === "completed" &&
      recoversDisconnectedTurn(deps, payload, turnId)
        ? { type: "run.recovered" }
        : lifecycleEventForTurnCompletion(payload.status),
    threadId: payload.threadId,
  });
  const nextStatus = outcome.applied ? outcome.thread.status : null;

  if (nextStatus) {
    resetActiveThreadEventPruningState(payload.threadId);
  }

  if (nextStatus === "idle") {
    pruneThreadEventHistoryBestEffort(deps, {
      mode: "idle",
      threadId: payload.threadId,
    });
  }

  return { isRootTurnCompletion, nextStatus, thread };
}
