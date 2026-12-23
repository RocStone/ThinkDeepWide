// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import type { PluginThreadConversationSelection } from "@get-bb/plugin-sdk";
import { getPromptDraftAccessor } from "@/hooks/usePromptDraftStorage";
import {
  independentNodeDraftsAtom,
  treePromptDraftScope,
} from "./tree-draft-preference";
import { getDefaultStore } from "jotai";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PluginContext } from "@/components/plugin/plugin-context";
import {
  PaneContext,
  type PaneContextValue,
} from "@/views/thread-detail/PaneContext";
import { sdk } from "@/lib/sdk";
import type {
  ThreadTimelineResponse,
  ThreadWithIncludesResponse,
} from "@bb/server-contract";
import {
  threadDetailBootstrapQueryKey,
  threadTimelineQueryKey,
  threadTimelineSnapshotQueryKey,
} from "@/hooks/queries/query-keys";
import { cacheThreadTimelineSnapshots } from "@/hooks/cache-owners/thread-detail-cache-owner";
import { makeThreadResponse } from "@/test/fixtures/thread-responses";
import {
  callPluginRpc,
  fetchPluginSdkSettings,
  isAutomationEditRoutePath,
  isPluginThreadConversationSelectionPending,
  preloadPluginThreadConversationSelection,
  useBbNavigate,
  usePluginThreadConversationSelectionPending,
} from "./plugin-sdk-hooks";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  getDefaultStore().set(independentNodeDraftsAtom, true);
  window.localStorage.clear();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve;
  });
  return { promise, resolve };
}

function timelineResponse(maxSeq = 0): ThreadTimelineResponse {
  return {
    rows: [],
    contextBoundarySeq: null,
    activePromptMode: null,
    activeThinking: null,
    activeWorkflows: [],
    activeBackgroundCommands: [],
    pendingTodos: null,
    goal: null,
    modelFallback: null,
    maxSeq,
    timelinePage: {
      kind: "latest",
      segmentLimit: 20,
      returnedSegmentCount: 0,
      hasOlderRows: false,
      olderCursor: null,
    },
  };
}

function threadWithIncludesResponse(
  projectId: string,
  id = "thr_root",
): ThreadWithIncludesResponse {
  return {
    ...makeThreadResponse({
      id,
      projectId,
      environmentId: null,
    }),
    environment: null,
    host: null,
  };
}

function pluginNavigateTestWrapper(
  paneId: string,
  initialEntry?: {
    pathname: string;
    state: {
      pluginThreadConversationSelection: PluginThreadConversationSelection;
    };
  },
) {
  return function PluginNavigateTestWrapper({
    children,
  }: {
    children: ReactNode;
  }) {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const pane: PaneContextValue = {
      paneId,
      isFocused: true,
      isSplitPane: paneId !== "main",
      secondaryPanelHost: null,
      reservesWindowPanelToggle: false,
      onRequestClose: null,
      isMaximized: false,
      onToggleMaximize: null,
      isBoundedPane: paneId !== "main",
      isTopRow: true,
      ownsWindowTopLeft: true,
      navigateInPane: vi.fn(),
    };
    return createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(
        MemoryRouter,
        initialEntry === undefined ? null : { initialEntries: [initialEntry] },
        createElement(
          PaneContext.Provider,
          { value: pane },
          createElement(
            PluginContext.Provider,
            { value: "chat-tree" },
            children,
          ),
        ),
      ),
    );
  };
}

