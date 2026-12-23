import {
  listOpenTurnInputAcceptedRowsByThreadIds,
  listLatestProviderSessionIdsByThreadIds,
  listRootTokenUsageAggregatesByThreadIds,
  listRootTurnTokenUsageByTurnIds,
  listThreadsWithPendingInteractionState,
} from "@bb/db";
import type {
  ThreadProjection,
  ThreadProjectionTokenUsage,
  ThreadTurnProjection,
} from "@bb/server-contract";
import type { AppDeps } from "../../types.js";
import { ApiError } from "../../errors.js";
import { toThreadListEntryResponses } from "./thread-runtime-display.js";

interface BuildThreadProjectionsArgs {
  threadIds: readonly string[];
}

interface BuildThreadTurnProjectionsArgs {
  items: ReadonlyArray<{ threadId: string; turnId: string }>;
}

function isThreadTurnRunning(status: string): boolean {
  return status === "starting" || status === "active" || status === "stopping";
}

function buildTokenUsage(
  threadStatus: string,
  aggregate: ReturnType<typeof listRootTokenUsageAggregatesByThreadIds>[number],
): ThreadProjectionTokenUsage {
  const hasCompleteMeasurements =
    aggregate.completedTurnCount > 0 &&
    aggregate.measuredTurnCount === aggregate.completedTurnCount &&
    aggregate.validMeasuredTurnCount === aggregate.measuredTurnCount &&
    aggregate.inputTokens !== null &&
    aggregate.cachedInputTokens !== null &&
    aggregate.outputTokens !== null &&
    aggregate.totalTokens !== null;
  const inputTokens = hasCompleteMeasurements ? aggregate.inputTokens : null;
  const cachedInputTokens = hasCompleteMeasurements
    ? aggregate.cachedInputTokens
    : null;

  return {
    state: isThreadTurnRunning(threadStatus)
      ? "running"
      : aggregate.completedTurnCount === 0
        ? "not-eligible"
        : hasCompleteMeasurements
          ? "measured"
          : "unavailable",
    completedTurnCount: aggregate.completedTurnCount,
    cachedInputTokens,
    uncachedInputTokens:
      inputTokens === null || cachedInputTokens === null
        ? null
        : Math.max(0, inputTokens - cachedInputTokens),
    inputTokens,
    outputTokens: hasCompleteMeasurements ? aggregate.outputTokens : null,
    totalTokens: hasCompleteMeasurements ? aggregate.totalTokens : null,
    latestCompletedTurnId: aggregate.latestCompletedTurnId,
    model: aggregate.latestModel,
  };
}

function unavailableTurnUsage(
  threadStatus: string,
  turnIsOpen: boolean,
): ThreadProjectionTokenUsage {
  return {
    state:
      turnIsOpen && isThreadTurnRunning(threadStatus)
        ? "running"
        : "unavailable",
    completedTurnCount: 0,
    cachedInputTokens: null,
    uncachedInputTokens: null,
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    latestCompletedTurnId: null,
    model: null,
  };
}

function buildTurnTokenUsage(
  threadStatus: string,
  usage: ReturnType<typeof listRootTurnTokenUsageByTurnIds>[number] | undefined,
  turnIsOpen: boolean,
): ThreadProjectionTokenUsage {
  if (!usage) return unavailableTurnUsage(threadStatus, turnIsOpen);
  const measured =
    usage.measurementValid &&
    usage.inputTokens !== null &&
    usage.cachedInputTokens !== null &&
    usage.outputTokens !== null &&
    usage.totalTokens !== null;
  if (
    !measured &&
    turnIsOpen &&
    isThreadTurnRunning(threadStatus)
  ) {
    return unavailableTurnUsage(threadStatus, true);
  }
  const inputTokens = measured ? usage.inputTokens : null;
  const cachedInputTokens = measured ? usage.cachedInputTokens : null;
  return {
    state: measured ? "measured" : "unavailable",
    completedTurnCount: 1,
    cachedInputTokens,
    uncachedInputTokens:
      inputTokens === null || cachedInputTokens === null
        ? null
        : Math.max(0, inputTokens - cachedInputTokens),
    inputTokens,
    outputTokens: measured ? usage.outputTokens : null,
    totalTokens: measured ? usage.totalTokens : null,
    latestCompletedTurnId: usage.turnId,
    model: usage.model,
  };
}

/**
 * Compact identity/status/usage data for explicitly known Tree nodes. This
 * never projects a timeline and preserves the caller's identity order.
 */
