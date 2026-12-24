import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAtomValue } from "jotai";
import type { ThreadTimelineResponse, TimelineRow } from "@bb/server-contract";
import type {
  PluginThreadConversationSegment,
  PluginThreadConversationSelection,
} from "@get-bb/plugin-sdk";
import {
  areTimelinePaginationCursorsEqual,
  buildLoadedTimelineState,
  mergeLoadedTimelineWithLatest,
  prependOlderTimelineRows,
  recoverLoadedTimelineAfterStaleCursor,
  type LoadedTimelineState,
} from "@bb/client-core";
import { useConnectionAwareQueryState } from "@/hooks/queries/connection-aware-query-state";
import { isTransientReadError } from "@/hooks/queries/query-helpers";
import { useThreadDetailRealtimeSubscription } from "@/hooks/useRealtimeSubscription";
import {
  buildThreadTimelineSnapshotRequest,
  fetchThreadTimelineSnapshot,
  threadTimelineSnapshotQueryOptions,
  useThreadTimeline,
  type ThreadTimelineSnapshotIdentity,
} from "@/hooks/queries/thread-queries";
import {
  cacheThreadTimelineSnapshots,
  replaceThreadTimeline,
} from "@/hooks/cache-owners/thread-detail-cache-owner";
import { BbHttpError, sdk } from "@/lib/sdk";
import {
  conversationSelectionSurfaceKey,
  projectTimelineRowsForConversationSelection,
} from "@/views/thread-detail/projectTimelineRowsForConversationSelection.js";
import {
  applyTreePlaybackToTimelineRows,
  treePlaybackFrameAtom,
} from "@/lib/tree-playback-frame";

interface UseThreadTimelineControllerArgs {
  conversationSelection?: PluginThreadConversationSelection | null;
  enabled?: boolean;
  surfaceKey?: string;
  threadId: string;
}

export interface UseThreadTimelineControllerResult {
  activeTurnId?: string | null;
  activePromptMode: ThreadTimelineResponse["activePromptMode"];
  activeThinking: ThreadTimelineResponse["activeThinking"];
  activeWorkflows: ThreadTimelineResponse["activeWorkflows"];
  activeBackgroundCommands: ThreadTimelineResponse["activeBackgroundCommands"];
  contextBoundarySeq: ThreadTimelineResponse["contextBoundarySeq"];
  contextWindowUsage: ThreadTimelineResponse["contextWindowUsage"];
  goal: ThreadTimelineResponse["goal"];
  modelFallback: ThreadTimelineResponse["modelFallback"];
  hasOlderTimelineRows: boolean;
  isLoadingOlderTimelineRows: boolean;
  loadOlderTimelineRows: () => Promise<void>;
  pendingTodos: ThreadTimelineResponse["pendingTodos"];
  timelineError: Error | null;
  timelineLoading: boolean;
  timelineRows: TimelineRow[];
}

interface SelectionLoadedTimelineEntry {
  latestSnapshot: ThreadTimelineResponse;
  loaded: LoadedTimelineState;
}

interface SelectionLoadedTimelines {
  entries: ReadonlyMap<string, SelectionLoadedTimelineEntry>;
  surfaceKey: string;
}

interface OlderTimelineRequest {
  controller: AbortController;
  surfaceKey: string;
}

interface SelectionOlderTarget {
  cursor: NonNullable<LoadedTimelineState["olderCursor"]>;
  identity: ThreadTimelineSnapshotIdentity;
}

const EMPTY_SELECTION_ENTRIES: ReadonlyMap<
  string,
  SelectionLoadedTimelineEntry
> = new Map();

function isStaleTimelinePaginationCursorError(error: Error): boolean {
  return (
    error instanceof BbHttpError &&
    error.status === 400 &&
    error.code === "invalid_request"
  );
}

function snapshotIdentityForSegment(
  segment: PluginThreadConversationSegment,
): ThreadTimelineSnapshotIdentity {
  return {
    threadId: segment.threadId,
    throughSequence: segment.throughSequence,
  };
}

function snapshotIdentityKey(identity: ThreadTimelineSnapshotIdentity): string {
  return `${identity.threadId}:${identity.throughSequence ?? "live"}`;
}