describe("plugin conversation selection pending state", () => {
  it("locks sends from selection start through preload commit", async () => {
    const timeline = deferred<ThreadTimelineResponse>();
    vi.spyOn(sdk.threads, "get").mockResolvedValue(
      threadWithIncludesResponse("proj_tree"),
    );
    vi.spyOn(sdk.threads, "timeline").mockReturnValue(timeline.promise);
    const { result } = renderHook(() => useBbNavigate(), {
      wrapper: pluginNavigateTestWrapper("pane-a"),
    });

    let selection: Promise<void>;
    act(() => {
      selection = result.current.experimental_selectThreadConversation({
        rootThreadId: "thr_root",
        selectedNodeId: "node_parent",
        activeThreadId: "thr_root",
        segments: [{ threadId: "thr_root", throughSequence: 42 }],
      });
    });
    expect(isPluginThreadConversationSelectionPending("pane-a")).toBe(true);

    await act(async () => {
      timeline.resolve({
        rows: [],
        contextBoundarySeq: null,
        activePromptMode: null,
        activeThinking: null,
        activeWorkflows: [],
        activeBackgroundCommands: [],
        pendingTodos: null,
        goal: null,
        modelFallback: null,
        maxSeq: 42,
        timelinePage: {
          kind: "latest",
          segmentLimit: 20,
          returnedSegmentCount: 0,
          hasOlderRows: false,
          olderCursor: null,
        },
      });
      await selection!;
    });
    expect(isPluginThreadConversationSelectionPending("pane-a")).toBe(false);
  });

  it("does not lock a separate pane while another pane preloads", async () => {
    const timeline = deferred<ThreadTimelineResponse>();
    vi.spyOn(sdk.threads, "get").mockResolvedValue(
      threadWithIncludesResponse("proj_tree"),
    );
    vi.spyOn(sdk.threads, "timeline").mockReturnValue(timeline.promise);
    const first = renderHook(() => useBbNavigate(), {
      wrapper: pluginNavigateTestWrapper("pane-a"),
    });
    const second = renderHook(
      () => usePluginThreadConversationSelectionPending("pane-b"),
      { wrapper: pluginNavigateTestWrapper("pane-b") },
    );

    let selection: Promise<void>;
    act(() => {
      selection = first.result.current.experimental_selectThreadConversation({
        rootThreadId: "thr_root",
        selectedNodeId: "node_parent",
        activeThreadId: "thr_root",
        segments: [{ threadId: "thr_root", throughSequence: 42 }],
      });
    });

    expect(isPluginThreadConversationSelectionPending("pane-a")).toBe(true);
    expect(second.result.current).toBe(false);

    await act(async () => {
      timeline.resolve({
        rows: [],
        contextBoundarySeq: null,
        activePromptMode: null,
        activeThinking: null,
        activeWorkflows: [],
        activeBackgroundCommands: [],
        pendingTodos: null,
        goal: null,
        modelFallback: null,
        maxSeq: 42,
        timelinePage: {
          kind: "latest",
          segmentLimit: 20,
          returnedSegmentCount: 0,
          hasOlderRows: false,
          olderCursor: null,
        },
      });
      await selection!;
    });
  });
});

