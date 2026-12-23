import { useQuery } from "@tanstack/react-query";
import type { ThreadComputerUseStatusResponse } from "@bb/server-contract";
import { request, requestOptions } from "@/lib/api";
import { apiClient } from "@/lib/api-server";
import { useThreadDetailRealtimeSubscription } from "@/hooks/useRealtimeSubscription";
import { REALTIME_OWNED_MOUNT_BASELINE_QUERY_POLICY } from "./query-policies";
import { threadComputerUseQueryKey } from "./query-keys";

interface QueryOptions {
  enabled?: boolean;
}

/**
 * The Server owns capability/run/action truth. This query deliberately has no
 * optimistic cache writes: the UI only projects a completed Server response.
 */
export function useThreadComputerUse(threadId: string, options?: QueryOptions) {
  const enabled = (options?.enabled ?? true) && threadId.length > 0;
  useThreadDetailRealtimeSubscription(threadId, { enabled });

  return useQuery<ThreadComputerUseStatusResponse>({
    queryKey: threadComputerUseQueryKey(threadId),
    queryFn: ({ signal }) =>
      request<ThreadComputerUseStatusResponse>(
        apiClient.threads[":id"]["computer-use"].$get(
          { param: { id: threadId } },
          requestOptions(signal),
        ),
      ),
    enabled,
    ...REALTIME_OWNED_MOUNT_BASELINE_QUERY_POLICY,
  });
}
