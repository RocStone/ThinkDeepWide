import type { AgentRuntime } from "@bb/agent-runtime";
import {
  ExpectedCommandDispatchError,
  resolveRuntimeBridgeLaunch,
  type CommandDispatchOptions,
  type CommandOf,
} from "../command-dispatch-support.js";

type McpTarget = Pick<
  CommandOf<"provider.mcp.list">,
  "providerId" | "bridgeLaunch" | "threadId" | "environmentId"
>;

async function withMcpRuntime<TResult>(
  target: McpTarget,
  options: CommandDispatchOptions,
  work: (runtime: AgentRuntime) => Promise<TResult>,
): Promise<TResult> {
  if (
    (target.threadId === undefined) !==
    (target.environmentId === undefined)
  ) {
    throw new ExpectedCommandDispatchError(
      "invalid_request",
      "MCP thread and environment must be selected together",
    );
  }
  await options.refreshShellEnv();
  if (target.environmentId !== undefined) {
    const entry = await options.runtimeManager.getOrAwait(target.environmentId);
    if (entry === undefined || !entry.runtime.hasThread(target.threadId!)) {
      throw new ExpectedCommandDispatchError(
        "thread_not_loaded",
        "The selected thread has no loaded provider runtime",
      );
    }
    return work(entry.runtime);
  }
  return options.runtimeManager.withProviderMaintenanceRuntime(
    { dataDir: options.dataDir },
    work,
  );
}

async function runtimeTarget(
  target: McpTarget,
  options: CommandDispatchOptions,
) {
  return {
    providerId: target.providerId,
    bridgeLaunch: await resolveRuntimeBridgeLaunch(
      target.bridgeLaunch,
      options,
    ),
    ...(target.threadId !== undefined ? { threadId: target.threadId } : {}),
  };
}

export async function listProviderMcp(
  command: CommandOf<"provider.mcp.list">,
  options: CommandDispatchOptions,
) {
  const target = await runtimeTarget(command, options);
  return withMcpRuntime(command, options, (runtime) =>
    runtime.providerMcpList({
      ...target,
      ...(command.cursor !== undefined ? { cursor: command.cursor } : {}),
      ...(command.limit !== undefined ? { limit: command.limit } : {}),
    }),
  );
}

export async function loginProviderMcp(
  command: CommandOf<"provider.mcp.oauth.login">,
  options: CommandDispatchOptions,
) {
  const target = await runtimeTarget(command, options);
  return withMcpRuntime(command, options, async (runtime) => {
    const result = await runtime.providerMcpLogin({
      ...target,
      name: command.name,
    });
    if (result.supported && result.operation.state === "pending") {
      const wait = (owner: AgentRuntime) =>
        owner.providerMcpWait({ ...target, operationId: result.operation.id });
      const completion =
        command.threadId === undefined
          ? options.runtimeManager.withProviderMaintenanceRuntime(
              { dataDir: options.dataDir },
              wait,
            )
          : wait(runtime);
      void completion.catch(() =>
        options.logger.warn(
          {
            providerId: command.providerId,
            operationId: result.operation.id,
          },
          "MCP authorization runtime disconnected before completion",
        ),
      );
    }
    return result;
  });
}

export async function cancelProviderMcp(
  command: CommandOf<"provider.mcp.oauth.cancel">,
  options: CommandDispatchOptions,
) {
  const target = await runtimeTarget(command, options);
  return withMcpRuntime(command, options, (runtime) =>
    runtime.providerMcpCancel({ ...target, operationId: command.operationId }),
  );
}

export async function reloadProviderMcp(
  command: CommandOf<"provider.mcp.reload">,
  options: CommandDispatchOptions,
) {
  const target = await runtimeTarget(command, options);
  const result = await withMcpRuntime(command, options, (runtime) =>
    runtime.providerMcpReload(target),
  );
  if (!result.supported || command.threadId !== undefined) return result;
  let reloadedThreadCount = result.reloadedThreadCount;
  const failures: unknown[] = [];
  for (const {
    environmentId,
  } of options.runtimeManager.listLoadedEnvironments()) {
    const entry = await options.runtimeManager.getOrAwait(environmentId);
    if (!entry?.runtime.listRunningProviders().includes(command.providerId))
      continue;
    try {
      const refreshed = await entry.runtime.providerMcpReload(target);
      if (refreshed.supported)
        reloadedThreadCount += refreshed.reloadedThreadCount;
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0)
    throw new AggregateError(
      failures,
      "MCP reload failed in one or more loaded environments",
    );
  return { supported: true as const, reloadedThreadCount };
}
