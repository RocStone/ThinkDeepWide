import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ThreadComputerUseControlResponse } from "@bb/server-contract";
import { request } from "@/lib/api";
import { apiClient } from "@/lib/api-server";
import { invalidateThreadComputerUseQueries } from "../cache-owners/mutation-cache-effects";

function useThreadComputerUseControl(
  operation: "pause" | "cancel",
  errorMessage: string,
) {
  const queryClient = useQueryClient();

  return useMutation({
    meta: { errorMessage, showErrorToast: false },
    mutationFn: (threadId: string) =>
      request<ThreadComputerUseControlResponse>(
        operation === "pause"
          ? apiClient.threads[":id"]["computer-use"].pause.$post({
              param: { id: threadId },
            })
          : apiClient.threads[":id"]["computer-use"].cancel.$post({
              param: { id: threadId },
            }),
      ),
    onSuccess: (_response, threadId) => {
      invalidateThreadComputerUseQueries({ queryClient, threadId });
    },
  });
}

export function usePauseThreadComputerUse() {
  return useThreadComputerUseControl("pause", "Could not pause Computer Use.");
}

export function useCancelThreadComputerUse() {
  return useThreadComputerUseControl(
    "cancel",
    "Could not cancel Computer Use.",
  );
}