describe("Rewind selection draft handoff", () => {
  it.each([false, true])(
    "commits the latest draft after a readable empty root, including a preference change while waiting: %s",
    async (switchToShared) => {
      const sourceSelection: PluginThreadConversationSelection = {
        rootThreadId: "rewind_root",
        selectedNodeId: "root_node",
        activeThreadId: "rewind_root",
        segments: [{ threadId: "rewind_root", throughSequence: 4 }],
      };
      const sourceScope = treePromptDraftScope({
        projectId: "rewind_project",
        rootThreadId: "rewind_root",
        nodeId: "root_node",
        independent: true,
      });
      const destinationScope = treePromptDraftScope({
        projectId: "rewind_project",
        rootThreadId: "rewind_root",
        nodeId: null,
        independent: !switchToShared,
      });
      const source = getPromptDraftAccessor(sourceScope);
      const destination = getPromptDraftAccessor(destinationScope);
      source.setDraft({
        text: "draft before dialog",
        mentions: [],
        attachments: [],
      });
      vi.spyOn(sdk.threads, "get").mockResolvedValue(
        threadWithIncludesResponse("rewind_project", "rewind_root"),
      );
      const timeline = deferred<ThreadTimelineResponse>();
      const load = vi
        .spyOn(sdk.threads, "timeline")
        .mockRejectedValueOnce(new Error("Host unavailable"))
        .mockReturnValue(timeline.promise);
      const { result } = renderHook(() => useBbNavigate(), {
        wrapper: pluginNavigateTestWrapper("rewind-pane", {
          pathname: "/projects/rewind_project/threads/rewind_root",
          state: { pluginThreadConversationSelection: sourceSelection },
        }),
      });
      const selection = {
        ...sourceSelection,
        selectedNodeId: null,
        segments: [{ threadId: "rewind_root", throughSequence: null }],
      };
      const options = {
        experimental_restorePrompt: {
          operationId: "rewind_once",
          prompt: "original",
          separator: "warning",
        },
      };
      await act(async () => {
        await expect(
          result.current.experimental_selectThreadConversation(
            selection,
            options,
          ),
        ).rejects.toThrow("Host unavailable");
      });
      expect(source.getCurrent().text).toBe("draft before dialog");
      expect(destination.getCurrent().text).toBe("");
      let navigation!: Promise<void>;
      act(() => {
        navigation = result.current.experimental_selectThreadConversation(
          selection,
          options,
        );
      });
      if (switchToShared)
        act(() => getDefaultStore().set(independentNodeDraftsAtom, false));
      source.setDraft({
        text: "latest during preload",
        mentions: [],
        attachments: [],
      });
      expect(destination.getCurrent().text).toBe("");
      await act(async () => {
        timeline.resolve({
          rows: [],
          contextBoundarySeq: 5,
          activePromptMode: null,
          activeThinking: null,
          activeWorkflows: [],
          activeBackgroundCommands: [],
          pendingTodos: null,
          goal: null,
          modelFallback: null,
          maxSeq: 5,
          timelinePage: {
            kind: "latest",
            segmentLimit: 20,
            returnedSegmentCount: 0,
            hasOlderRows: false,
            olderCursor: null,
          },
        });
        await navigation;
      });
      expect(load).toHaveBeenCalledTimes(2);
      expect(destination.getCurrent().text).toBe(
        "original\nwarning\nlatest during preload",
      );
    },
  );
});

describe("isAutomationEditRoutePath", () => {
  it("recognizes only canonical automation edit routes", () => {
    expect(
      isAutomationEditRoutePath(
        "/plugins/automations/automations/proj_standard/auto_standard/edit",
      ),
    ).toBe(true);
    expect(
      isAutomationEditRoutePath(
        "/plugins/automations/automations/proj_standard/auto_standard",
      ),
    ).toBe(false);
    expect(
      isAutomationEditRoutePath(
        "/tools/automations/proj_standard/auto_standard/edit",
      ),
    ).toBe(false);
  });
});