function uniqueSnapshotIdentities(
  selection: PluginThreadConversationSelection | null,
): ThreadTimelineSnapshotIdentity[] {
  if (selection === null) return [];
  const identities: ThreadTimelineSnapshotIdentity[] = [];
  const seen = new Set<string>();
  for (const segment of selection.segments) {
    const identity = snapshotIdentityForSegment(segment);
    const key = snapshotIdentityKey(identity);
    if (seen.has(key)) continue;
    seen.add(key);
    identities.push(identity);
  }
  return identities;
}

function loadedTimelineFromSnapshot(
  snapshot: ThreadTimelineResponse,
  surfaceKey: string,
): LoadedTimelineState {
  return buildLoadedTimelineState({
    latestWindowEndSequence: snapshot.maxSeq,
    latestRows: snapshot.rows,
    olderCursor: snapshot.timelinePage.olderCursor,
    surfaceKey,
  });
}

function appendTimelineRows(
  target: Map<string, TimelineRow[]>,
  threadId: string,
  rows: readonly TimelineRow[],
): void {
  const current = target.get(threadId);
  if (current === undefined) {
    target.set(threadId, [...rows]);
    return;
  }
  current.push(...rows);
}

function selectionActiveIdentity(
  selection: PluginThreadConversationSelection,
): ThreadTimelineSnapshotIdentity | null {
  for (const segment of [...selection.segments].reverse()) {
    if (segment.threadId === selection.activeThreadId) {
      return snapshotIdentityForSegment(segment);
    }
  }
  return null;
}