export function buildThreadProjections(
  deps: Pick<AppDeps, "db" | "hub" | "providerRegistry">,
  args: BuildThreadProjectionsArgs,
): ThreadProjection[] {
  const threadRows = listThreadsWithPendingInteractionState(deps.db, {
    threadIds: args.threadIds,
    // Tree nodes can own hidden execution branches. This endpoint accepts an
    // explicit bounded identity set, unlike the sidebar's ordinary listing.
    includeHidden: true,
  });
  const threadEntries = toThreadListEntryResponses(deps, {
    threads: threadRows,
  });
  const threadById = new Map(
    threadEntries.map((thread) => [thread.id, thread]),
  );
  const aggregateById = new Map(
    listRootTokenUsageAggregatesByThreadIds(deps.db, {
      threadIds: args.threadIds,
    }).map((aggregate) => [aggregate.threadId, aggregate]),
  );
  const providerSessionIdByThreadId = new Map(
    listLatestProviderSessionIdsByThreadIds(deps.db, {
      threadIds: args.threadIds,
    }).map((identity) => [identity.threadId, identity.providerSessionId]),
  );
  const activeTurnByThreadId = new Map<
    string,
    { acceptedAt: number; turnId: string }
  >();
  for (const accepted of listOpenTurnInputAcceptedRowsByThreadIds(deps.db, {
    threadIds: args.threadIds,
  })) {
    if (accepted.turnId === null) continue;
    // The query is sequence-ordered within a Thread. If a provider has an
    // anomalous overlap, only the latest accepted identity can own its
    // Thread-level runtime projection.
    activeTurnByThreadId.set(accepted.threadId, {
      acceptedAt: accepted.createdAt,
      turnId: accepted.turnId,
    });
  }

  return args.threadIds.map((threadId) => {
    const thread = threadById.get(threadId);
    const aggregate = aggregateById.get(threadId);
    if (!thread || !aggregate) {
      throw new ApiError(404, "thread_not_found", "Thread not found");
    }
    return {
      thread,
      providerThreadId: aggregate.providerThreadId,
      backendSession: providerSessionIdByThreadId.has(threadId)
        ? {
            state: "established" as const,
            value: providerSessionIdByThreadId.get(threadId)!,
          }
        : { state: "not-established" as const },
      activeTurn: activeTurnByThreadId.get(threadId) ?? null,
      // The normal App Server event contract deliberately does not expose
      // prompt cache group/key telemetry. Do not infer either value from the
      // Engine session identity.
      promptCache: {
        group: { state: "unavailable" as const },
        key: { state: "unavailable" as const },
      },
      tokenUsage: buildTokenUsage(thread.status, aggregate),
    };
  });
}

/**
 * Returns final usage for an explicit, bounded set of accepted provider Turns.
 * Unlike buildThreadProjections, this intentionally never aggregates earlier
 * linear Turns that happen to share the same bb execution Thread.
 */
export function buildThreadTurnProjections(
  deps: Pick<AppDeps, "db">,
  args: BuildThreadTurnProjectionsArgs,
): ThreadTurnProjection[] {
  const requestedThreadIds = [
    ...new Set(args.items.map((item) => item.threadId)),
  ];
  const threadById = new Map(
    listThreadsWithPendingInteractionState(deps.db, {
      threadIds: requestedThreadIds,
      includeHidden: true,
    }).map((thread) => [thread.id, thread]),
  );
  if (threadById.size !== requestedThreadIds.length) {
    throw new ApiError(404, "thread_not_found", "Thread not found");
  }

  const usageByIdentity = new Map<
    string,
    ReturnType<typeof listRootTurnTokenUsageByTurnIds>[number]
  >();
  const turnIdsByThreadId = new Map<string, string[]>();
  for (const item of args.items) {
    const turnIds = turnIdsByThreadId.get(item.threadId) ?? [];
    turnIds.push(item.turnId);
    turnIdsByThreadId.set(item.threadId, turnIds);
  }
  for (const [threadId, turnIds] of turnIdsByThreadId) {
    for (const usage of listRootTurnTokenUsageByTurnIds(deps.db, {
      threadId,
      turnIds,
    })) {
      usageByIdentity.set(`${usage.threadId}\u0000${usage.turnId}`, usage);
    }
  }

  const openTurnIdByThreadId = new Map<string, string>();
  for (const accepted of listOpenTurnInputAcceptedRowsByThreadIds(deps.db, {
    threadIds: requestedThreadIds,
  })) {
    if (accepted.turnId === null) continue;
    openTurnIdByThreadId.set(accepted.threadId, accepted.turnId);
  }

  return args.items.map((item) => {
    const thread = threadById.get(item.threadId);
    if (!thread) {
      throw new ApiError(404, "thread_not_found", "Thread not found");
    }
    return {
      threadId: item.threadId,
      turnId: item.turnId,
      tokenUsage: buildTurnTokenUsage(
        thread.status,
        usageByIdentity.get(`${item.threadId}\u0000${item.turnId}`),
        openTurnIdByThreadId.get(item.threadId) === item.turnId,
      ),
    };
  });
}