describe("preloadPluginThreadConversationSelection", () => {
  it("preloads complete root and active Threads once and reuses them while fresh", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const selection: PluginThreadConversationSelection = {
      rootThreadId: "thr_root",
      selectedNodeId: "node_branch",
      activeThreadId: "thr_branch",
      segments: [
        { threadId: "thr_root", throughSequence: 12 },
        { threadId: "thr_branch", throughSequence: null },
      ],
    };
    const get = vi
      .spyOn(sdk.threads, "get")
      .mockImplementation(async ({ threadId }) =>
        threadWithIncludesResponse("proj_tree", threadId),
      );
    const timeline = vi
      .spyOn(sdk.threads, "timeline")
      .mockResolvedValue(timelineResponse(12));

    const first = await preloadPluginThreadConversationSelection(
      selection,
      new AbortController().signal,
      undefined,
      queryClient,
    );
    const rootBootstrapKey = threadDetailBootstrapQueryKey("thr_root");
    const branchBootstrapKey = threadDetailBootstrapQueryKey("thr_branch");
    const rootBootstrapAt =
      queryClient.getQueryState(rootBootstrapKey)?.dataUpdatedAt;
    const branchBootstrapAt =
      queryClient.getQueryState(branchBootstrapKey)?.dataUpdatedAt;
    const rootSnapshotAt = queryClient.getQueryState(
      threadTimelineSnapshotQueryKey("thr_root", 12),
    )?.dataUpdatedAt;
    const branchSnapshotAt = queryClient.getQueryState(
      threadTimelineSnapshotQueryKey("thr_branch", null),
    )?.dataUpdatedAt;

    const second = await preloadPluginThreadConversationSelection(
      selection,
      new AbortController().signal,
      undefined,
      queryClient,
    );

    expect(get).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenCalledWith(
      expect.objectContaining({
        include: "environment,host",
        threadId: "thr_root",
      }),
    );
    expect(get).toHaveBeenCalledWith(
      expect.objectContaining({
        include: "environment,host",
        threadId: "thr_branch",
      }),
    );
    expect(timeline).toHaveBeenCalledTimes(2);
    expect(first.rootThread).toEqual({ projectId: "proj_tree" });
    expect(second.rootThread).toEqual({ projectId: "proj_tree" });
    expect(queryClient.getQueryData(rootBootstrapKey)).toMatchObject({
      id: "thr_root",
      environment: null,
      host: null,
    });
    expect(queryClient.getQueryData(branchBootstrapKey)).toMatchObject({
      id: "thr_branch",
      environment: null,
      host: null,
    });
    expect(queryClient.getQueryState(rootBootstrapKey)?.dataUpdatedAt).toBe(
      rootBootstrapAt,
    );
    expect(queryClient.getQueryState(branchBootstrapKey)?.dataUpdatedAt).toBe(
      branchBootstrapAt,
    );
    expect(
      queryClient.getQueryState(threadTimelineSnapshotQueryKey("thr_root", 12))
        ?.dataUpdatedAt,
    ).toBe(rootSnapshotAt);
    expect(
      queryClient.getQueryState(
        threadTimelineSnapshotQueryKey("thr_branch", null),
      )?.dataUpdatedAt,
    ).toBe(branchSnapshotAt);
  });

  it("refreshes an invalidated complete Thread without accepting a light response", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const selection: PluginThreadConversationSelection = {
      rootThreadId: "thr_root",
      selectedNodeId: "node_root",
      activeThreadId: "thr_root",
      segments: [{ threadId: "thr_root", throughSequence: 12 }],
    };
    const firstThread = threadWithIncludesResponse("proj_tree", "thr_root");
    const secondThread = {
      ...firstThread,
      title: "Refreshed",
    };
    const get = vi
      .spyOn(sdk.threads, "get")
      .mockResolvedValueOnce(firstThread)
      .mockResolvedValueOnce(secondThread);
    vi.spyOn(sdk.threads, "timeline").mockResolvedValue(timelineResponse(12));

    await preloadPluginThreadConversationSelection(
      selection,
      new AbortController().signal,
      undefined,
      queryClient,
    );
    await queryClient.invalidateQueries({
      queryKey: threadDetailBootstrapQueryKey("thr_root"),
    });
    await preloadPluginThreadConversationSelection(
      selection,
      new AbortController().signal,
      undefined,
      queryClient,
    );

    expect(get).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        include: "environment,host",
        threadId: "thr_root",
      }),
    );
    expect(get).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        include: "environment,host",
        threadId: "thr_root",
      }),
    );
    expect(
      queryClient.getQueryData(threadDetailBootstrapQueryKey("thr_root")),
    ).toMatchObject({
      id: "thr_root",
      title: "Refreshed",
      environment: null,
      host: null,
    });
  });

  it("requires an explicit complete Thread reader for injected QueryClient preloads", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    await expect(
      preloadPluginThreadConversationSelection(
        {
          rootThreadId: "thr_root",
          selectedNodeId: "node_root",
          activeThreadId: "thr_root",
          segments: [{ threadId: "thr_root", throughSequence: null }],
        },
        new AbortController().signal,
        {
          get: async () => ({ projectId: "proj_tree" }),
          timeline: async () => timelineResponse(),
        },
        queryClient,
      ),
    ).rejects.toThrow("complete Thread detail preloader");
    expect(
      queryClient.getQueryData(threadDetailBootstrapQueryKey("thr_root")),
    ).toBeUndefined();
  });

  it("reuses a fresh snapshot without refreshing its cache timestamp", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const cachedSnapshot = timelineResponse(12);
    const identity = { threadId: "thr_root", throughSequence: 12 };
    const queryKey = threadTimelineSnapshotQueryKey(
      identity.threadId,
      identity.throughSequence,
    );
    queryClient.setQueryData(queryKey, cachedSnapshot);
    const cachedAt = queryClient.getQueryState(queryKey)?.dataUpdatedAt;
    const get = vi
      .spyOn(sdk.threads, "get")
      .mockResolvedValue(threadWithIncludesResponse("proj_tree"));
    const timeline = vi
      .spyOn(sdk.threads, "timeline")
      .mockResolvedValue(timelineResponse(99));

    const preloaded = await preloadPluginThreadConversationSelection(
      {
        rootThreadId: identity.threadId,
        selectedNodeId: "node_root",
        activeThreadId: identity.threadId,
        segments: [identity],
      },
      new AbortController().signal,
      undefined,
      queryClient,
    );

    expect(get).toHaveBeenCalledTimes(1);
    expect(timeline).not.toHaveBeenCalled();
    expect(preloaded.snapshotsAreCached).toBe(true);
    expect(preloaded.snapshots[0]?.timeline).toBe(cachedSnapshot);
    expect(queryClient.getQueryState(queryKey)?.dataUpdatedAt).toBe(cachedAt);
    expect(
      queryClient.getQueryData(threadTimelineQueryKey(identity.threadId)),
    ).toBeUndefined();
  });

  it.each(["missing", "stale", "invalidated"] as const)(
    "refreshes a %s snapshot through the isolated query key",
    async (state) => {
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const identity = { threadId: "thr_root", throughSequence: 12 };
      const queryKey = threadTimelineSnapshotQueryKey(
        identity.threadId,
        identity.throughSequence,
      );
      if (state !== "missing") {
        queryClient.setQueryData(queryKey, timelineResponse(1), {
          updatedAt: state === "stale" ? Date.now() - 60_000 : undefined,
        });
      }
      if (state === "invalidated") {
        await queryClient.invalidateQueries({ queryKey });
      }
      const get = vi
        .spyOn(sdk.threads, "get")
        .mockResolvedValue(threadWithIncludesResponse("proj_tree"));
      const refreshedSnapshot = timelineResponse(12);
      const timeline = vi
        .spyOn(sdk.threads, "timeline")
        .mockResolvedValue(refreshedSnapshot);

      const preloaded = await preloadPluginThreadConversationSelection(
        {
          rootThreadId: identity.threadId,
          selectedNodeId: "node_root",
          activeThreadId: identity.threadId,
          segments: [identity],
        },
        new AbortController().signal,
        undefined,
        queryClient,
      );

      expect(get).toHaveBeenCalledTimes(1);
      expect(timeline).toHaveBeenCalledTimes(1);
      expect(preloaded.snapshots[0]?.timeline).toBe(refreshedSnapshot);
      expect(queryClient.getQueryData(queryKey)).toEqual(refreshedSnapshot);
      expect(
        queryClient.getQueryData(threadTimelineQueryKey(identity.threadId)),
      ).toBeUndefined();
    },
  );

  it("shares a snapshot fetch without allowing an aborted selection to cancel it", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const identity = { threadId: "thr_root", throughSequence: 12 };
    const selection = {
      rootThreadId: identity.threadId,
      selectedNodeId: "node_root",
      activeThreadId: identity.threadId,
      segments: [identity],
    };
    const load = deferred<ThreadTimelineResponse>();
    let timelineSignal: AbortSignal | undefined;
    vi.spyOn(sdk.threads, "get").mockResolvedValue(
      threadWithIncludesResponse("proj_tree"),
    );
    const timeline = vi
      .spyOn(sdk.threads, "timeline")
      .mockImplementation(({ signal }) => {
        timelineSignal = signal;
        return load.promise;
      });
    const firstAbort = new AbortController();
    const secondAbort = new AbortController();
    const first = preloadPluginThreadConversationSelection(
      selection,
      firstAbort.signal,
      undefined,
      queryClient,
    );
    const second = preloadPluginThreadConversationSelection(
      selection,
      secondAbort.signal,
      undefined,
      queryClient,
    );

    await Promise.resolve();
    expect(timeline).toHaveBeenCalledTimes(1);
    firstAbort.abort();
    expect(timelineSignal?.aborted).toBe(false);
    load.resolve(timelineResponse(12));

    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    const preloaded = await second;
    expect(preloaded.snapshotsAreCached).toBe(true);
    expect(timeline).toHaveBeenCalledTimes(1);
    expect(
      queryClient.getQueryData(
        threadTimelineSnapshotQueryKey(
          identity.threadId,
          identity.throughSequence,
        ),
      ),
    ).toBe(preloaded.snapshots[0]?.timeline);
    expect(
      queryClient.getQueryData(threadTimelineQueryKey(identity.threadId)),
    ).toBeUndefined();
  });

  it("reads the active Thread and every ordered ancestor prefix before commit", async () => {
    const calls: Array<{
      kind: "get" | "timeline";
      threadId: string;
      throughSequence?: string;
    }> = [];
    const signal = new AbortController().signal;

    const preloaded = await preloadPluginThreadConversationSelection(
      {
        rootThreadId: "thr_root",
        selectedNodeId: "node_branch",
        activeThreadId: "thr_branch",
        segments: [
          { threadId: "thr_root", throughSequence: 12 },
          { threadId: "thr_branch", throughSequence: 4 },
        ],
      },
      signal,
      {
        get: async ({ threadId }) => {
          calls.push({ kind: "get", threadId });
          return { projectId: "proj_tree" };
        },
        timeline: async ({ threadId, throughSequence }) => {
          calls.push({ kind: "timeline", threadId, throughSequence });
          return {
            rows: [],
            contextBoundarySeq: null,
            activePromptMode: null,
            activeThinking: null,
            activeWorkflows: [],
            activeBackgroundCommands: [],
            pendingTodos: null,
            goal: null,
            modelFallback: null,
            maxSeq: 0,
            timelinePage: {
              kind: "latest",
              segmentLimit: 20,
              returnedSegmentCount: 0,
              hasOlderRows: false,
              olderCursor: null,
            },
          };
        },
      },
    );

    expect(preloaded.rootThread).toEqual({ projectId: "proj_tree" });
    expect(preloaded.snapshots).toHaveLength(2);
    expect(calls).toEqual(
      expect.arrayContaining([
        { kind: "get", threadId: "thr_root" },
        { kind: "get", threadId: "thr_branch" },
        { kind: "timeline", threadId: "thr_root", throughSequence: "12" },
        { kind: "timeline", threadId: "thr_branch", throughSequence: "4" },
      ]),
    );
  });

  it("writes every successful prefix to isolated snapshot keys only after preload", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const rootSnapshot = {
      rows: [],
      contextBoundarySeq: null,
      activePromptMode: null,
      activeThinking: null,
      activeWorkflows: [],
      activeBackgroundCommands: [],
      pendingTodos: null,
      goal: null,
      modelFallback: null,
      maxSeq: 12,
      timelinePage: {
        kind: "latest" as const,
        segmentLimit: 20,
        returnedSegmentCount: 0,
        hasOlderRows: false,
        olderCursor: null,
      },
    } satisfies ThreadTimelineResponse;
    const branchSnapshot = { ...rootSnapshot, maxSeq: 4 };

    cacheThreadTimelineSnapshots({
      queryClient,
      snapshots: [
        {
          threadId: "thr_root",
          throughSequence: 12,
          timeline: rootSnapshot,
        },
        {
          threadId: "thr_branch",
          throughSequence: null,
          timeline: branchSnapshot,
        },
      ],
    });

    expect(
      queryClient.getQueryData(threadTimelineSnapshotQueryKey("thr_root", 12)),
    ).toBe(rootSnapshot);
    expect(
      queryClient.getQueryData(
        threadTimelineSnapshotQueryKey("thr_branch", null),
      ),
    ).toBe(branchSnapshot);
    expect(queryClient.getQueryData(["threadTimeline", "thr_root"])).toBe(
      undefined,
    );
  });

  it("rejects without a partial projection when any prefix is unavailable", async () => {
    const unavailable = new Error("Host disconnected");

    await expect(
      preloadPluginThreadConversationSelection(
        {
          rootThreadId: "thr_root",
          selectedNodeId: "node_branch",
          activeThreadId: "thr_branch",
          segments: [{ threadId: "thr_branch", throughSequence: 4 }],
        },
        new AbortController().signal,
        {
          get: async () => ({ projectId: "proj_tree" }),
          timeline: async () => {
            throw unavailable;
          },
        },
      ),
    ).rejects.toBe(unavailable);
  });
});

