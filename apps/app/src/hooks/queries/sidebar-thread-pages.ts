import { useInfiniteQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import type { ThreadListEntry } from "@bb/domain";
import type { ThreadListResponse } from "@bb/server-contract";
import { sdk } from "@/lib/sdk";
import { useThreadListRealtimeSubscription } from "@/hooks/useRealtimeSubscription";
import {
  SIDEBAR_ACTIVE_THREADS_QUERY_KEY,
  THREADS_DISABLED_QUERY_KEY,
} from "./query-keys";
export { SIDEBAR_ACTIVE_THREADS_QUERY_KEY } from "./query-keys";
import {
  shouldRetryTransientReadQuery,
  TRANSIENT_READ_RETRY_DELAY_MS,
} from "./query-helpers";

export const SIDEBAR_ACTIVE_THREAD_PAGE_SIZE = 50;
const SIDEBAR_ACTIVE_THREADS_DISABLED_QUERY_KEY = [
  THREADS_DISABLED_QUERY_KEY,
  "sidebar-active-pages",
] as const;

interface UseSidebarActiveThreadsArgs {
  enabled?: boolean;
  /**
   * The bounded global active-thread page returned with sidebar navigation.
   * It is used only after confirming it has the same identity and constraints
   * as this query's first page.
   */
  initialThreads?: readonly ThreadListEntry[];
}

export interface UseSidebarActiveThreadsResult {
  error: Error | null;
  fetchNextPage: () => void;
  hasNextPage: boolean;
  isError: boolean;
  isFetching: boolean;
  isFetchingNextPage: boolean;
  isLoading: boolean;
  retry: () => void;
  threads: ThreadListEntry[];
}

function isSafeInitialSidebarThreadPage(
  threads: readonly ThreadListEntry[] | undefined,
): threads is ThreadListResponse {
  if (!threads || threads.length > SIDEBAR_ACTIVE_THREAD_PAGE_SIZE) {
    return false;
  }

  const ids = new Set<string>();
  for (const thread of threads) {
    if (
      ids.has(thread.id) ||
      thread.archivedAt !== null ||
      thread.deletedAt !== null ||
      thread.visibility === "hidden"
    ) {
      return false;
    }
    ids.add(thread.id);
  }
  return true;
}

/**
 * Global active-thread pagination for the Sidebar. The key shares the
 * ordinary thread-list prefix so realtime invalidation reaches it, but its
 * distinct second segment prevents array-shaped list cache updates from
 * corrupting React Query's infinite-page data.
 */
export function useSidebarActiveThreads({
  enabled = true,
  initialThreads,
}: UseSidebarActiveThreadsArgs): UseSidebarActiveThreadsResult {
  useThreadListRealtimeSubscription({ enabled });

  const initialData = useMemo(() => {
    if (!isSafeInitialSidebarThreadPage(initialThreads)) {
      return undefined;
    }
    return {
      pageParams: [0],
      pages: [initialThreads],
    };
  }, [initialThreads]);
  // Keep the active realtime key unmounted until the bootstrap page exists.
  // Otherwise React Query would construct an empty active query while disabled
  // and disregard `initialData` when navigation arrives on the next render.
  const queryKey = enabled
    ? SIDEBAR_ACTIVE_THREADS_QUERY_KEY
    : SIDEBAR_ACTIVE_THREADS_DISABLED_QUERY_KEY;
  const query = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam, signal }) =>
      sdk.threads.list({
        archived: false,
        limit: SIDEBAR_ACTIVE_THREAD_PAGE_SIZE,
        offset: pageParam,
        signal,
      }),
    initialData,
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) =>
      lastPage.length < SIDEBAR_ACTIVE_THREAD_PAGE_SIZE
        ? undefined
        : allPages.length * SIDEBAR_ACTIVE_THREAD_PAGE_SIZE,
    retry: shouldRetryTransientReadQuery,
    retryDelay: TRANSIENT_READ_RETRY_DELAY_MS,
    staleTime: 10_000,
    enabled,
  });
  const threads = useMemo(() => {
    const seenIds = new Set<string>();
    const flattened: ThreadListEntry[] = [];
    for (const page of query.data?.pages ?? []) {
      for (const thread of page) {
        if (seenIds.has(thread.id)) {
          continue;
        }
        seenIds.add(thread.id);
        flattened.push(thread);
      }
    }
    return flattened;
  }, [query.data]);
  const {
    fetchNextPage: fetchNextPageQuery,
    isFetchNextPageError,
    refetch,
  } = query;
  const fetchNextPage = useCallback(() => {
    void fetchNextPageQuery();
  }, [fetchNextPageQuery]);
  const retry = useCallback(() => {
    if (isFetchNextPageError) {
      void fetchNextPageQuery();
      return;
    }
    void refetch();
  }, [fetchNextPageQuery, isFetchNextPageError, refetch]);
  const error =
    query.error == null
      ? null
      : query.error instanceof Error
        ? query.error
        : new Error("Unable to load threads.");

  return {
    error,
    fetchNextPage,
    hasNextPage: query.hasNextPage === true,
    isError: query.isError,
    isFetching: query.isFetching,
    isFetchingNextPage: query.isFetchingNextPage,
    isLoading: query.isLoading,
    retry,
    threads,
  };
}
