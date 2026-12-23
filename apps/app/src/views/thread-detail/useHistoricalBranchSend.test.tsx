// @vitest-environment jsdom

import type { ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PromptInput } from "@bb/domain";
import type { PluginThreadConversationSelection } from "@get-bb/plugin-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useHistoricalBranchSend } from "./useHistoricalBranchSend";

const mocks = vi.hoisted(() => ({
  cacheThreadTimelineSnapshots: vi.fn(),
  callPluginRpc: vi.fn(),
  navigate: vi.fn(),
  preloadPluginThreadConversationSelection: vi.fn(),
  location: {
    key: "location-1",
    pathname: "/projects/project-1/threads/thread-root",
    state: null,
  },
}));

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return {
    ...actual,
    useLocation: () => mocks.location,
    useNavigate: () => mocks.navigate,
  };
});

vi.mock("@/lib/plugin-sdk-hooks", () => ({
  callPluginRpc: mocks.callPluginRpc,
  preloadPluginThreadConversationSelection:
    mocks.preloadPluginThreadConversationSelection,
}));

vi.mock("@/hooks/cache-owners/thread-detail-cache-owner", () => ({
  cacheThreadTimelineSnapshots: mocks.cacheThreadTimelineSnapshots,
}));

const selection: PluginThreadConversationSelection = {
  rootThreadId: "thread-root",
  selectedNodeId: "node-historical",
  activeThreadId: "thread-root",
  segments: [{ threadId: "thread-root", throughSequence: 42 }],
  experimental_branchOnSend: {
    pluginId: "chat-tree",
    method: "forkNode",
    parentNodeId: "node-historical",
    sourceSeqEnd: 42,
  },
};

const input: PromptInput[] = [
  { type: "text", text: "Continue this branch.", mentions: [] },
];

const preloaded = {
  rootThread: { projectId: "project-1" },
  snapshots: [
    {
      identity: { threadId: "thread-root", throughSequence: 42 },
      timeline: { events: [] },
    },
    {
      identity: { threadId: "thread-child", throughSequence: null },
      timeline: { events: [] },
    },
  ],
};

function renderSendHook(
  currentSelection: PluginThreadConversationSelection | null = selection,
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
  }
  return renderHook(
    ({ selected }: { selected: PluginThreadConversationSelection | null }) =>
      useHistoricalBranchSend(selected, "thread-root"),
    { initialProps: { selected: currentSelection }, wrapper: Wrapper },
  );
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.location.key = "location-1";
  mocks.location.pathname = "/projects/project-1/threads/thread-root";
  mocks.location.state = null;
});

