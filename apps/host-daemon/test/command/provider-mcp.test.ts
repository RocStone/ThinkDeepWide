import type { ProviderMcpOperationResult } from "@bb/provider-bridge-protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dispatchOnlineRpcCommand } from "../../src/command-dispatch.js";
import {
  cleanupTempDirs,
  createHarness,
  DISPATCH_TEST_BRIDGE_LAUNCH,
} from "./dispatch-helpers.js";

afterEach(cleanupTempDirs);

const target = {
  providerId: "fake",
  bridgeLaunch: DISPATCH_TEST_BRIDGE_LAUNCH,
};
const operation = {
  id: "oauth-1",
  serverName: "calendar",
  threadId: null,
  state: "pending" as const,
  error: null,
  startedAt: 1,
  completedAt: null,
};

describe("provider MCP dispatch", () => {
  it("keeps a maintenance lease until OAuth completes and cancels the exact operation", async () => {
    const harness = createHarness();
    let leases = 0;
    vi.spyOn(
      harness.manager,
      "withProviderMaintenanceRuntime",
    ).mockImplementation(async (_args, work) => {
      leases += 1;
      try {
        return await work(harness.runtime);
      } finally {
        leases -= 1;
      }
    });
    let resolveCompletion!: (result: ProviderMcpOperationResult) => void;
    const completionPromise = new Promise<ProviderMcpOperationResult>(
      (resolve) => {
        resolveCompletion = resolve;
      },
    );
    harness.runtime.providerMcpLogin = vi.fn(async () => ({
      supported: true,
      authorizationUrl: "https://example.com/oauth",
      operation,
    }));
    harness.runtime.providerMcpWait = vi.fn(() => completionPromise);
    harness.runtime.providerMcpCancel = vi.fn(
      async (): Promise<ProviderMcpOperationResult> => ({
        supported: true,
        operation: { ...operation, state: "cancelled", completedAt: 2 },
      }),
    );
    const result = await dispatchOnlineRpcCommand(
      { type: "provider.mcp.oauth.login", ...target, name: "calendar" },
      harness.dispatchOptions(),
    );
    expect(result).toMatchObject({ supported: true, operation });
    expect(leases).toBe(1);
    expect(harness.runtime.providerMcpWait).toHaveBeenCalledWith(
      expect.objectContaining({ providerId: "fake", operationId: "oauth-1" }),
    );
    await dispatchOnlineRpcCommand(
      { type: "provider.mcp.oauth.cancel", ...target, operationId: "oauth-1" },
      harness.dispatchOptions(),
    );
    expect(harness.runtime.providerMcpCancel).toHaveBeenCalledWith(
      expect.objectContaining({ operationId: "oauth-1" }),
    );
    resolveCompletion({
      supported: true,
      operation: { ...operation, state: "cancelled", completedAt: 2 },
    });
    await vi.waitFor(() => expect(leases).toBe(0));
  });

  it("passes pagination through without creating a thread", async () => {
    const harness = createHarness();
    harness.runtime.providerMcpList = vi.fn(async () => ({
      supported: true,
      servers: [],
      nextCursor: "next",
      operations: [],
    }));
    const result = await dispatchOnlineRpcCommand(
      { type: "provider.mcp.list", ...target, cursor: "page-2", limit: 4 },
      harness.dispatchOptions(),
    );
    expect(result).toEqual({
      supported: true,
      servers: [],
      nextCursor: "next",
      operations: [],
    });
    expect(harness.runtime.providerMcpList).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: "page-2", limit: 4 }),
    );
    expect(harness.provisions).toEqual([]);
    expect(harness.runtimeState.startedThreadId).toBeUndefined();
    await harness.manager.shutdownAll();
  });

  it("rejects an unloaded thread instead of resuming it", async () => {
    const harness = createHarness();
    await expect(
      dispatchOnlineRpcCommand(
        {
          type: "provider.mcp.list",
          ...target,
          threadId: "gone",
          environmentId: "env-1",
        },
        harness.dispatchOptions(),
      ),
    ).rejects.toThrow("no loaded provider runtime");
    expect(harness.provisions).toEqual([]);
  });

  it("reloads every loaded provider environment and reports the thread total", async () => {
    const harness = createHarness();
    const other = createHarness();
    vi.spyOn(harness.manager, "listLoadedEnvironments").mockReturnValue([
      { environmentId: "env-1" },
      { environmentId: "env-2" },
    ] as ReturnType<typeof harness.manager.listLoadedEnvironments>);
    vi.spyOn(harness.manager, "getOrAwait").mockImplementation(
      async () =>
        ({ runtime: other.runtime }) as Awaited<
          ReturnType<typeof harness.manager.getOrAwait>
        >,
    );
    harness.runtime.providerMcpReload = vi.fn(async () => ({
      supported: true,
      reloadedThreadCount: 0,
    }));
    other.runtime.listRunningProviders = () => ["fake"];
    other.runtime.providerMcpReload = vi.fn(async () => ({
      supported: true,
      reloadedThreadCount: 2,
    }));
    await expect(
      dispatchOnlineRpcCommand(
        { type: "provider.mcp.reload", ...target },
        harness.dispatchOptions(),
      ),
    ).resolves.toEqual({ supported: true, reloadedThreadCount: 4 });
    expect(other.runtime.providerMcpReload).toHaveBeenCalledTimes(2);
    await harness.manager.shutdownAll();
  });
});
