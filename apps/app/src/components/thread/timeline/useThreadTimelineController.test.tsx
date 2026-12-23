// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type {
  ThreadTimelineResponse,
  TimelineRow,
  TimelineUserConversationRow,
} from "@bb/server-contract";
import { mergeLatestTimelineRows } from "@bb/client-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BbHttpError, sdk } from "@/lib/sdk";
import { OPTIMISTIC_TIMELINE_ROW_ID_PREFIX } from "@bb/client-core";
import {
  threadTimelineQueryKey,
  threadTimelineSnapshotQueryKey,
} from "@/hooks/queries/query-keys";
import { createQueryClientTestHarness } from "@/test/queryClientTestHarness";
import { useThreadTimelineController } from "./useThreadTimelineController";
import { makeThreadTimelineResponse as makeTimelineResponse } from "@/test/fixtures/thread-responses";

vi.mock("@/lib/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/sdk")>();
  return {
    ...actual,
    sdk: { threads: { timeline: vi.fn() } },
  };
});

vi.mock("@/hooks/useRealtimeSubscription", () => ({
  useThreadDetailRealtimeSubscription: vi.fn(),
}));

vi.mock("@/hooks/useServerConnectionState", () => ({
  useServerConnectionState: () => "connected",
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function makeUserRow(
  id: string,
  sourceSeq: number,
): TimelineUserConversationRow {
  return {
    id,
    kind: "conversation",
    role: "user",
    threadId: "thread-1",
    turnId: null,
    sourceSeqStart: sourceSeq,
    sourceSeqEnd: sourceSeq,
    startedAt: 1,
    createdAt: 1,
    text: "hello",
    mentions: [],
    attachments: null,
    initiator: "user",
    senderThreadId: null,
    systemMessageKind: "unlabeled",
    systemMessageSubject: null,
    turnRequest: { isGrouped: false, kind: "message", status: "accepted" },
  };
}

describe("mergeLatestTimelineRows", () => {
  it("replaces a retained optimistic row with the server row it stands in for", () => {
    const optimistic = makeUserRow(`${OPTIMISTIC_TIMELINE_ROW_ID_PREFIX}a1`, 0);
    const serverRow = makeUserRow("thread-1:user-seed:5", 5);

    const merged = mergeLatestTimelineRows({
      latestRows: [serverRow],
      latestWindowStartSequence: 0,
      loadedRows: [optimistic],
    });

    expect(merged.rows.map((row) => row.id)).toEqual([serverRow.id]);
  });

  it("still appends genuinely disjoint server rows to retained ones", () => {
    const older = makeUserRow("thread-1:user-seed:1", 1);
    const newer = makeUserRow("thread-1:user-seed:5", 5);

    const merged = mergeLatestTimelineRows({
      latestRows: [newer],
      latestWindowStartSequence: 5,
      loadedRows: [older],
    });

    expect(merged.rows.map((row) => row.id)).toEqual([older.id, newer.id]);
  });

  it("keeps a pending optimistic row that the latest snapshot still carries", () => {
    const optimistic = makeUserRow(`${OPTIMISTIC_TIMELINE_ROW_ID_PREFIX}a1`, 0);

    const merged = mergeLatestTimelineRows({
      latestRows: [optimistic],
      latestWindowStartSequence: 0,
      loadedRows: [optimistic],
    });

    expect(merged.rows.map((row) => row.id)).toEqual([optimistic.id]);
  });
});

describe("useThreadTimelineController", () => {
  it("projects the selected Tree Node prefix onto the timeline", async () => {
    const first = makeUserRow("hi", 2);
    const second = makeUserRow("hellow", 5);
    vi.mocked(sdk.threads.timeline).mockResolvedValue(
      makeTimelineResponse({ rows: [first, second], maxSeq: 5 }),
    );

    const { wrapper } = createQueryClientTestHarness();
    const { result } = renderHook(
      () =>
        useThreadTimelineController({
          conversationSelection: {
            rootThreadId: "thread-1",
            selectedNodeId: "node_first",
            activeThreadId: "thread-1",
            segments: [{ threadId: "thread-1", throughSequence: 3 }],
          },
          threadId: "thread-1",
        }),
      { wrapper },
    );

    await waitFor(() => {
      expect(result.current.timelineRows.map((row) => row.id)).toEqual(["hi"]);
    });
  });

  it("projects cached hidden-branch snapshots and exposes the active Thread state", async () => {
    const root = makeUserRow("root-prefix", 2);
    const rootAfterFork = makeUserRow("root-after-fork", 8);
    const branch = {
      ...makeUserRow("hidden-branch", 4),
      threadId: "thread-hidden",
    };
    vi.mocked(sdk.threads.timeline).mockImplementation(({ threadId }) =>
      Promise.resolve(
        threadId === "thread-hidden"
          ? makeTimelineResponse({
              activeTurnId: "turn-hidden-active",
              activeThinking: {
                id: "thinking-hidden",
                startedAt: 1,
                text: "working in the hidden branch",
                updatedAt: 2,
              },
              rows: [branch],
            })
          : makeTimelineResponse({
              activeTurnId: "turn-root-active",
              rows: [root, rootAfterFork],
            }),
      ),
    );

    const { wrapper } = createQueryClientTestHarness();
    const { result } = renderHook(
      () =>
        useThreadTimelineController({
          conversationSelection: {
            rootThreadId: "thread-1",
            selectedNodeId: "node_hidden",
            activeThreadId: "thread-hidden",
            segments: [
              { threadId: "thread-1", throughSequence: 3 },
              { threadId: "thread-hidden", throughSequence: null },
            ],
          },
          threadId: "thread-1",
        }),
      { wrapper },
    );

    await waitFor(() => {
      expect(result.current.timelineRows.map((row) => row.id)).toEqual([
        root.id,
        branch.id,
      ]);
      expect(result.current.activeThinking?.id).toBe("thinking-hidden");
      expect(result.current.activeTurnId).toBe("turn-hidden-active");
    });
    expect(vi.mocked(sdk.threads.timeline)).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: "thread-1",
        throughSequence: "3",
      }),
    );
  });

  it("merges a refreshed hidden live snapshot without losing its older page", async () => {
    const root = makeUserRow("root-prefix", 2);
    const rootFuture = makeUserRow("root-after-fork", 8);
    const branchOlder = {
      ...makeUserRow("hidden-older", 4),
      threadId: "thread-hidden",
    };
    const branchLatest = {
      ...makeUserRow("hidden-latest", 5),
      threadId: "thread-hidden",
    };
    const branchNew = {
      ...makeUserRow("hidden-new", 6),
      threadId: "thread-hidden",
    };
    const initialRootSnapshot = makeTimelineResponse({
      maxSeq: 3,
      rows: [root],
    });
    const initialBranchSnapshot = makeTimelineResponse({
      maxSeq: 5,
      rows: [branchLatest],
      timelinePage: {
        hasOlderRows: true,
        olderCursor: { anchorId: branchLatest.id, anchorSeq: 5 },
      },
    });
    const refreshedBranchSnapshot = makeTimelineResponse({
      maxSeq: 6,
      rows: [branchLatest, branchNew],
      timelinePage: {
        hasOlderRows: true,
        olderCursor: { anchorId: branchLatest.id, anchorSeq: 5 },
      },
    });
    vi.mocked(sdk.threads.timeline).mockImplementation((args) => {
      if (args.threadId === "thread-hidden" && args.beforeAnchorId) {
        return Promise.resolve(
          makeTimelineResponse({
            maxSeq: 5,
            rows: [branchOlder],
            timelinePage: { kind: "older", olderCursor: null },
          }),
        );
      }
      if (args.threadId === "thread-hidden") {
        return Promise.resolve(refreshedBranchSnapshot);
      }
      return Promise.resolve(initialRootSnapshot);
    });

    const { queryClient, wrapper } = createQueryClientTestHarness();
    queryClient.setQueryData(
      threadTimelineSnapshotQueryKey("thread-1", 3),
      initialRootSnapshot,
    );
    queryClient.setQueryData(
      threadTimelineSnapshotQueryKey("thread-hidden", null),
      initialBranchSnapshot,
    );
    const { result, rerender } = renderHook(
      () =>
        useThreadTimelineController({
          conversationSelection: {
            rootThreadId: "thread-1",
            selectedNodeId: "node_hidden",
            activeThreadId: "thread-hidden",
            segments: [
              { threadId: "thread-1", throughSequence: 3 },
              { threadId: "thread-hidden", throughSequence: null },
            ],
          },
          threadId: "thread-1",
        }),
      { wrapper },
    );

    await waitFor(() => {
      expect(result.current.timelineRows.map((row) => row.id)).toEqual([
        root.id,
        branchLatest.id,
      ]);
    });
    await act(async () => {
      await result.current.loadOlderTimelineRows();
    });
    await waitFor(() => {
      expect(result.current.timelineRows.map((row) => row.id)).toEqual([
        root.id,
        branchOlder.id,
        branchLatest.id,
      ]);
    });
    rerender();
    expect(result.current.timelineRows.map((row) => row.id)).toEqual([
      root.id,
      branchOlder.id,
      branchLatest.id,
    ]);

    act(() => {
      queryClient.setQueryData(
        threadTimelineSnapshotQueryKey("thread-1", 3),
        makeTimelineResponse({
          maxSeq: 8,
          rows: [root, rootFuture],
        }),
      );
      void queryClient.invalidateQueries({
        queryKey: threadTimelineSnapshotQueryKey("thread-hidden", null),
      });
    });

    await waitFor(() => {
      expect(result.current.timelineRows.map((row) => row.id)).toEqual([
        root.id,
        branchOlder.id,
        branchLatest.id,
        branchNew.id,
      ]);
    });
    expect(result.current.timelineRows.map((row) => row.id)).not.toContain(
      rootFuture.id,
    );
  });

  it("loads older rows from the active segment before an ancestor prefix", async () => {
    const root = makeUserRow("root-latest", 3);
    const rootOlder = makeUserRow("root-older", 1);
    const branch = {
      ...makeUserRow("branch-latest", 5),
      threadId: "thread-hidden",
    };
    const branchOlder = {
      ...makeUserRow("branch-older", 4),
      threadId: "thread-hidden",
    };
    vi.mocked(sdk.threads.timeline).mockImplementation((args) => {
      if (args.threadId === "thread-hidden" && args.beforeAnchorId) {
        return Promise.resolve(
          makeTimelineResponse({
            rows: [branchOlder],
            timelinePage: { kind: "older", olderCursor: null },
          }),
        );
      }
      if (args.threadId === "thread-1" && args.beforeAnchorId) {
        return Promise.resolve(
          makeTimelineResponse({
            rows: [rootOlder],
            timelinePage: { kind: "older", olderCursor: null },
          }),
        );
      }
      if (args.threadId === "thread-hidden") {
        return Promise.resolve(
          makeTimelineResponse({
            rows: [branch],
            timelinePage: {
              hasOlderRows: true,
              olderCursor: { anchorId: branch.id, anchorSeq: 5 },
            },
          }),
        );
      }
      return Promise.resolve(
        makeTimelineResponse({
          rows: [root],
          timelinePage: {
            hasOlderRows: true,
            olderCursor: { anchorId: root.id, anchorSeq: 3 },
          },
        }),
      );
    });

    const { wrapper } = createQueryClientTestHarness();
    const { result } = renderHook(
      () =>
        useThreadTimelineController({
          conversationSelection: {
            rootThreadId: "thread-1",
            selectedNodeId: "node_hidden",
            activeThreadId: "thread-hidden",
            segments: [
              { threadId: "thread-1", throughSequence: 3 },
              { threadId: "thread-hidden", throughSequence: null },
            ],
          },
          threadId: "thread-1",
        }),
      { wrapper },
    );

    await waitFor(() => {
      expect(result.current.hasOlderTimelineRows).toBe(true);
    });
    await act(async () => {
      await result.current.loadOlderTimelineRows();
    });
    expect(vi.mocked(sdk.threads.timeline).mock.calls[2]?.[0]).toEqual(
      expect.objectContaining({
        beforeAnchorId: branch.id,
        threadId: "thread-hidden",
      }),
    );
    await act(async () => {
      await result.current.loadOlderTimelineRows();
    });
    expect(vi.mocked(sdk.threads.timeline).mock.calls[3]?.[0]).toEqual(
      expect.objectContaining({
        beforeAnchorId: root.id,
        threadId: "thread-1",
        throughSequence: "3",
      }),
    );
    expect(result.current.timelineRows.map((row) => row.id)).toEqual([
      rootOlder.id,
      root.id,
      branchOlder.id,
      branch.id,
    ]);
  });

  it("replaces loaded rows when realtime data starts a new context epoch", async () => {
    const oldRow = makeUserRow("thread-1:user-seed:1", 1);
    const boundaryRow: TimelineRow = {
      id: "context-clear-10",
      kind: "system",
      threadId: "thread-1",
      turnId: null,
      sourceSeqStart: 10,
      sourceSeqEnd: 10,
      startedAt: 10,
      createdAt: 10,
      systemKind: "operation",
      operationKind: "generic",
      title: "Context cleared",
      detail: null,
      status: "completed",
      completedAt: 10,
    };
    vi.mocked(sdk.threads.timeline).mockResolvedValue(
      makeTimelineResponse({ rows: [oldRow], maxSeq: 1 }),
    );

    const { queryClient, wrapper } = createQueryClientTestHarness();
    const { result } = renderHook(
      () => useThreadTimelineController({ threadId: "thread-1" }),
      { wrapper },
    );
    await waitFor(() => {
      expect(result.current.timelineRows.map((row) => row.id)).toEqual([
        oldRow.id,
      ]);
    });

    act(() => {
      queryClient.setQueryData(
        threadTimelineQueryKey("thread-1"),
        makeTimelineResponse({
          contextBoundarySeq: 10,
          maxSeq: 10,
          rows: [boundaryRow],
        }),
      );
    });

    await waitFor(() => {
      expect(result.current.contextBoundarySeq).toBe(10);
      expect(result.current.timelineRows.map((row) => row.id)).toEqual([
        boundaryRow.id,
      ]);
    });
  });

  it("discards an in-flight older page when a context reset changes the surface", async () => {
    const oldRow = makeUserRow("thread-1:user-seed:1", 1);
    const olderRow = makeUserRow("thread-1:user-seed:0", 0);
    const boundaryRow: TimelineRow = {
      id: "context-clear-10",
      kind: "system",
      threadId: "thread-1",
      turnId: null,
      sourceSeqStart: 10,
      sourceSeqEnd: 10,
      startedAt: 10,
      createdAt: 10,
      systemKind: "operation",
      operationKind: "generic",
      title: "Context cleared",
      detail: null,
      status: "completed",
      completedAt: 10,
    };
    let resolveOlder: (value: ThreadTimelineResponse) => void = () => {};
    vi.mocked(sdk.threads.timeline)
      .mockResolvedValueOnce(
        makeTimelineResponse({
          rows: [oldRow],
          maxSeq: 1,
          timelinePage: {
            hasOlderRows: true,
            olderCursor: { anchorId: oldRow.id, anchorSeq: 1 },
          },
        }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<ThreadTimelineResponse>((resolve) => {
            resolveOlder = resolve;
          }),
      );

    const { queryClient, wrapper } = createQueryClientTestHarness();
    const { result } = renderHook(
      () => useThreadTimelineController({ threadId: "thread-1" }),
      { wrapper },
    );
    await waitFor(() => {
      expect(result.current.hasOlderTimelineRows).toBe(true);
    });

    let olderRequest: Promise<void> = Promise.resolve();
    act(() => {
      olderRequest = result.current.loadOlderTimelineRows();
    });
    await waitFor(() => {
      expect(sdk.threads.timeline).toHaveBeenCalledTimes(2);
    });
    act(() => {
      queryClient.setQueryData(
        threadTimelineQueryKey("thread-1"),
        makeTimelineResponse({
          contextBoundarySeq: 10,
          maxSeq: 10,
          rows: [boundaryRow],
        }),
      );
    });
    await waitFor(() => {
      expect(result.current.timelineRows.map((row) => row.id)).toEqual([
        boundaryRow.id,
      ]);
    });

    resolveOlder(
      makeTimelineResponse({
        rows: [olderRow],
        maxSeq: 1,
        timelinePage: { kind: "older" },
      }),
    );
    await act(async () => {
      await olderRequest;
    });

    expect(result.current.contextBoundarySeq).toBe(10);
    expect(result.current.timelineRows.map((row) => row.id)).toEqual([
      boundaryRow.id,
    ]);
  });

  it("keeps an initial timeline refetch in loading state instead of showing the previous error", async () => {
    const response = makeTimelineResponse();
    let resolveRefetch: (value: ThreadTimelineResponse) => void = () => {};
    vi.mocked(sdk.threads.timeline)
      .mockRejectedValueOnce(
        new BbHttpError({
          body: null,
          code: null,
          status: 500,
          message: "Server error",
        }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<ThreadTimelineResponse>((resolve) => {
            resolveRefetch = resolve;
          }),
      );

    const { queryClient, wrapper } = createQueryClientTestHarness();
    const { result } = renderHook(
      () => useThreadTimelineController({ threadId: "thread-1" }),
      { wrapper },
    );

    await waitFor(() => {
      expect(result.current.timelineError).toBeInstanceOf(BbHttpError);
    });

    act(() => {
      void queryClient.refetchQueries({
        queryKey: threadTimelineQueryKey("thread-1"),
      });
    });

    await waitFor(() => {
      expect(result.current.timelineLoading).toBe(true);
    });
    expect(result.current.timelineError).toBeNull();

    resolveRefetch(response);

    await waitFor(() => {
      expect(result.current.timelineLoading).toBe(false);
      expect(result.current.timelineError).toBeNull();
      expect(sdk.threads.timeline).toHaveBeenCalledTimes(2);
    });
  });

  it("aborts an older-page request when the surface generation changes", async () => {
    const firstPage: ThreadTimelineResponse = {
      ...makeTimelineResponse(),
      timelinePage: {
        kind: "latest",
        segmentLimit: 20,
        returnedSegmentCount: 1,
        hasOlderRows: true,
        olderCursor: { anchorId: "older-anchor", anchorSeq: 5 },
      },
    };
    let resolveOlder: (value: ThreadTimelineResponse) => void = () => {};
    let olderRequestSignal: AbortSignal | undefined;
    vi.mocked(sdk.threads.timeline)
      .mockResolvedValueOnce(firstPage)
      .mockImplementationOnce(
        ({ signal }) =>
          new Promise<ThreadTimelineResponse>((resolve) => {
            olderRequestSignal = signal;
            resolveOlder = resolve;
          }),
      );

    const { wrapper } = createQueryClientTestHarness();
    const { result, rerender } = renderHook(
      ({ surfaceKey }: { surfaceKey: string }) =>
        useThreadTimelineController({ surfaceKey, threadId: "thread-1" }),
      { initialProps: { surfaceKey: "generation-1" }, wrapper },
    );

    await waitFor(() => {
      expect(result.current.hasOlderTimelineRows).toBe(true);
    });
    act(() => {
      void result.current.loadOlderTimelineRows();
    });
    await waitFor(() => {
      expect(result.current.isLoadingOlderTimelineRows).toBe(true);
      expect(olderRequestSignal).toBeDefined();
    });

    rerender({ surfaceKey: "generation-2" });

    await waitFor(() => {
      expect(olderRequestSignal?.aborted).toBe(true);
      expect(result.current.isLoadingOlderTimelineRows).toBe(false);
    });
    await act(async () => {
      resolveOlder({
        ...makeTimelineResponse(),
        rows: [makeUserRow("stale-older-row", 1)],
      });
    });

    expect(
      result.current.timelineRows.some((row) => row.id === "stale-older-row"),
    ).toBe(false);
  });

  it("recovers a real stale older cursor with an abortable full snapshot", async () => {
    const latest = makeUserRow("latest", 5);
    const recovered = makeUserRow("recovered", 6);
    vi.mocked(sdk.threads.timeline)
      .mockResolvedValueOnce(
        makeTimelineResponse({
          rows: [latest],
          timelinePage: {
            hasOlderRows: true,
            olderCursor: { anchorId: latest.id, anchorSeq: 5 },
          },
        }),
      )
      .mockRejectedValueOnce(
        new BbHttpError({
          body: null,
          code: "invalid_request",
          status: 400,
          message: "Timeline pagination cursor is no longer available",
        }),
      )
      .mockResolvedValueOnce(makeTimelineResponse({ rows: [recovered] }));

    const { wrapper } = createQueryClientTestHarness();
    const { result } = renderHook(
      () => useThreadTimelineController({ threadId: "thread-1" }),
      { wrapper },
    );

    await waitFor(() => {
      expect(result.current.hasOlderTimelineRows).toBe(true);
    });
    await act(async () => {
      await result.current.loadOlderTimelineRows();
    });

    expect(vi.mocked(sdk.threads.timeline).mock.calls[2]?.[0]).toEqual({
      threadId: "thread-1",
      signal: expect.any(AbortSignal),
    });
    expect(result.current.timelineRows.map((row) => row.id)).toEqual([
      recovered.id,
    ]);
  });
});