describe("useHistoricalBranchSend", () => {
  it("preloads and caches the new branch before replacing the route selection", async () => {
    const events: string[] = [];
    mocks.callPluginRpc.mockImplementation(async () => {
      events.push("rpc");
      return { threadId: "thread-child" };
    });
    mocks.preloadPluginThreadConversationSelection.mockImplementation(
      async () => {
        events.push("preload");
        return preloaded;
      },
    );
    mocks.cacheThreadTimelineSnapshots.mockImplementation(() => {
      events.push("cache");
    });
    mocks.navigate.mockImplementation(() => {
      events.push("navigate");
    });

    const { result } = renderSendHook();
    await act(async () => {
      await result.current?.(input);
    });

    expect(events).toEqual(["rpc", "preload", "cache", "navigate"]);
    expect(mocks.cacheThreadTimelineSnapshots).toHaveBeenCalledWith({
      queryClient: expect.any(QueryClient),
      snapshots: preloaded.snapshots.map(({ identity, timeline }) => ({
        threadId: identity.threadId,
        throughSequence: identity.throughSequence,
        timeline,
      })),
    });
    expect(mocks.preloadPluginThreadConversationSelection).toHaveBeenCalledWith(
      expect.objectContaining({
        rootThreadId: "thread-root",
        activeThreadId: "thread-child",
      }),
      expect.any(AbortSignal),
      undefined,
      expect.any(QueryClient),
    );
    expect(mocks.navigate).toHaveBeenCalledWith(
      mocks.location.pathname,
      expect.objectContaining({
        replace: true,
        state: {
          pluginThreadConversationSelection: {
            rootThreadId: "thread-root",
            selectedNodeId: "node-historical",
            activeThreadId: "thread-child",
            segments: [
              { threadId: "thread-root", throughSequence: 42 },
              { threadId: "thread-child", throughSequence: null },
            ],
          },
        },
      }),
    );
  });

  it("retries a failed RPC with the same operation id", async () => {
    mocks.callPluginRpc
      .mockRejectedValueOnce(new Error("temporary failure"))
      .mockResolvedValueOnce({ threadId: "thread-child" });
    mocks.preloadPluginThreadConversationSelection.mockResolvedValue(preloaded);

    const { result } = renderSendHook();
    const send = result.current;
    await act(async () => {
      await expect(send?.(input)).rejects.toThrow("temporary failure");
    });
    await act(async () => {
      await send?.(input);
    });

    expect(mocks.callPluginRpc).toHaveBeenCalledTimes(2);
    expect(mocks.callPluginRpc.mock.calls[0][3]).toMatchObject({
      operationId: expect.any(String),
    });
    expect(mocks.callPluginRpc.mock.calls[1][3].operationId).toBe(
      mocks.callPluginRpc.mock.calls[0][3].operationId,
    );
    expect(mocks.navigate).toHaveBeenCalledTimes(1);
  });

  it("does not rewrite snapshots already cached by the preloader", async () => {
    mocks.callPluginRpc.mockResolvedValue({ threadId: "thread-child" });
    mocks.preloadPluginThreadConversationSelection.mockResolvedValue({
      ...preloaded,
      snapshotsAreCached: true,
    });

    const { result } = renderSendHook();
    await act(async () => {
      await result.current?.(input);
    });

    expect(mocks.cacheThreadTimelineSnapshots).not.toHaveBeenCalled();
    expect(mocks.navigate).toHaveBeenCalledTimes(1);
  });

  it("shares an in-flight operation between duplicate sends", async () => {
    const rpc = deferred<{ threadId: string }>();
    mocks.callPluginRpc.mockReturnValue(rpc.promise);
    mocks.preloadPluginThreadConversationSelection.mockResolvedValue(preloaded);

    const { result } = renderSendHook();
    const first = result.current?.(input);
    const second = result.current?.(input);
    expect(second).toBe(first);
    expect(mocks.callPluginRpc).toHaveBeenCalledTimes(1);

    await act(async () => {
      rpc.resolve({ threadId: "thread-child" });
      await first;
    });
    expect(mocks.navigate).toHaveBeenCalledTimes(1);
  });

  it("returns no sender when the selection has no branch intent or belongs to another root", () => {
    const withoutIntent = { ...selection };
    delete withoutIntent.experimental_branchOnSend;
    expect(renderSendHook(withoutIntent).result.current).toBeUndefined();
    cleanup();

    expect(
      renderSendHook({ ...selection, rootThreadId: "different-root" }).result
        .current,
    ).toBeUndefined();
  });

  it("drops a late RPC result after the route location changes", async () => {
    const rpc = deferred<{ threadId: string }>();
    mocks.callPluginRpc.mockReturnValue(rpc.promise);

    const hook = renderSendHook();
    const pending = hook.result.current?.(input);
    mocks.location.key = "location-2";
    hook.rerender({ selected: selection });
    await act(async () => {
      rpc.resolve({ threadId: "thread-child" });
      await pending;
    });

    expect(
      mocks.preloadPluginThreadConversationSelection,
    ).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it("does not commit a preload that finishes after unmount", async () => {
    const preload = deferred<typeof preloaded>();
    mocks.callPluginRpc.mockResolvedValue({ threadId: "thread-child" });
    mocks.preloadPluginThreadConversationSelection.mockReturnValue(
      preload.promise,
    );

    const hook = renderSendHook();
    let pending!: Promise<void>;
    await act(async () => {
      pending = hook.result.current?.(input) ?? Promise.resolve();
      await waitFor(() => {
        expect(
          mocks.preloadPluginThreadConversationSelection,
        ).toHaveBeenCalled();
      });
    });
    hook.unmount();
    await act(async () => {
      preload.resolve(preloaded);
      await pending;
    });

    expect(mocks.cacheThreadTimelineSnapshots).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
});
