import type {
  ProviderMcpListResult,
  ProviderMcpLoginResult,
  ProviderMcpOperationResult,
  ProviderMcpReloadResult,
  SystemMcpCancelRequest,
  SystemMcpListQuery,
  SystemMcpLoginRequest,
  SystemMcpTarget,
} from "@bb/server-contract";
import { signalRequestArgs, type CreateSdkAreaArgs } from "./common.js";

export interface McpListArgs extends SystemMcpListQuery {
  signal?: AbortSignal;
}

export interface McpLoginArgs extends SystemMcpLoginRequest {
  signal?: AbortSignal;
}

export interface McpCancelArgs extends SystemMcpCancelRequest {
  signal?: AbortSignal;
}

export interface McpReloadArgs extends SystemMcpTarget {
  signal?: AbortSignal;
}

export type McpListResult = ProviderMcpListResult;
export type McpLoginResult = ProviderMcpLoginResult;
export type McpCancelResult = ProviderMcpOperationResult;
export type McpReloadResult = ProviderMcpReloadResult;

export interface McpArea {
  list(args: McpListArgs): Promise<McpListResult>;
  login(args: McpLoginArgs): Promise<McpLoginResult>;
  cancel(args: McpCancelArgs): Promise<McpCancelResult>;
  reload(args: McpReloadArgs): Promise<McpReloadResult>;
}

export function createMcpArea(args: CreateSdkAreaArgs): McpArea {
  const { transport } = args;
  return {
    async list(input) {
      return transport.readJson(
        transport.api.v1.system["mcp-servers"].$get(
          {
            query: {
              hostId: input.hostId,
              providerId: input.providerId,
              threadId: input.threadId,
              cursor: input.cursor,
              limit: input.limit,
            },
          },
          ...signalRequestArgs(input.signal),
        ),
      );
    },
    async login(input) {
      return transport.readJson(
        transport.api.v1.system["mcp-servers"].oauth.$post(
          {
            json: {
              hostId: input.hostId,
              providerId: input.providerId,
              threadId: input.threadId,
              name: input.name,
            },
          },
          ...signalRequestArgs(input.signal),
        ),
      );
    },
    async cancel(input) {
      return transport.readJson(
        transport.api.v1.system["mcp-servers"].oauth.cancel.$post(
          {
            json: {
              hostId: input.hostId,
              providerId: input.providerId,
              threadId: input.threadId,
              operationId: input.operationId,
            },
          },
          ...signalRequestArgs(input.signal),
        ),
      );
    },
    async reload(input) {
      return transport.readJson(
        transport.api.v1.system["mcp-servers"].reload.$post(
          {
            json: {
              hostId: input.hostId,
              providerId: input.providerId,
              threadId: input.threadId,
            },
          },
          ...signalRequestArgs(input.signal),
        ),
      );
    },
  };
}
