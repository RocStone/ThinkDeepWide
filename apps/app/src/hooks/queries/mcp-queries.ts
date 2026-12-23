import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  ProviderMcpListResult,
  ProviderMcpOperationResult,
  ProviderMcpReloadResult,
  ProviderMcpOperation,
  ProviderMcpServer,
} from "@bb/server-contract";
import { sdk } from "@/lib/sdk";
import { invalidateSystemMcp } from "../cache-owners/system-cache-effects";
import { systemMcpQueryKey } from "./query-keys";

const MCP_PAGE_SIZE = 50;
const MCP_OPERATION_POLL_INTERVAL_MS = 2_500;

export interface McpQueryScope {
  hostId: string | null;
  providerId: string | null;
  threadId?: string | null;
}

export interface UseMcpListOptions extends McpQueryScope {
  enabled?: boolean;
  visible?: boolean;
}

function scopeTarget(scope: McpQueryScope) {
  if (scope.hostId === null || scope.providerId === null) {
    throw new Error("MCP queries require a hostId and providerId");
  }
  return {
    hostId: scope.hostId,
    providerId: scope.providerId,
    ...(scope.threadId ? { threadId: scope.threadId } : {}),
  };
}

export function useMcpList({
  enabled = true,
  hostId,
  providerId,
  threadId = null,
  visible = true,
}: UseMcpListOptions) {
  const hasScope = hostId !== null && providerId !== null;
  return useInfiniteQuery<ProviderMcpListResult>({
    queryKey: systemMcpQueryKey({ hostId, providerId, threadId }),
    queryFn: ({ pageParam, signal }) =>
      sdk.mcp.list({
        ...scopeTarget({ hostId, providerId, threadId }),
        ...(typeof pageParam === "string" ? { cursor: pageParam } : {}),
        limit: MCP_PAGE_SIZE,
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) =>
      lastPage.supported ? (lastPage.nextCursor ?? undefined) : undefined,
    enabled: enabled && hasScope,
    staleTime: 5_000,
    refetchOnWindowFocus: true,
    refetchIntervalInBackground: false,
    refetchInterval: (query) => {
      if (!visible || !hasScope) return false;
      const hasPendingOperation = query.state.data?.pages.some(
        (page) =>
          page.supported &&
          page.operations.some((operation) => operation.state === "pending"),
      );
      return hasPendingOperation ? MCP_OPERATION_POLL_INTERVAL_MS : false;
    },
  });
}

export function flattenMcpListPages(
  pages: readonly ProviderMcpListResult[] | undefined,
): {
  supported: boolean;
  servers: ProviderMcpServer[];
  operations: ProviderMcpOperation[];
  nextCursor: string | null;
} {
  if (pages === undefined || pages.length === 0) {
    return { supported: true, servers: [], operations: [], nextCursor: null };
  }
  const first = pages[0];
  if (!first.supported) {
    return { supported: false, servers: [], operations: [], nextCursor: null };
  }

  const serversByName = new Map<string, ProviderMcpServer>();
  const operationsById = new Map<string, ProviderMcpOperation>();
  for (const page of pages) {
    if (!page.supported) continue;
    for (const server of page.servers) serversByName.set(server.name, server);
    for (const operation of page.operations) {
      operationsById.set(operation.id, operation);
    }
  }
  const last = pages.at(-1);
  return {
    supported: true,
    servers: [...serversByName.values()],
    operations: [...operationsById.values()],
    nextCursor: last?.supported ? last.nextCursor : null,
  };
}

export interface McpLoginVariables extends McpQueryScope {
  name: string;
}

export function useMcpLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ name, ...scope }: McpLoginVariables) =>
      sdk.mcp.login({ ...scopeTarget(scope), name }),
    onSettled: (_result, _error, variables) => {
      if (variables === undefined) return;
      void invalidateSystemMcp({ queryClient, scope: variables });
    },
  });
}

export interface McpCancelVariables extends McpQueryScope {
  operationId: string;
}

export function useMcpCancel() {
  const queryClient = useQueryClient();
  return useMutation<ProviderMcpOperationResult, Error, McpCancelVariables>({
    mutationFn: ({ operationId, ...scope }: McpCancelVariables) =>
      sdk.mcp.cancel({ ...scopeTarget(scope), operationId }),
    onSettled: (_result, _error, variables) => {
      if (variables === undefined) return;
      void invalidateSystemMcp({ queryClient, scope: variables });
    },
  });
}

export function useMcpReload() {
  const queryClient = useQueryClient();
  return useMutation<ProviderMcpReloadResult, Error, McpQueryScope>({
    mutationFn: (scope) => sdk.mcp.reload(scopeTarget(scope)),
    onSettled: (_result, _error, variables) => {
      if (variables === undefined) return;
      void invalidateSystemMcp({ queryClient, scope: variables });
    },
  });
}