type FetchLike = Parameters<typeof callPluginRpc>[0];

function jsonResponse(body: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    json: () => Promise.resolve(body),
  };
}

describe("callPluginRpc", () => {
  it("posts JSON to the plugin's rpc route and returns the result", async () => {
    const fetchImpl = vi.fn<FetchLike>(async () =>
      jsonResponse({ ok: true, result: { count: 3 } }),
    );
    const result = await callPluginRpc(fetchImpl, "my plugin", "listIssues", {
      q: "open",
    });
    expect(result).toEqual({ count: 3 });
    expect(fetchImpl).toHaveBeenCalledWith(
      "/api/v1/plugins/my%20plugin/rpc/listIssues",
      expect.objectContaining({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ q: "open" }),
      }),
    );
  });

  it("serializes an omitted input as null", async () => {
    const fetchImpl = vi.fn<FetchLike>(async () =>
      jsonResponse({ ok: true, result: null }),
    );
    await callPluginRpc(fetchImpl, "demo", "ping");
    const init = fetchImpl.mock.calls[0]?.[1];
    expect(init?.body).toBe("null");
  });

  it("surfaces { ok: false, error } as a thrown Error", async () => {
    const fetchImpl = vi.fn<FetchLike>(async () =>
      jsonResponse({ ok: false, error: "handler exploded" }, false, 500),
    );
    await expect(callPluginRpc(fetchImpl, "demo", "boom")).rejects.toThrow(
      "handler exploded",
    );
  });

  it("surfaces structured wire failures with stable code and issues", async () => {
    const fetchImpl = vi.fn<FetchLike>(async () =>
      jsonResponse(
        {
          ok: false,
          error: {
            code: "invalid_input",
            message: "rpc input validation failed",
            issues: [{ path: ["id"], message: "Required" }],
          },
        },
        false,
        400,
      ),
    );
    const promise = callPluginRpc(fetchImpl, "demo", "lookup", {});
    await expect(promise).rejects.toMatchObject({
      code: "invalid_input",
      message: "rpc input validation failed",
      issues: [{ path: ["id"], message: "Required" }],
    });
  });

  it("rejects cyclic and non-finite inputs before fetch", async () => {
    const fetchImpl = vi.fn<FetchLike>();
    const cyclic: { self?: unknown } = {};
    cyclic.self = cyclic;
    await expect(
      callPluginRpc(fetchImpl, "demo", "cyclic", cyclic),
    ).rejects.toThrow("cyclic");
    await expect(
      callPluginRpc(fetchImpl, "demo", "nonFinite", { value: Number.NaN }),
    ).rejects.toThrow("non-finite");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("falls back to an HTTP-status message for non-JSON failures", async () => {
    const fetchImpl = vi.fn<FetchLike>(async () => ({
      ok: false,
      status: 503,
      json: () => Promise.reject(new Error("not json")),
    }));
    await expect(callPluginRpc(fetchImpl, "demo", "boom")).rejects.toThrow(
      'rpc "boom" failed (HTTP 503)',
    );
  });
});

describe("fetchPluginSdkSettings", () => {
  it("keeps primitive setting values and excludes secret markers by shape", async () => {
    const fetchImpl = vi.fn<FetchLike>(async () =>
      jsonResponse({
        ok: true,
        schema: {},
        values: {
          greeting: "hello",
          enabled: true,
          apiKey: { set: true },
          retries: 4,
        },
      }),
    );
    await expect(fetchPluginSdkSettings(fetchImpl, "demo")).resolves.toEqual({
      greeting: "hello",
      enabled: true,
      retries: 4,
    });
    expect(fetchImpl).toHaveBeenCalledWith("/api/v1/plugins/demo/settings");
  });

  it("returns null when settings are unavailable", async () => {
    const fetchImpl = vi.fn<FetchLike>(async () =>
      jsonResponse({ ok: false, error: "not running" }, false, 404),
    );
    await expect(fetchPluginSdkSettings(fetchImpl, "demo")).resolves.toBeNull();
  });
});
