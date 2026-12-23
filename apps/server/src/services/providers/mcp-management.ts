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
import type { AppDeps } from "../../types.js";
import { COMMAND_TIMEOUT_MS } from "../../constants.js";
import { ApiError } from "../../errors.js";
import {
  callHostOnlineRpc,
  callHostRetryableOnlineRpc,
} from "../hosts/online-rpc.js";
import { assertUsableHostId } from "../hosts/primary-host.js";
import {
  requirePublicThreadEnvironment,
} from "../lib/entity-lookup.js";
import { requireBridgeLaunchForProviderId } from "../system/provider-bridge-launch.js";

interface ResolvedMcpTarget {
  bridgeLaunch: ReturnType<typeof requireBridgeLaunchForProviderId>;
  environmentId?: string;
  hostId: string;
  providerId: string;
  threadId?: string;
}

function resolveMcpTarget(
  deps: AppDeps,
  target: SystemMcpTarget,
): ResolvedMcpTarget {
  assertUsableHostId(deps, { hostId: target.hostId });

  const resolved: Omit<ResolvedMcpTarget, "bridgeLaunch"> = {
    hostId: target.hostId,
    providerId: target.providerId,
  };

  if (target.threadId !== undefined) {
    const { environment, thread } = requirePublicThreadEnvironment(
      deps.db,
      target.threadId,
    );
    if (thread.providerId !== target.providerId) {
      throw new ApiError(
        409,
        "invalid_request",
        `Thread belongs to provider "${thread.providerId}", not "${target.providerId}"`,
      );
    }
    if (environment.hostId !== target.hostId) {
      throw new ApiError(
        409,
        "invalid_request",
        `Thread belongs to host "${environment.hostId}", not "${target.hostId}"`,
      );
    }

    resolved.environmentId = environment.id;
    resolved.threadId = thread.id;
  }

  return {
    ...resolved,
    bridgeLaunch: requireBridgeLaunchForProviderId(deps, target.providerId),
  };
}

export async function listMcpServers(
  deps: AppDeps,
  query: SystemMcpListQuery,
): Promise<ProviderMcpListResult> {
  const target = resolveMcpTarget(deps, query);
  return callHostRetryableOnlineRpc(deps, {
    hostId: target.hostId,
    timeoutMs: COMMAND_TIMEOUT_MS,
    command: {
      type: "provider.mcp.list",
      providerId: target.providerId,
      bridgeLaunch: target.bridgeLaunch,
      ...(target.threadId === undefined ? {} : { threadId: target.threadId }),
      ...(target.environmentId === undefined
        ? {}
        : { environmentId: target.environmentId }),
      ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      ...(query.limit === undefined ? {} : { limit: query.limit }),
    },
  });
}

export async function loginMcpServer(
  deps: AppDeps,
  request: SystemMcpLoginRequest,
): Promise<ProviderMcpLoginResult> {
  const target = resolveMcpTarget(deps, request);
  return callHostOnlineRpc(deps, {
    hostId: target.hostId,
    timeoutMs: COMMAND_TIMEOUT_MS,
    command: {
      type: "provider.mcp.oauth.login",
      providerId: target.providerId,
      bridgeLaunch: target.bridgeLaunch,
      name: request.name,
      ...(target.threadId === undefined ? {} : { threadId: target.threadId }),
      ...(target.environmentId === undefined
        ? {}
        : { environmentId: target.environmentId }),
    },
  });
}

export async function cancelMcpOperation(
  deps: AppDeps,
  request: SystemMcpCancelRequest,
): Promise<ProviderMcpOperationResult> {
  const target = resolveMcpTarget(deps, request);
  return callHostOnlineRpc(deps, {
    hostId: target.hostId,
    timeoutMs: COMMAND_TIMEOUT_MS,
    command: {
      type: "provider.mcp.oauth.cancel",
      providerId: target.providerId,
      bridgeLaunch: target.bridgeLaunch,
      operationId: request.operationId,
      ...(target.threadId === undefined ? {} : { threadId: target.threadId }),
      ...(target.environmentId === undefined
        ? {}
        : { environmentId: target.environmentId }),
    },
  });
}

export async function reloadMcpServers(
  deps: AppDeps,
  request: SystemMcpTarget,
): Promise<ProviderMcpReloadResult> {
  const target = resolveMcpTarget(deps, request);
  return callHostOnlineRpc(deps, {
    hostId: target.hostId,
    timeoutMs: COMMAND_TIMEOUT_MS,
    command: {
      type: "provider.mcp.reload",
      providerId: target.providerId,
      bridgeLaunch: target.bridgeLaunch,
      ...(target.threadId === undefined ? {} : { threadId: target.threadId }),
      ...(target.environmentId === undefined
        ? {}
        : { environmentId: target.environmentId }),
    },
  });
}