export function useThreadTimelineController({
  conversationSelection = null,
  enabled = true,
  surfaceKey: explicitSurfaceKey,
  threadId,
}: UseThreadTimelineControllerArgs): UseThreadTimelineControllerResult {
  const queryClient = useQueryClient();
  const treePlaybackFrame = useAtomValue(treePlaybackFrameAtom);
  const latestTimelineQuery = useThreadTimeline(threadId, {
    enabled: enabled && conversationSelection === null,
    refetchOnMount: true,
  });
  useThreadDetailRealtimeSubscription(
    conversationSelection?.activeThreadId ?? threadId,
    { enabled: enabled && conversationSelection !== null },
  );
  const snapshotIdentities = useMemo(
    () => uniqueSnapshotIdentities(conversationSelection),
    [conversationSelection],
  );
  const selectionSnapshotQueries = useQueries({
    queries: snapshotIdentities.map((identity) => ({
      ...threadTimelineSnapshotQueryOptions(identity),
      enabled: enabled && conversationSelection !== null,
    })),
  });
  const selectionTimelinesByIdentity = useMemo(() => {
    const map = new Map<string, ThreadTimelineResponse>();
    for (const [index, identity] of snapshotIdentities.entries()) {
      const timeline = selectionSnapshotQueries[index]?.data;
      if (timeline !== undefined) {
        map.set(snapshotIdentityKey(identity), timeline);
      }
    }
    return map;
  }, [selectionSnapshotQueries, snapshotIdentities]);
  const selectionKey = conversationSelectionSurfaceKey(conversationSelection);
  const baseSurfaceKey =
    conversationSelection === null
      ? (explicitSurfaceKey ?? threadId)
      : `${explicitSurfaceKey ?? threadId}:${selectionKey}`;
  const activeIdentity =
    conversationSelection === null
      ? null
      : selectionActiveIdentity(conversationSelection);
  const activeSelectionTimeline =
    activeIdentity === null
      ? undefined
      : selectionTimelinesByIdentity.get(snapshotIdentityKey(activeIdentity));
  const latestTimeline =
    conversationSelection === null
      ? latestTimelineQuery.data
      : activeSelectionTimeline;
  const contextBoundarySeq = latestTimeline?.contextBoundarySeq ?? null;
  const surfaceKey =
    contextBoundarySeq === null
      ? baseSurfaceKey
      : `${baseSurfaceKey}:context-boundary:${contextBoundarySeq}`;
  const [loadedTimeline, setLoadedTimeline] = useState<LoadedTimelineState>(
    () =>
      buildLoadedTimelineState({
        latestWindowEndSequence: null,
        latestRows: [],
        olderCursor: null,
        surfaceKey,
      }),
  );
  const [selectionLoadedTimelines, setSelectionLoadedTimelines] =
    useState<SelectionLoadedTimelines>(() => ({
      entries: EMPTY_SELECTION_ENTRIES,
      surfaceKey: "",
    }));
  const [isLoadingOlderTimelineRows, setIsLoadingOlderTimelineRows] =
    useState(false);
  const olderRequestRef = useRef<OlderTimelineRequest | null>(null);

  useEffect(() => {
    if (conversationSelection !== null) return;
    if (!latestTimeline) {
      setLoadedTimeline((current) =>
        current.surfaceKey === surfaceKey
          ? current
          : buildLoadedTimelineState({
              latestWindowEndSequence: null,
              latestRows: [],
              olderCursor: null,
              surfaceKey,
            }),
      );
      return;
    }

    setLoadedTimeline((current) =>
      mergeLoadedTimelineWithLatest({
        current,
        latestTimeline,
        surfaceKey,
      }),
    );
  }, [conversationSelection, latestTimeline, surfaceKey]);

  useEffect(() => {
    if (conversationSelection === null) return;
    if (
      snapshotIdentities.some(
        (identity) =>
          !selectionTimelinesByIdentity.has(snapshotIdentityKey(identity)),
      )
    ) {
      return;
    }
    setSelectionLoadedTimelines((current) => {
      let changed = current.surfaceKey !== surfaceKey;
      const entries =
        current.surfaceKey === surfaceKey
          ? new Map(current.entries)
          : new Map<string, SelectionLoadedTimelineEntry>();
      for (const identity of snapshotIdentities) {
        const key = snapshotIdentityKey(identity);
        const snapshot = selectionTimelinesByIdentity.get(key);
        if (snapshot === undefined) continue;
        const existing = entries.get(key);
        if (
          current.surfaceKey === surfaceKey &&
          existing?.latestSnapshot === snapshot
        ) {
          continue;
        }
        entries.set(key, {
          latestSnapshot: snapshot,
          loaded:
            existing === undefined
              ? loadedTimelineFromSnapshot(snapshot, surfaceKey)
              : mergeLoadedTimelineWithLatest({
                  current: existing.loaded,
                  latestTimeline: snapshot,
                  surfaceKey,
                }),
        });
        changed = true;
      }
      return changed ? { entries, surfaceKey } : current;
    });
  }, [
    conversationSelection,
    selectionSnapshotQueries,
    selectionTimelinesByIdentity,
    snapshotIdentities,
    surfaceKey,
  ]);

  useEffect(() => {
    olderRequestRef.current?.controller.abort();
    olderRequestRef.current = null;
    setIsLoadingOlderTimelineRows(false);
    return () => {
      olderRequestRef.current?.controller.abort();
      olderRequestRef.current = null;
    };
  }, [surfaceKey]);

  const selectedLoadedTimelineByIdentity = new Map<
    string,
    LoadedTimelineState
  >();
  if (conversationSelection !== null) {
    for (const identity of snapshotIdentities) {
      const key = snapshotIdentityKey(identity);
      const snapshot = selectionTimelinesByIdentity.get(key);
      if (snapshot === undefined) continue;
      const cached =
        selectionLoadedTimelines.surfaceKey === surfaceKey
          ? selectionLoadedTimelines.entries.get(key)?.loaded
          : undefined;
      selectedLoadedTimelineByIdentity.set(
        key,
        cached ?? loadedTimelineFromSnapshot(snapshot, surfaceKey),
      );
    }
  }

  const selectionRowsByThread = new Map<string, TimelineRow[]>();
  if (conversationSelection !== null) {
    for (const segment of conversationSelection.segments) {
      const entry = selectedLoadedTimelineByIdentity.get(
        snapshotIdentityKey(snapshotIdentityForSegment(segment)),
      );
      if (entry !== undefined) {
        appendTimelineRows(selectionRowsByThread, segment.threadId, entry.rows);
      }
    }
  }
  const unprojectedTimelineRows =
    loadedTimeline.surfaceKey === surfaceKey && loadedTimeline.rows.length > 0
      ? loadedTimeline.rows
      : (latestTimelineQuery.data?.rows ?? []);
  const timelineRows = applyTreePlaybackToTimelineRows(
    conversationSelection === null
      ? projectTimelineRowsForConversationSelection(
          new Map([[threadId, unprojectedTimelineRows]]),
          null,
          unprojectedTimelineRows,
        )
      : projectTimelineRowsForConversationSelection(
          selectionRowsByThread,
          conversationSelection,
          [],
        ),
    treePlaybackFrame,
  );

  let selectionOlderTarget: SelectionOlderTarget | null = null;
  if (conversationSelection !== null) {
    for (const segment of [...conversationSelection.segments].reverse()) {
      const identity = snapshotIdentityForSegment(segment);
      const entry = selectedLoadedTimelineByIdentity.get(
        snapshotIdentityKey(identity),
      );
      if (entry?.olderCursor !== null && entry?.olderCursor !== undefined) {
        selectionOlderTarget = { cursor: entry.olderCursor, identity };
        break;
      }
    }
  }
  const nextOlderCursor =
    loadedTimeline.surfaceKey === surfaceKey
      ? loadedTimeline.olderCursor
      : null;
  const hasOlderTimelineRows =
    conversationSelection === null
      ? nextOlderCursor !== null
      : selectionOlderTarget !== null;

  const loadOlderTimelineRows = useCallback(async (): Promise<void> => {
    if (
      !enabled ||
      olderRequestRef.current !== null ||
      (conversationSelection === null && (!nextOlderCursor || !threadId)) ||
      (conversationSelection !== null && selectionOlderTarget === null)
    ) {
      return;
    }

    let target: SelectionOlderTarget;
    if (conversationSelection === null) {
      target = {
        cursor: nextOlderCursor as NonNullable<
          LoadedTimelineState["olderCursor"]
        >,
        identity: { threadId, throughSequence: null },
      };
    } else {
      if (selectionOlderTarget === null) return;
      target = selectionOlderTarget;
    }
    const request: OlderTimelineRequest = {
      controller: new AbortController(),
      surfaceKey,
    };
    olderRequestRef.current = request;
    setIsLoadingOlderTimelineRows(true);
    const canCommit = () =>
      olderRequestRef.current === request &&
      !request.controller.signal.aborted &&
      request.surfaceKey === surfaceKey;

    try {
      const response = await sdk.threads.timeline({
        ...buildThreadTimelineSnapshotRequest({
          ...target.identity,
          signal: request.controller.signal,
        }),
        beforeAnchorId: target.cursor.anchorId,
        beforeAnchorSeq: String(target.cursor.anchorSeq),
      });
      if (!canCommit()) return;

      if (conversationSelection === null) {
        setLoadedTimeline((current) => {
          if (current.surfaceKey !== surfaceKey) return current;
          return {
            ...current,
            olderCursor: areTimelinePaginationCursorsEqual({
              left: current.olderCursor,
              right: target.cursor,
            })
              ? response.timelinePage.olderCursor
              : current.olderCursor,
            rows: prependOlderTimelineRows({
              loadedRows: current.rows,
              olderRows: response.rows,
            }),
          };
        });
        return;
      }

      const identityKey = snapshotIdentityKey(target.identity);
      setSelectionLoadedTimelines((current) => {
        if (current.surfaceKey !== surfaceKey) return current;
        const entry =
          current.entries.get(identityKey) ??
          (() => {
            const snapshot = selectionTimelinesByIdentity.get(identityKey);
            return snapshot
              ? {
                  latestSnapshot: snapshot,
                  loaded: loadedTimelineFromSnapshot(snapshot, surfaceKey),
                }
              : undefined;
          })();
        if (
          entry === undefined ||
          !areTimelinePaginationCursorsEqual({
            left: entry.loaded.olderCursor,
            right: target.cursor,
          })
        ) {
          return current;
        }
        const entries = new Map(current.entries);
        entries.set(identityKey, {
          ...entry,
          loaded: {
            ...entry.loaded,
            olderCursor: response.timelinePage.olderCursor,
            rows: prependOlderTimelineRows({
              loadedRows: entry.loaded.rows,
              olderRows: response.rows,
            }),
          },
        });
        return { entries, surfaceKey };
      });
    } catch (error) {
      if (request.controller.signal.aborted || !canCommit()) return;
      if (
        !(error instanceof Error) ||
        !isStaleTimelinePaginationCursorError(error)
      ) {
        throw error;
      }

      const recoveredLatestTimeline = await fetchThreadTimelineSnapshot({
        ...target.identity,
        signal: request.controller.signal,
      });
      if (!canCommit()) return;
      if (conversationSelection === null) {
        replaceThreadTimeline({
          queryClient,
          threadId: target.identity.threadId,
          timeline: recoveredLatestTimeline,
        });
        setLoadedTimeline((current) => {
          if (current.surfaceKey !== surfaceKey) return current;
          return recoverLoadedTimelineAfterStaleCursor({
            current,
            latestTimeline: recoveredLatestTimeline,
            surfaceKey,
          });
        });
        return;
      }

      const identityKey = snapshotIdentityKey(target.identity);
      cacheThreadTimelineSnapshots({
        queryClient,
        snapshots: [
          {
            threadId: target.identity.threadId,
            throughSequence: target.identity.throughSequence,
            timeline: recoveredLatestTimeline,
          },
        ],
      });
      setSelectionLoadedTimelines((current) => {
        if (current.surfaceKey !== surfaceKey) return current;
        const entry =
          current.entries.get(identityKey) ??
          (() => {
            const snapshot = selectionTimelinesByIdentity.get(identityKey);
            return snapshot
              ? {
                  latestSnapshot: snapshot,
                  loaded: loadedTimelineFromSnapshot(snapshot, surfaceKey),
                }
              : undefined;
          })();
        if (entry === undefined) return current;
        const entries = new Map(current.entries);
        entries.set(identityKey, {
          latestSnapshot: recoveredLatestTimeline,
          loaded: recoverLoadedTimelineAfterStaleCursor({
            current: entry.loaded,
            latestTimeline: recoveredLatestTimeline,
            surfaceKey,
          }),
        });
        return { entries, surfaceKey };
      });
    } finally {
      if (olderRequestRef.current === request) {
        olderRequestRef.current = null;
        setIsLoadingOlderTimelineRows(false);
      }
    }
  }, [
    conversationSelection,
    enabled,
    nextOlderCursor,
    queryClient,
    selectionOlderTarget,
    selectionTimelinesByIdentity,
    surfaceKey,
    threadId,
  ]);

  const selectionHasResolvedData =
    conversationSelection !== null &&
    snapshotIdentities.every((identity) =>
      selectionTimelinesByIdentity.has(snapshotIdentityKey(identity)),
    );
  const selectionIsFetching = selectionSnapshotQueries.some(
    (query) => query.isFetching,
  );
  const selectionError = selectionSnapshotQueries.find(
    (query) => query.isError,
  )?.error;
  const timelineQueryState = useConnectionAwareQueryState({
    hasResolvedData:
      conversationSelection === null
        ? latestTimelineQuery.data !== undefined || timelineRows.length > 0
        : selectionHasResolvedData,
    isFetching:
      conversationSelection === null
        ? latestTimelineQuery.isFetching
        : selectionIsFetching,
    isLoadingError:
      conversationSelection === null
        ? latestTimelineQuery.isLoadingError
        : selectionSnapshotQueries.some((query) => query.isLoadingError),
    isRecoverableLoadingError: isTransientReadError(
      conversationSelection === null
        ? latestTimelineQuery.error
        : selectionError,
    ),
  });
  const timelineLoading =
    conversationSelection === null
      ? latestTimelineQuery.isLoading ||
        (timelineQueryState.status === "loading" &&
          timelineRows.length === 0) ||
        (latestTimelineQuery.isFetching && timelineRows.length === 0)
      : !selectionHasResolvedData &&
        (selectionSnapshotQueries.some((query) => query.isLoading) ||
          timelineQueryState.status === "loading");
  const timelineError =
    timelineLoading || timelineQueryState.status !== "unavailable"
      ? null
      : ((conversationSelection === null
          ? latestTimelineQuery.error
          : selectionError) ?? null);

  return {
    activeTurnId: latestTimeline?.activeTurnId ?? null,
    activePromptMode: latestTimeline?.activePromptMode ?? null,
    activeThinking: latestTimeline?.activeThinking ?? null,
    activeWorkflows: latestTimeline?.activeWorkflows ?? [],
    activeBackgroundCommands: latestTimeline?.activeBackgroundCommands ?? [],
    contextBoundarySeq,
    contextWindowUsage: latestTimeline?.contextWindowUsage,
    goal: latestTimeline?.goal ?? null,
    modelFallback: latestTimeline?.modelFallback ?? null,
    hasOlderTimelineRows,
    isLoadingOlderTimelineRows,
    loadOlderTimelineRows,
    pendingTodos: latestTimeline?.pendingTodos ?? null,
    timelineError,
    timelineLoading,
    timelineRows,
  };
}
