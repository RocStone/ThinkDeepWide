// @vitest-environment jsdom

import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ThreadListEntry } from "@bb/domain";
import { sdk } from "@/lib/sdk";
import { createQueryClientTestHarness } from "@/test/queryClientTestHarness";
import { threadListQueryKey } from "./query-keys";
import {
  SIDEBAR_ACTIVE_THREAD_PAGE_SIZE,
  SIDEBAR_ACTIVE_THREADS_QUERY_KEY,
  useSidebarActiveThreads,
} from "./sidebar-thread-pages";

vi.mock("@/lib/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/sdk")>();
  return {
    ...actual,
    sdk: {
      ...actual.sdk,
      threads: {
        ...actual.sdk.threads,
        list: vi.fn(),
      },
    },
  };
});

vi.mock("@/hooks/useRealtimeSubscription", () => ({
  useThreadListRealtimeSubscription: vi.fn(),
}));

function makeThread(id: string): ThreadListEntry {
  return {
    id,
    projectId: "project-1",
    environmentId: null,
    providerId: "codex",
    title: id,
    titleFallback: id,
    sectionId: null,
    status: "idle",
    parentThreadId: null,
    sourceThreadId: null,
    originKind: null,
    originPluginId: null,
    originPluginOperationId: null,
    visibility: "visible",
    archivedAt: null,
    pinnedAt: null,
    pinSortKey: null,
    deletedAt: null,
    lastReadAt: null,
    latestAttentionAt: 1,
    createdAt: 1,
    updatedAt: 1,
    activity: {
      activeWorkflowCount: 0,
      activeBackgroundAgentCount: 0,
      activeBackgroundCommandCount: 0,
      activePlanModeCount: 0,
      activeGoalCount: 0,
    },
    queuedWork: "none",
    hasPendingInteraction: false,
    environmentHostId: null,
    environmentName: null,
    environmentBranchName: null,
    environmentWorkspaceDisplayKind: "other",
    runtime: {
      displayStatus: "idle",
      hostReconnectGraceExpiresAt: null,
    },
  };
}

function makePage(prefix: string, count: number): ThreadListEntry[] {
  return Array.from({ length: count }, (_, index) =>
    makeThread(`${prefix}-${index}`),
  );
}

beforeEach(() => {
  vi.mocked(sdk.threads.list).mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("useSidebarActiveThreads", () => {
  it("requests only the bounded first page at startup", async () => {
    vi.mocked(sdk.threads.list).mockResolvedValue(makePage("first", 2));
    const { wrapper } = createQueryClientTestHarness();

    renderHook(() => useSidebarActiveThreads({}), { wrapper });

    await waitFor(() => {
      expect(sdk.threads.list).toHaveBeenCalledWith({
        archived: false,
        limit: SIDEBAR_ACTIVE_THREAD_PAGE_SIZE,
        offset: 0,
        signal: expect.any(AbortSignal),
      });
    });
    expect(sdk.threads.list).toHaveBeenCalledTimes(1);
  });

  it("uses a safe sidebar bootstrap page without a duplicate startup request", () => {
    const initialThreads = makePage("bootstrap", 2);
    const { wrapper } = createQueryClientTestHarness();

    const result = renderHook(
      () => useSidebarActiveThreads({ initialThreads }),
      { wrapper },
    );

    expect(result.result.current.threads).toEqual(initialThreads);
    expect(sdk.threads.list).not.toHaveBeenCalled();
  });

  it("loads the next fixed offset only after the explicit request", async () => {
    vi.mocked(sdk.threads.list)
      .mockResolvedValueOnce(makePage("first", SIDEBAR_ACTIVE_THREAD_PAGE_SIZE))
      .mockResolvedValueOnce(makePage("second", 1));
    const { wrapper } = createQueryClientTestHarness();
    const result = renderHook(() => useSidebarActiveThreads({}), { wrapper });

    await waitFor(() => {
      expect(result.result.current.hasNextPage).toBe(true);
    });
    expect(sdk.threads.list).toHaveBeenCalledTimes(1);

    result.result.current.fetchNextPage();

    await waitFor(() => {
      expect(sdk.threads.list).toHaveBeenLastCalledWith({
        archived: false,
        limit: SIDEBAR_ACTIVE_THREAD_PAGE_SIZE,
        offset: SIDEBAR_ACTIVE_THREAD_PAGE_SIZE,
        signal: expect.any(AbortSignal),
      });
    });
  });

  it("uses a realtime-invalidated page key without corrupting ordinary list caches", () => {
    const { queryClient, wrapper } = createQueryClientTestHarness();
    queryClient.setQueryData(SIDEBAR_ACTIVE_THREADS_QUERY_KEY, {
      pageParams: [0, SIDEBAR_ACTIVE_THREAD_PAGE_SIZE],
      pages: [
        [makeThread("thread-a"), makeThread("thread-b")],
        [makeThread("thread-b"), makeThread("thread-c")],
      ],
    });

    const result = renderHook(() => useSidebarActiveThreads({}), { wrapper });

    expect(result.result.current.threads.map((thread) => thread.id)).toEqual([
      "thread-a",
      "thread-b",
      "thread-c",
    ]);
    expect(
      queryClient.getQueryData(SIDEBAR_ACTIVE_THREADS_QUERY_KEY),
    ).toBeDefined();
    expect(
      queryClient.getQueryData(threadListQueryKey({ archived: false })),
    ).toBeUndefined();
    expect(sdk.threads.list).not.toHaveBeenCalled();
  });

  it("keeps loaded rows and retries a failed page on demand", async () => {
    const firstPage = makePage("first", SIDEBAR_ACTIVE_THREAD_PAGE_SIZE);
    const secondPage = makePage("second", 1);
    vi.mocked(sdk.threads.list)
      .mockResolvedValueOnce(firstPage)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(secondPage);
    const { wrapper } = createQueryClientTestHarness();
    const result = renderHook(() => useSidebarActiveThreads({}), { wrapper });

    await waitFor(() => {
      expect(result.result.current.hasNextPage).toBe(true);
    });
    result.result.current.fetchNextPage();
    await waitFor(() => {
      expect(result.result.current.isError).toBe(true);
    });
    expect(result.result.current.threads).toHaveLength(
      SIDEBAR_ACTIVE_THREAD_PAGE_SIZE,
    );

    result.result.current.retry();
    await waitFor(() => {
      expect(result.result.current.threads).toHaveLength(
        SIDEBAR_ACTIVE_THREAD_PAGE_SIZE + secondPage.length,
      );
    });
  });
});
