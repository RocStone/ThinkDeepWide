// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type {
  TreeForkOperation,
  TreeContextReference,
  TreeNodeDeleteOperation,
  TreeNodeMetadata,
  TreeThreadProjection,
  TreeTurnUsageProjection,
} from "./rpc.js";
import {
  clearStoredTreeSelectedNodesForTests,
  writeStoredTreeSelectedNode,
} from "./selected-node-storage.js";

const app = await loadPluginApp(() => import("../app"));
const treePanel = app.threadSecondaryPanels.find(
  (slot) => slot.id === "logical-tree",
)!;

function node(
  nodeId: string,
  overrides: Partial<TreeNodeMetadata> = {},
): TreeNodeMetadata {
  return {
    nodeId,
    nodeKind: "accepted",
    localNodeOrder: 2,
    logicalTreeId: "tree_session_1",
    treeRootThreadId: "thr_root",
    parentNodeId: null,
    owningThreadId: nodeId,
    timelineThreadId: nodeId,
    copiedFromNodeId: null,
    acceptedTurnId: `turn_${nodeId}`,
    acceptedEventSeq: 2,
    acceptedAt:
      overrides.acceptedAt === undefined ? 1_000 : overrides.acceptedAt,
    completedAt:
      overrides.completedAt === undefined ? 2_000 : overrides.completedAt,
    completedEventSeq: 3,
    terminalStatus:
      overrides.terminalStatus === undefined
        ? "completed"
        : overrides.terminalStatus,
    readAt: overrides.readAt === undefined ? 1 : overrides.readAt,
    acceptedRequestId: `request_${nodeId}`,
    acceptedRequestSeq: 1,
    executionThreadId: `provider_${nodeId}`,
    sourceThreadId: null,
    sourceSeqEnd: null,
    label: null,
    conclusion: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
    quickSummary: overrides.quickSummary ?? null,
    summaryFallback: overrides.summaryFallback ?? null,
    summaryOverride: overrides.summaryOverride ?? null,
    quickSummaryState: overrides.quickSummaryState ?? null,
    quickSummaryModel: overrides.quickSummaryModel ?? null,
    quickSummaryUsage: overrides.quickSummaryUsage ?? {
      inputTokens: null,
      cachedInputTokens: null,
      outputTokens: null,
      totalTokens: null,
    },
    finalSummary: overrides.finalSummary ?? null,
    finalDetail: overrides.finalDetail ?? null,
    suggestedLabels: overrides.suggestedLabels ?? [],
    finalEnrichmentState: overrides.finalEnrichmentState ?? null,
    finalEnrichmentModel: overrides.finalEnrichmentModel ?? null,
    finalEnrichmentUsage: overrides.finalEnrichmentUsage ?? {
      inputTokens: null,
      cachedInputTokens: null,
      outputTokens: null,
      totalTokens: null,
    },
    humanLabels: overrides.humanLabels ?? [],
  };
}

function projection(threadId: string): TreeThreadProjection {
  return {
    threadId,
    projectId: "proj_tree",
    executionThreadId: `provider_${threadId}`,
    title: null,
    titleFallback: null,
    providerId: "codex",
    hasPendingInteraction: false,
    status: "idle",
    runtimeDisplayStatus: "idle",
    activeTurn: null,
    backendSession: { state: "not-established" },
    promptCache: {
      group: { state: "unavailable" },
      key: { state: "unavailable" },
    },
    usage: {
      state: "available",
      completedTurnCount: 1,
      cachedInputTokens: 1200,
      uncachedInputTokens: 30,
      inputTokens: 1230,
      outputTokens: 60,
      totalTokens: 1290,
      turnId: "turn_1",
      model: "gpt-5.6",
    },
  };
}

function turnUsage(node: TreeNodeMetadata): TreeTurnUsageProjection {
  return {
    threadId: node.owningThreadId,
    turnId: node.acceptedTurnId,
    usage: {
      state: "available",
      completedTurnCount: 1,
      cachedInputTokens: 1200,
      uncachedInputTokens: 30,
      inputTokens: 1230,
      outputTokens: 60,
      totalTokens: 1290,
      turnId: node.acceptedTurnId,
      model: "gpt-5.6",
    },
  };
}

function treeResult(
  nodes: readonly TreeNodeMetadata[],
  options: {
    diagnosticsAvailable?: boolean;
    nativeExportProvider?: "codex" | "grok" | null;
    deleteOperations?: readonly TreeNodeDeleteOperation[];
    contextReferences?: readonly TreeContextReference[];
    forkOperations?: readonly TreeForkOperation[];
    projections?: readonly TreeThreadProjection[];
    treeTitle?: string | null;
    turnUsages?: readonly TreeTurnUsageProjection[];
    truncated?: boolean;
  } = {},
) {
  return {
    diagnosticsAvailable: options.diagnosticsAvailable ?? true,
    nativeExportProvider:
      options.nativeExportProvider === undefined
        ? "codex"
        : options.nativeExportProvider,
    logicalTreeId: nodes[0]?.logicalTreeId ?? "tree_session_1",
    treeTitle: options.treeTitle ?? null,
    nodes: [...nodes],
    projections: [
      ...(options.projections ??
        nodes.map((entry) => projection(entry.owningThreadId))),
    ],
    turnUsages: [...(options.turnUsages ?? nodes.map(turnUsage))],
    forkOperations: [...(options.forkOperations ?? [])],
    deleteOperations: [...(options.deleteOperations ?? [])],
    diagnostics: [],
    contextReferences: [...(options.contextReferences ?? [])],
    sealedThreadIds: [],
    truncated: options.truncated ?? false,
    viewport: null,
  };
}

function deferred<Value>() {
  let resolve: (value: Value) => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<Value>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

const BASE_PROPS = {
  threadId: "thr_root",
  projectId: "proj_tree",
  isCompactViewport: false,
  experimental_activeConversationThreadId: "thr_root",
  experimental_selectedConversationNodeId: "thr_root",
};

function renderTree(options: { appLocale?: "en" | "zh-Hans" } = {}) {
  const nodes = [
    node("thr_root", { label: "Root decision" }),
    node("thr_left", {
      parentNodeId: "thr_root",
      sourceThreadId: "thr_root",
      label: "Left branch",
      createdAt: 2,
    }),
    node("thr_right", {
      parentNodeId: "thr_root",
      sourceThreadId: "thr_root",
      label: "Right branch",
      createdAt: 3,
    }),
  ];
  return renderSlot(treePanel, BASE_PROPS, {
    appLocale: options.appLocale,
    rpc: {
      listNodes: () =>
        treeResult(nodes, {
          projections: [
            { ...projection("thr_root"), title: "Root decision" },
            { ...projection("thr_left"), title: "Left branch" },
            { ...projection("thr_right"), title: "Right branch" },
          ],
        }),
      saveNodeMetadata: () => ({ node: nodes[0]! }),
      saveFollowSelectedNode: (input: unknown) => input,
      forkNode: () => ({
        parentNodeId: nodes[0]!.nodeId,
        threadId: "thr_created",
      }),
    },
  });
}

beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    (query: string): MediaQueryList =>
      ({
        addEventListener: () => undefined,
        addListener: () => undefined,
        dispatchEvent: () => false,
        matches: false,
        media: query,
        onchange: null,
        removeEventListener: () => undefined,
        removeListener: () => undefined,
      }) as MediaQueryList,
  );
});

afterEach(async () => {
  cleanup();
  const { resetTreeViewPlaybackKeepAliveForTests } =
    await import("./TreeView.js");
  resetTreeViewPlaybackKeepAliveForTests();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  clearStoredTreeSelectedNodesForTests();
  Object.defineProperty(navigator, "languages", {
    configurable: true,
    value: ["en-AU"],
  });
});

describe("chat-tree thread secondary panel", () => {
  it("uses a singular localized node count in the workbench header", async () => {
    renderSlot(treePanel, BASE_PROPS, {
      rpc: {
        listNodes: () =>
          treeResult([node("thr_root", { label: "Root decision" })]),
        saveNodeMetadata: () => ({ node: node("thr_root") }),
        forkNode: () => ({
          parentNodeId: "thr_root",
          threadId: "thr_created",
        }),
      },
    });

    expect(
      await screen.findByText("1 node · automatically laid out"),
    ).toBeTruthy();
  });

  it("shows the new branch prompt while creation is still pending", async () => {
    const root = node("thr_root");
    renderSlot(
      treePanel,
      { ...BASE_PROPS, experimental_selectedConversationNodeId: root.nodeId },
      {
        rpc: {
          listNodes: () =>
            treeResult([root], {
              forkOperations: [
                {
                  operationId: "op_starting",
                  parentNodeId: root.nodeId,
                  childThreadId: null,
                  prompt: "New sibling prompt",
                  sourceSeqEnd: 3,
                  title: null,
                  state: "pending",
                },
              ],
            }),
        },
      },
    );
    expect(await screen.findByText("New sibling prompt")).toBeDefined();
    expect(
      document.querySelector('[data-tree-pending-branch="op_starting"]'),
    ).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("updates its title with the host session while the tree RPC snapshot is unchanged", async () => {
    const slot = renderSlot(
      treePanel,
      { ...BASE_PROPS, experimental_threadTitle: "Session before rename" },
      {
        rpc: {
          listNodes: () =>
            treeResult([node("thr_root")], {
              treeTitle: "Stale tree snapshot",
            }),
        },
      },
    );
    expect(await screen.findByText("Session before rename")).toBeDefined();
    const Panel = treePanel.component;
    slot.rerender(
      <Panel {...BASE_PROPS} experimental_threadTitle="Session after rename" />,
    );
    expect(screen.getByText("Session after rename")).toBeDefined();
    expect(screen.queryByText("Stale tree snapshot")).toBeNull();
  });

  it("shows the session title without a separate tree rename control", async () => {
    renderSlot(treePanel, BASE_PROPS, {
      rpc: {
        listNodes: () =>
          treeResult([node("thr_root")], { treeTitle: "Session title" }),
      },
    });
    expect(await screen.findByText("Session title")).toBeDefined();
    expect(
      screen.queryByRole("button", { name: "Rename conversation tree" }),
    ).toBeNull();
  });

  it("copies root-to-Node Markdown for the exact root Node and shows the result", async () => {
    const root = node("thr_root", { label: "Root decision" });
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const conversationMarkdown = vi.fn(() => ({
      files: [{ path: "conversation.md", content: "# Root decision" }],
      nodeCount: 1,
    }));
    renderSlot(treePanel, BASE_PROPS, {
      rpc: {
        conversationMarkdown,
        listNodes: () => treeResult([root]),
      },
    });

    const treeItem = await screen.findByRole("treeitem", {
      name: /root decision/i,
    });
    fireEvent.contextMenu(treeItem);
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "Copy root to this node",
      }),
    );

    await waitFor(() => {
      expect(conversationMarkdown).toHaveBeenCalledWith({
        activeThreadId: "thr_root",
        mode: "path",
        nodeId: root.nodeId,
      });
      expect(writeText).toHaveBeenCalledWith("# Root decision");
    });
    expect(
      screen.getByText("Copied Markdown for Root decision."),
    ).toBeDefined();
  });

  it("returns silently when the user cancels the Markdown export directory picker", async () => {
    const root = node("thr_root", { label: "Root decision" });
    const pick = vi.fn(async () => null);
    const writeMarkdownExport = vi.fn(() => ({
      directoryPath: "/Users/me/exports/thinkdeepwide-id",
      fileCount: 2,
    }));
    renderSlot(treePanel, BASE_PROPS, {
      localFolderPicker: { available: true, pick },
      rpc: {
        listNodes: () => treeResult([root]),
        writeMarkdownExport,
      },
    });

    const treeItem = await screen.findByRole("treeitem", {
      name: /root decision/i,
    });
    fireEvent.contextMenu(treeItem);
    const exportMenu = await screen.findByRole("menuitem", {
      name: "Export",
    });
    fireEvent.keyDown(exportMenu, { key: "ArrowRight" });
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "Export entire conversation tree (md)",
      }),
    );

    await waitFor(() => expect(pick).toHaveBeenCalledTimes(1));
    expect(writeMarkdownExport).not.toHaveBeenCalled();
    expect(
      document.querySelector("[data-chat-tree-markdown-state]"),
    ).toBeNull();
  });

  it("exports the whole tree from the selected leaf with the picked Host and directory", async () => {
    const root = node("thr_root", { label: "Root decision" });
    const leaf = node("thr_leaf", {
      label: "Leaf decision",
      parentNodeId: root.nodeId,
      sourceThreadId: root.owningThreadId,
    });
    const pick = vi.fn(async () => ({
      hostId: "local-host",
      path: "/Users/me/exports",
    }));
    const writeMarkdownExport = vi.fn(() => ({
      directoryPath: "/Users/me/exports/thinkdeepwide-id",
      fileCount: 3,
    }));
    renderSlot(treePanel, BASE_PROPS, {
      localFolderPicker: { available: true, pick },
      rpc: {
        listNodes: () => treeResult([root, leaf]),
        writeMarkdownExport,
      },
    });

    const treeItem = await screen.findByRole("treeitem", {
      name: /leaf decision/i,
    });
    fireEvent.contextMenu(treeItem);
    const exportMenu = await screen.findByRole("menuitem", {
      name: "Export",
    });
    fireEvent.keyDown(exportMenu, { key: "ArrowRight" });
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "Export entire conversation tree (md)",
      }),
    );

    await waitFor(() =>
      expect(writeMarkdownExport).toHaveBeenCalledWith({
        activeThreadId: "thr_root",
        directoryPath: "/Users/me/exports",
        hostId: "local-host",
        mode: "tree",
        nodeId: leaf.nodeId,
      }),
    );
    expect(
      screen.getByText(
        "Exported 3 Markdown files to /Users/me/exports/thinkdeepwide-id.",
      ),
    ).toBeDefined();
    expect(
      await screen.findByRole("alertdialog", { name: "Export complete" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(
      document.querySelector("[data-chat-tree-markdown-state]"),
    ).toBeNull();
  });

  it("exports only the selected root-to-Node path to the picked directory", async () => {
    const root = node("thr_root", { label: "Root decision" });
    const leaf = node("thr_leaf", {
      label: "Leaf decision",
      parentNodeId: root.nodeId,
      sourceThreadId: root.owningThreadId,
    });
    const pick = vi.fn(async () => ({
      hostId: "local-host",
      path: "/Users/me/exports",
    }));
    const writeMarkdownExport = vi.fn(() => ({
      directoryPath: "/Users/me/exports/thinkdeepwide-id",
      fileCount: 1,
    }));
    renderSlot(treePanel, BASE_PROPS, {
      localFolderPicker: { available: true, pick },
      rpc: {
        listNodes: () => treeResult([root, leaf]),
        writeMarkdownExport,
      },
    });

    const treeItem = await screen.findByRole("treeitem", {
      name: /leaf decision/i,
    });
    fireEvent.contextMenu(treeItem);
    const exportMenu = await screen.findByRole("menuitem", {
      name: "Export",
    });
    fireEvent.keyDown(exportMenu, { key: "ArrowRight" });
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "Export root to this node (md)",
      }),
    );

    await waitFor(() =>
      expect(writeMarkdownExport).toHaveBeenCalledWith({
        activeThreadId: "thr_root",
        directoryPath: "/Users/me/exports",
        hostId: "local-host",
        mode: "path",
        nodeId: leaf.nodeId,
      }),
    );
  });

  it("returns silently when the user cancels the native conversation export directory picker", async () => {
    const root = node("thr_root", { label: "Root decision" });
    const pick = vi.fn(async () => null);
    const exportNativeConversation = vi.fn(() => ({
      directoryPath: "/Users/me/exports/native-session",
      providerId: "codex" as const,
      sessionId: "native-session",
    }));
    renderSlot(treePanel, BASE_PROPS, {
      localFolderPicker: { available: true, pick },
      rpc: {
        exportNativeConversation,
        listNodes: () => treeResult([root]),
      },
    });

    const treeItem = await screen.findByRole("treeitem", {
      name: /root decision/i,
    });
    fireEvent.contextMenu(treeItem);
    const exportMenu = await screen.findByRole("menuitem", { name: "Export" });
    fireEvent.keyDown(exportMenu, { key: "ArrowRight" });
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "Export root to this node to Codex",
      }),
    );

    await waitFor(() => expect(pick).toHaveBeenCalledTimes(1));
    expect(exportNativeConversation).not.toHaveBeenCalled();
    expect(
      document.querySelector("[data-chat-tree-markdown-state]"),
    ).toBeNull();
  });

  it.each(["codex", "grok"] as const)(
    "offers only the root tree provider for %s, regardless of a node projection",
    async (provider) => {
      const root = node("thr_root", { label: "Provider decision" });
      renderSlot(treePanel, BASE_PROPS, {
        localFolderPicker: { available: true, pick: vi.fn() },
        rpc: {
          listNodes: () =>
            treeResult([root], {
              nativeExportProvider: provider,
              projections: [
                {
                  ...projection(root.owningThreadId),
                  providerId: provider === "codex" ? "grok" : "codex",
                },
              ],
            }),
        },
      });
      fireEvent.contextMenu(
        await screen.findByRole("treeitem", { name: /provider decision/i }),
      );
      fireEvent.keyDown(
        await screen.findByRole("menuitem", { name: "Export" }),
        { key: "ArrowRight" },
      );
      expect(
        await screen.findByRole("menuitem", {
          name: `Export root to this node to ${provider === "codex" ? "Codex" : "Grok"}`,
        }),
      ).toBeTruthy();
      expect(
        screen.queryByRole("menuitem", {
          name: `Export root to this node to ${provider === "codex" ? "Grok" : "Codex"}`,
        }),
      ).toBeNull();
    },
  );

  it("has no production token diagnostics menu while retaining normal token values", async () => {
    const root = node("thr_root", { label: "Production node" });
    renderSlot(treePanel, BASE_PROPS, {
      rpc: {
        listNodes: () => treeResult([root], { diagnosticsAvailable: false }),
      },
    });
    fireEvent.contextMenu(
      await screen.findByRole("treeitem", { name: /production node/i }),
    );
    await screen.findByRole("menuitem", { name: "Edit" });
    expect(
      screen.queryByRole("menuitem", { name: "Token diagnostics" }),
    ).toBeNull();
    expect(screen.getAllByText("Cache hit").length).toBeGreaterThan(0);
  });

  it("exports a completed Codex conversation to the picked local Host directory", async () => {
    const root = node("thr_root", { label: "Root decision" });
    const pick = vi.fn(async () => ({
      hostId: "local-host",
      path: "/Users/me/exports",
    }));
    const exportNativeConversation = vi.fn(() => ({
      directoryPath: "/Users/me/exports/native-session",
      providerId: "codex" as const,
      sessionId: "native-session",
    }));
    renderSlot(treePanel, BASE_PROPS, {
      localFolderPicker: { available: true, pick },
      rpc: {
        exportNativeConversation,
        listNodes: () => treeResult([root]),
      },
    });

    const treeItem = await screen.findByRole("treeitem", {
      name: /root decision/i,
    });
    fireEvent.contextMenu(treeItem);
    const exportMenu = await screen.findByRole("menuitem", { name: "Export" });
    fireEvent.keyDown(exportMenu, { key: "ArrowRight" });
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "Export root to this node to Codex",
      }),
    );

    await waitFor(() =>
      expect(exportNativeConversation).toHaveBeenCalledWith({
        activeThreadId: "thr_root",
        directoryPath: "/Users/me/exports",
        hostId: "local-host",
        nodeId: root.nodeId,
      }),
    );
    expect(
      screen.getByText(
        "Exported to /Users/me/exports. Open Codex app or Codex CLI to view it.",
      ),
    ).toBeDefined();
    expect(
      await screen.findByRole("alertdialog", { name: "Export complete" }),
    ).toBeTruthy();
    expect(screen.queryByText(/Session ID/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(
      document.querySelector("[data-chat-tree-markdown-state]"),
    ).toBeNull();
  });

  it("clears native export busy state after an error so the user can retry", async () => {
    const root = node("thr_root", { label: "Root decision" });
    const pick = vi.fn(async () => ({
      hostId: "local-host",
      path: "/Users/me/exports",
    }));
    const exportNativeConversation = vi
      .fn()
      .mockRejectedValueOnce(new Error("native export failed"))
      .mockResolvedValueOnce({
        directoryPath: "/Users/me/exports/native-session",
        providerId: "grok" as const,
        sessionId: "native-session",
      });
    renderSlot(treePanel, BASE_PROPS, {
      localFolderPicker: { available: true, pick },
      rpc: {
        exportNativeConversation,
        listNodes: () => treeResult([root], { nativeExportProvider: "grok" }),
      },
    });

    const treeItem = await screen.findByRole("treeitem", {
      name: /root decision/i,
    });
    fireEvent.contextMenu(treeItem);
    let exportMenu = await screen.findByRole("menuitem", { name: "Export" });
    fireEvent.keyDown(exportMenu, { key: "ArrowRight" });
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "Export root to this node to Grok",
      }),
    );

    const notice = await screen.findByRole("alert");
    expect(notice.textContent).toContain("native export failed");

    fireEvent.contextMenu(treeItem);
    exportMenu = await screen.findByRole("menuitem", { name: "Export" });
    fireEvent.keyDown(exportMenu, { key: "ArrowRight" });
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "Export root to this node to Grok",
      }),
    );

    await waitFor(() =>
      expect(exportNativeConversation).toHaveBeenCalledTimes(2),
    );
    expect(
      await screen.findByText(
        "Exported to /Users/me/exports. Open Grok to view it.",
      ),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(
      document.querySelector("[data-chat-tree-markdown-state]"),
    ).toBeNull();
  });

  it("does not offer native export for an incomplete or unsupported node", async () => {
    const incomplete = node("thr_incomplete", {
      completedAt: null,
      completedEventSeq: null,
      label: "Incomplete decision",
      terminalStatus: null,
    });
    renderSlot(treePanel, BASE_PROPS, {
      localFolderPicker: {
        available: true,
        pick: vi.fn(async () => ({ hostId: "local-host", path: "/exports" })),
      },
      rpc: { listNodes: () => treeResult([incomplete]) },
    });

    const treeItem = await screen.findByRole("treeitem", {
      name: /incomplete decision/i,
    });
    fireEvent.contextMenu(treeItem);
    const exportMenu = await screen.findByRole("menuitem", { name: "Export" });
    fireEvent.keyDown(exportMenu, { key: "ArrowRight" });
    expect(
      screen.queryByRole("menuitem", {
        name: "Export root to this node to Codex",
      }),
    ).toBeNull();

    cleanup();
    const unsupported = node("thr_unsupported", {
      label: "Unsupported decision",
    });
    renderSlot(treePanel, BASE_PROPS, {
      localFolderPicker: {
        available: true,
        pick: vi.fn(async () => ({ hostId: "local-host", path: "/exports" })),
      },
      rpc: {
        listNodes: () =>
          treeResult([unsupported], {
            nativeExportProvider: null,
            projections: [
              {
                ...projection(unsupported.owningThreadId),
                providerId: "cursor",
              },
            ],
          }),
      },
    });

    const unsupportedItem = await screen.findByRole("treeitem", {
      name: /unsupported decision/i,
    });
    fireEvent.contextMenu(unsupportedItem);
    const unsupportedExportMenu = await screen.findByRole("menuitem", {
      name: "Export",
    });
    fireEvent.keyDown(unsupportedExportMenu, { key: "ArrowRight" });
    expect(
      screen.queryByRole("menuitem", {
        name: "Export root to this node to Codex",
      }),
    ).toBeNull();
  });

  it("keeps a failed Markdown copy visible after clipboard access fails", async () => {
    const root = node("thr_root", { label: "Root decision" });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: vi.fn(async () => Promise.reject(new Error("denied"))),
      },
    });
    renderSlot(treePanel, BASE_PROPS, {
      rpc: {
        conversationMarkdown: () => ({
          files: [{ path: "conversation.md", content: "# Root decision" }],
          nodeCount: 1,
        }),
        listNodes: () => treeResult([root]),
      },
    });

    const treeItem = await screen.findByRole("treeitem", {
      name: /root decision/i,
    });
    fireEvent.contextMenu(treeItem);
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "Copy root to this node",
      }),
    );

    const notice = await screen.findByRole("alert");
    expect(notice.textContent).toContain(
      "Could not copy Markdown. Please try again.",
    );
    expect(notice.textContent).toContain("denied");
    expect(notice.getAttribute("data-chat-tree-node-id")).toBe(root.nodeId);
  });

  it("projects Context References as non-lineage edges and opens their exact endpoint", async () => {
    const root = node("thr_root", { label: "Root decision" });
    const branch = node("thr_branch", {
      label: "Branch decision",
      parentNodeId: root.nodeId,
      sourceThreadId: root.owningThreadId,
    });
    const slot = renderSlot(treePanel, BASE_PROPS, {
      rpc: {
        listNodes: () =>
          treeResult([root, branch], {
            contextReferences: [
              {
                consumingNodeId: branch.nodeId,
                consumingThreadId: branch.owningThreadId,
                consumingTurnId: branch.acceptedTurnId,
                createdAt: 4,
                disclosureLevel: "metadata",
                operationId: "op_reference",
                origin: "explicit",
                referenceId: "ref_explicit",
                sourceContentIdentity: "metadata:thr_root:1",
                sourceNodeId: root.nodeId,
                state: "requested",
                updatedAt: 4,
              },
            ],
          }),
      },
    });

    await screen.findByRole("treeitem", { name: /root decision/i });
    expect(
      document.querySelectorAll("[data-tree-canvas-reference-edge]"),
    ).toHaveLength(1);
    fireEvent.click(
      screen.getByRole("button", { name: "Hide reference lines" }),
    );
    expect(
      document.querySelectorAll("[data-tree-canvas-reference-edge]"),
    ).toHaveLength(0);
    fireEvent.click(
      screen.getByRole("button", { name: "Show reference lines" }),
    );
    expect(
      document.querySelectorAll("[data-tree-canvas-reference-edge]"),
    ).toHaveLength(1);
    expect(
      document
        .querySelector("[data-tree-canvas-reference-edge]")
        ?.getAttribute("data-tree-canvas-reference-origin"),
    ).toBe("explicit");

    fireEvent.click(
      screen.getByRole("button", { name: /All context references \(1\)/ }),
    );
    const list = document.querySelector<HTMLElement>(
      "[data-tree-canvas-reference-list]",
    );
    if (list === null) throw new Error("Context Reference list was not shown");
    fireEvent.click(within(list).getByRole("button", { name: branch.nodeId }));
    await waitFor(() =>
      expect(slot.navigateCalls).toContainEqual({
        method: "experimental_selectThreadConversation",
        selection: expect.objectContaining({ selectedNodeId: branch.nodeId }),
      }),
    );
  });

  it("saves an explicit viewport against the visible Logical Tree", async () => {
    const root = node("thr_root", { label: "Root decision" });
    const saveViewport = vi.fn(() => ({
      viewport: { panX: 0, panY: 0, zoom: 1.2 },
    }));
    renderSlot(treePanel, BASE_PROPS, {
      rpc: {
        listNodes: () => treeResult([root]),
        saveViewport,
      },
    });

    await screen.findByRole("tree", { name: "Conversation tree" });
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    await waitFor(() =>
      expect(saveViewport).toHaveBeenCalledWith({
        activeThreadId: "thr_root",
        viewport: { panX: 0, panY: 0, zoom: 1.2 },
      }),
    );
  });

  it("persists turning off follow-selected-node from the canvas controls", async () => {
    const root = node("thr_root", { label: "Root decision" });
    const saveFollowSelectedNode = vi.fn((input: unknown) => input);
    renderSlot(treePanel, BASE_PROPS, {
      settings: { followSelectedNode: true },
      rpc: {
        listNodes: () => treeResult([root]),
        saveFollowSelectedNode,
      },
    });

    await screen.findByRole("tree", { name: "Conversation tree" });
    fireEvent.click(screen.getByRole("button", { name: "Keep current view" }));
    expect(
      screen
        .getByRole("button", { name: "Follow selected node" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
    await waitFor(() =>
      expect(saveFollowSelectedNode).toHaveBeenCalledWith({ enabled: false }),
    );
  });

  it("requests the host-owned workbench focus view without changing node selection", async () => {
    const setActive = vi.fn();
    const slot = renderSlot(
      treePanel,
      {
        ...BASE_PROPS,
        experimental_focusView: {
          available: true,
          isActive: false,
          setActive,
        },
      },
      {
        rpc: {
          listNodes: () =>
            treeResult([node("thr_root", { label: "Root decision" })]),
          saveNodeMetadata: () => ({ node: node("thr_root") }),
          forkNode: () => ({
            parentNodeId: "thr_root",
            threadId: "thr_created",
          }),
        },
      },
    );
    await slot.findByRole("treeitem", { name: /root decision/i });

    fireEvent.click(screen.getByRole("button", { name: "Focus TreeView" }));
    expect(setActive).toHaveBeenCalledWith(true);
    expect(
      screen
        .getByRole("treeitem", { name: /root decision/i })
        .getAttribute("aria-selected"),
    ).toBe("true");
  });

  it("offers only Rewind on complete assistant responses and no explicit Fork action", () => {
    const rewind = app.messageActions.find(
      (action) => action.id === "rewind-to-response-node",
    );
    expect(
      app.messageActions.find(
        (action) => action.id === "fork-from-response-node",
      ),
    ).toBeUndefined();
    expect(
      app.threadPanelActions.find(
        (action) => action.id === "fork-response-node",
      ),
    ).toBeUndefined();
    expect(rewind?.experimental_roles).toEqual(["assistant"]);
    expect(rewind?.experimental_surfaces).toEqual(["message"]);
    expect(rewind?.icon).toBe("ArrowTurnBackward");
    const openPanel = vi.fn(() => true);
    rewind?.run({
      experimental_rootThreadId: "thr_root",
      threadId: "thr_branch",
      message: {
        id: "msg_response",
        role: "assistant",
        sourceSeqEnd: 11,
        text: "A formal response.",
        threadId: "thr_branch",
        turnId: "turn_response",
      },
      openPanel,
    });
    expect(openPanel).toHaveBeenCalledWith({
      actionId: "rewind-response-node",
      params: expect.objectContaining({
        action: "rewind",
        sourceSeqEnd: 11,
        sourceThreadId: "thr_branch",
        sourceTurnId: "turn_response",
      }),
    });
  });

  it("does not replace the native thread list and registers one current-thread panel", () => {
    expect(app.threadLists).toEqual([]);
    expect(treePanel).toMatchObject({
      id: "logical-tree",
      title: "Conversation tree",
    });
  });

  it("binds the open panel to its current Thread and Project", async () => {
    const slot = renderTree();
    await slot.findByRole("tree", { name: "Conversation tree" });
    expect(slot.rpcCalls).toContainEqual({
      method: "listNodes",
      input: { activeThreadId: "thr_root" },
    });
  });

  it("renders separate cards for two accepted Turns owned by the same Thread", async () => {
    const first = node("node_first", {
      owningThreadId: "thr_root",
      acceptedTurnId: "turn_first",
      label: "First accepted Turn",
    });
    const second = node("node_second", {
      owningThreadId: "thr_root",
      acceptedTurnId: "turn_second",
      acceptedEventSeq: 5,
      acceptedRequestSeq: 4,
      parentNodeId: first.nodeId,
      label: "Second accepted Turn",
      createdAt: 2,
      updatedAt: 2,
    });
    renderSlot(treePanel, BASE_PROPS, {
      rpc: {
        listNodes: () =>
          treeResult([first, second], {
            projections: [projection("thr_root")],
          }),
        saveNodeMetadata: () => ({ node: first }),
        forkNode: () => ({
          parentNodeId: first.nodeId,
          threadId: "thr_child",
        }),
      },
    });

    expect(await screen.findAllByRole("treeitem")).toHaveLength(2);
    expect(
      screen.getByRole("treeitem", { name: /first accepted turn/i }),
    ).toBeDefined();
    expect(
      screen.getByRole("treeitem", { name: /second accepted turn/i }),
    ).toBeDefined();
  });

  it("shows final summary, separate helper accounting, and individually accepts suggested labels", async () => {
    const root = node("thr_root", {
      finalDetail: "The detailed final result remains visible for review.",
      finalEnrichmentModel: "gpt-5.6-luna",
      finalEnrichmentState: "succeeded",
      finalEnrichmentUsage: {
        cachedInputTokens: 5,
        inputTokens: 14,
        outputTokens: 8,
        totalTokens: 22,
      },
      finalSummary: "Fixed final branch attribution",
      quickSummary: "Branch attribution",
      quickSummaryState: "succeeded",
      quickSummaryUsage: {
        cachedInputTokens: 3,
        inputTokens: 10,
        outputTokens: 4,
        totalTokens: 14,
      },
      suggestedLabels: ["branching", "history"],
    });
    const acceptSuggestedLabel = vi.fn((input: unknown) => {
      if (typeof input !== "object" || input === null) {
        throw new Error("Expected a label acceptance input.");
      }
      const label = Reflect.get(input, "label");
      if (typeof label !== "string") {
        throw new Error("Expected a label acceptance input.");
      }
      return {
        node: {
          ...root,
          humanLabels: [label],
          suggestedLabels: root.suggestedLabels.filter(
            (candidate) => candidate !== label,
          ),
        },
      };
    });
    renderSlot(treePanel, BASE_PROPS, {
      rpc: {
        listNodes: () => treeResult([root]),
        saveNodeMetadata: () => ({ node: root }),
        acceptSuggestedLabel,
        forkNode: () => ({ parentNodeId: root.nodeId, threadId: "thr_child" }),
      },
    });

    expect(
      await screen.findByRole("treeitem", {
        name: /fixed final branch attribution/i,
      }),
    ).toBeDefined();
    const treeItem = screen.getByRole("treeitem", {
      name: /fixed final branch attribution/i,
    });
    expect(
      treeItem
        .closest("[data-summary-source]")
        ?.getAttribute("data-summary-source"),
    ).toBe("final");
    fireEvent.contextMenu(treeItem);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Edit" }));
    const editor = await screen.findByRole("dialog", {
      name: "Edit node details",
    });
    await new Promise((resolve) => window.setTimeout(resolve, 100));
    expect(editor.getAttribute("data-state")).toBe("open");
    expect(document.activeElement).not.toBe(treeItem);
    expect(screen.getByRole("button", { name: "Add branching" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Add branching" }));
    await waitFor(() => {
      expect(acceptSuggestedLabel).toHaveBeenCalledWith({
        activeThreadId: "thr_root",
        label: "branching",
        nodeId: root.nodeId,
      });
    });
    expect(screen.queryByRole("button", { name: "Add branching" })).toBeNull();
    expect(
      (
        screen.getByRole("textbox", {
          name: "Human labels",
        }) as HTMLInputElement
      ).value,
    ).toContain("branching");
    expect(screen.getByRole("button", { name: "Add history" })).toBeDefined();
  });

  it("refreshes while a Server-owned helper is still running", async () => {
    const running = node("thr_root", {
      finalEnrichmentState: "running",
      quickSummary: "Quick result",
    });
    const completed = {
      ...running,
      finalEnrichmentState: "succeeded" as const,
      finalSummary: "Final result",
    };
    const listNodes = vi
      .fn()
      .mockReturnValueOnce(treeResult([running]))
      .mockReturnValueOnce(treeResult([completed]));
    renderSlot(treePanel, BASE_PROPS, {
      rpc: {
        listNodes,
        saveNodeMetadata: () => ({ node: running }),
        acceptSuggestedLabel: () => ({ node: running }),
        forkNode: () => ({
          parentNodeId: running.nodeId,
          threadId: "thr_child",
        }),
      },
    });

    await screen.findByRole("treeitem", { name: /quick result/i });
    await waitFor(() => expect(listNodes).toHaveBeenCalledTimes(2), {
      timeout: 2_000,
    });
    expect(
      screen.getByRole("treeitem", { name: /final result/i }),
    ).toBeDefined();
  });

  it("uses the accepted Turn identity instead of a shared Thread title as the summary fallback", async () => {
    const first = node("node_first", {
      owningThreadId: "thr_root",
      acceptedTurnId: "turn_first",
      acceptedEventSeq: 2,
    });
    const second = node("node_second", {
      owningThreadId: "thr_root",
      acceptedTurnId: "turn_second",
      acceptedEventSeq: 5,
      acceptedRequestSeq: 4,
      parentNodeId: first.nodeId,
      createdAt: 2,
      updatedAt: 2,
    });
    renderSlot(treePanel, BASE_PROPS, {
      rpc: {
        listNodes: () =>
          treeResult([first, second], {
            projections: [
              {
                ...projection("thr_root"),
                titleFallback: "First prompt names the shared Thread",
              },
            ],
          }),
        saveNodeMetadata: () => ({ node: first }),
        forkNode: () => ({ parentNodeId: first.nodeId, threadId: "thr_child" }),
      },
    });

    expect(
      await screen.findByRole("treeitem", { name: /turn 2/i }),
    ).toBeDefined();
    expect(screen.getByRole("treeitem", { name: /turn 5/i })).toBeDefined();
    expect(
      screen.queryByRole("treeitem", {
        name: /first prompt names the shared thread/i,
      }),
    ).toBeNull();
  });

  it("marks a historical linear Node for hidden-branch Composer relay", async () => {
    const first = node("node_first", {
      owningThreadId: "thr_root",
      timelineThreadId: "thr_root",
      localNodeOrder: 1,
      acceptedEventSeq: 2,
      completedEventSeq: 3,
      label: "First decision",
    });
    const second = node("node_second", {
      owningThreadId: "thr_root",
      timelineThreadId: "thr_root",
      localNodeOrder: 2,
      acceptedEventSeq: 5,
      completedEventSeq: 6,
      label: "Current decision",
    });
    const slot = renderSlot(treePanel, BASE_PROPS, {
      rpc: {
        listNodes: () => treeResult([first, second]),
        saveNodeMetadata: () => ({ node: first }),
        forkNode: () => ({ parentNodeId: first.nodeId, threadId: "thr_child" }),
      },
    });

    fireEvent.click(
      await screen.findByRole("treeitem", { name: /first decision/i }),
    );

    expect(slot.navigateCalls).toContainEqual({
      method: "experimental_selectThreadConversation",
      selection: {
        rootThreadId: "thr_root",
        selectedNodeId: "node_first",
        activeThreadId: "thr_root",
        segments: [{ threadId: "thr_root", throughSequence: 3 }],
        experimental_branchOnSend: {
          pluginId: "chat-tree",
          method: "forkNode",
          parentNodeId: "node_first",
          sourceSeqEnd: 3,
        },
      },
    });
  });

  it("marks only the committed foreground Node after a 750ms viewing opportunity", async () => {
    vi.useFakeTimers();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const first = node("node_first", {
      label: "Already read",
      localNodeOrder: 1,
      readAt: 1,
    });
    const unread = node("node_unread", {
      label: "Unread completion",
      localNodeOrder: 2,
      parentNodeId: first.nodeId,
      readAt: null,
    });
    const markNodeRead = vi.fn(() => ({
      node: { ...unread, readAt: 10 },
    }));
    const slot = renderSlot(
      treePanel,
      {
        ...BASE_PROPS,
        experimental_activeConversationThreadId: unread.owningThreadId,
        experimental_selectedConversationNodeId: unread.nodeId,
      },
      {
        rpc: {
          listNodes: () => treeResult([first, unread]),
          markNodeRead,
          saveNodeMetadata: () => ({ node: first }),
          forkNode: () => ({
            parentNodeId: first.nodeId,
            threadId: "thr_child",
          }),
        },
      },
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(
      screen.getByRole("treeitem", { name: /unread completion/i }),
    ).toBeDefined();
    await act(() => vi.advanceTimersByTimeAsync(749));
    expect(markNodeRead).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(markNodeRead).toHaveBeenCalledWith({
      activeThreadId: "thr_root",
      completedEventSeq: unread.completedEventSeq,
      nodeId: unread.nodeId,
    });
    expect(markNodeRead).toHaveBeenCalledTimes(1);

    await act(async () => slot.emitRealtime("tree-changed", {}));
    await act(() => vi.advanceTimersByTimeAsync(750));
    expect(markNodeRead).toHaveBeenCalledTimes(1);
  });

  it("starts the viewing opportunity while a Node runs and marks it immediately on completion", async () => {
    vi.useFakeTimers();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const running = node("node_running", {
      completedAt: null,
      completedEventSeq: null,
      label: "Visible running work",
      readAt: null,
      terminalStatus: null,
    });
    const completed = {
      ...running,
      completedAt: 2_000,
      completedEventSeq: 3,
      terminalStatus: "completed" as const,
    };
    let nodes = [running];
    const markNodeRead = vi.fn(() => ({
      node: { ...completed, readAt: 10 },
    }));
    const slot = renderSlot(
      treePanel,
      {
        ...BASE_PROPS,
        experimental_activeConversationThreadId: running.owningThreadId,
        experimental_selectedConversationNodeId: running.nodeId,
      },
      {
        rpc: {
          listNodes: () => treeResult(nodes),
          markNodeRead,
        },
      },
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(() => vi.advanceTimersByTimeAsync(750));
    expect(markNodeRead).not.toHaveBeenCalled();

    nodes = [completed];
    await act(async () => slot.emitRealtime("tree-changed", {}));
    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(markNodeRead).toHaveBeenCalledWith({
      activeThreadId: "thr_root",
      completedEventSeq: completed.completedEventSeq,
      nodeId: completed.nodeId,
    });
  });

  it("restarts the viewing opportunity after the window loses focus", async () => {
    vi.useFakeTimers();
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const unread = node("node_unread", {
      label: "Foreground only",
      readAt: null,
    });
    const markNodeRead = vi.fn(() => ({
      node: { ...unread, readAt: 10 },
    }));
    renderSlot(
      treePanel,
      {
        ...BASE_PROPS,
        experimental_activeConversationThreadId: unread.owningThreadId,
        experimental_selectedConversationNodeId: unread.nodeId,
      },
      {
        rpc: {
          listNodes: () => treeResult([unread]),
          markNodeRead,
        },
      },
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(() => vi.advanceTimersByTimeAsync(500));
    hasFocus.mockReturnValue(false);
    await act(() => globalThis.dispatchEvent(new Event("blur")));
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(markNodeRead).not.toHaveBeenCalled();

    hasFocus.mockReturnValue(true);
    await act(() => globalThis.dispatchEvent(new Event("focus")));
    await act(() => vi.advanceTimersByTimeAsync(749));
    expect(markNodeRead).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(markNodeRead).toHaveBeenCalledTimes(1);
  });

  it("does not mark a Node while the center conversation is covered", async () => {
    vi.useFakeTimers();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const unread = node("node_unread", {
      label: "Covered conversation",
      readAt: null,
    });
    const markNodeRead = vi.fn(() => ({
      node: { ...unread, readAt: 10 },
    }));
    const focusView = {
      available: true,
      isActive: true,
      setActive: vi.fn(),
    };
    const slot = renderSlot(
      treePanel,
      {
        ...BASE_PROPS,
        experimental_activeConversationThreadId: unread.owningThreadId,
        experimental_focusView: focusView,
        experimental_selectedConversationNodeId: unread.nodeId,
      },
      { rpc: { listNodes: () => treeResult([unread]), markNodeRead } },
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(markNodeRead).not.toHaveBeenCalled();

    const TreePanelComponent = treePanel.component;
    slot.rerender(
      <TreePanelComponent
        {...BASE_PROPS}
        experimental_activeConversationThreadId={unread.owningThreadId}
        experimental_focusView={{ ...focusView, isActive: false }}
        experimental_selectedConversationNodeId={unread.nodeId}
        isCompactViewport
      />,
    );
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(markNodeRead).not.toHaveBeenCalled();

    slot.rerender(
      <TreePanelComponent
        {...BASE_PROPS}
        experimental_activeConversationThreadId={unread.owningThreadId}
        experimental_focusView={{ ...focusView, isActive: false }}
        experimental_selectedConversationNodeId={unread.nodeId}
      />,
    );
    await act(() => vi.advanceTimersByTimeAsync(750));
    expect(markNodeRead).toHaveBeenCalledTimes(1);
  });

  it("renders sibling nodes, retains token diagnostics, and selects the exact ancestor projection", async () => {
    const slot = renderTree();
    const tree = await screen.findByRole("tree", { name: "Conversation tree" });
    expect(tree).toBeDefined();
    expect(await screen.findAllByRole("treeitem")).toHaveLength(3);
    const left = screen.getByRole("treeitem", { name: /left branch/i });
    expect(left.getAttribute("aria-level")).toBe("2");
    expect(left.getAttribute("aria-selected")).toBe("false");
    expect(screen.getAllByText("Cache hit")).toHaveLength(3);
    expect(
      screen.getAllByLabelText("Cached input tokens: 1,200 tokens"),
    ).toHaveLength(3);
    expect(
      screen.getAllByLabelText("Uncached input tokens: 30 tokens"),
    ).toHaveLength(3);

    fireEvent.click(left);
    expect(slot.navigateCalls).toContainEqual({
      method: "experimental_selectThreadConversation",
      selection: {
        rootThreadId: "thr_root",
        selectedNodeId: "thr_left",
        activeThreadId: "thr_left",
        segments: [
          { threadId: "thr_root", throughSequence: 3 },
          { threadId: "thr_left", throughSequence: 3 },
        ],
      },
    });

    const root = screen.getByRole("treeitem", { name: /root decision/i });
    fireEvent.contextMenu(root);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Token diagnostics" }),
    );
    const diagnostics = await screen.findByRole("alertdialog");
    expect(diagnostics.textContent).toContain("tree_session_1");
    expect(diagnostics.textContent).toContain("1,200 tokens");
    expect(diagnostics.textContent).toContain("30 tokens");
  });

  it("folds ancestors and descendants independently without changing product selection", async () => {
    const root = node("thr_root", { label: "Root decision" });
    const branch = node("thr_branch", {
      createdAt: 2,
      label: "Branch decision",
      parentNodeId: root.nodeId,
      sourceThreadId: root.owningThreadId,
    });
    const leaf = node("thr_leaf", {
      createdAt: 3,
      label: "Leaf decision",
      parentNodeId: branch.nodeId,
      sourceThreadId: branch.owningThreadId,
    });
    const sibling = node("thr_sibling", {
      createdAt: 4,
      label: "Sibling decision",
      parentNodeId: root.nodeId,
      sourceThreadId: root.owningThreadId,
    });
    const slot = renderSlot(treePanel, BASE_PROPS, {
      rpc: {
        listNodes: () => treeResult([root, branch, leaf, sibling]),
      },
    });

    const branchItem = await screen.findByRole("treeitem", {
      name: /branch decision/i,
    });
    const branchCard = branchItem.closest<HTMLElement>("[data-chat-tree-node]");
    if (branchCard === null) throw new Error("Branch card was not rendered");

    expect(
      within(
        screen
          .getByRole("treeitem", { name: /root decision/i })
          .closest("[data-chat-tree-node]")!,
      ).queryByRole("button", { name: "Collapse ancestors" }),
    ).toBeNull();
    fireEvent.click(
      within(branchCard).getByRole("button", { name: "Collapse ancestors" }),
    );

    expect(
      screen.queryByRole("treeitem", { name: /root decision/i }),
    ).toBeNull();
    expect(
      screen.queryByRole("treeitem", { name: /sibling decision/i }),
    ).toBeNull();
    expect(
      screen.getByRole("treeitem", { name: /branch decision/i }),
    ).toBeDefined();
    expect(
      screen.getByRole("treeitem", { name: /leaf decision/i }),
    ).toBeDefined();
    expect(slot.navigateCalls).toHaveLength(0);

    const foldedBranchCard = screen
      .getByRole("treeitem", { name: /branch decision/i })
      .closest<HTMLElement>("[data-chat-tree-node]");
    if (foldedBranchCard === null)
      throw new Error("Folded branch card was not rendered");
    const showAncestors = within(foldedBranchCard).getByRole("button", {
      name: "Show ancestors",
    });
    expect(showAncestors.getAttribute("aria-expanded")).toBe("false");
    expect(showAncestors.className).toContain("bg-timeline-accent");

    fireEvent.click(
      within(foldedBranchCard).getByRole("button", {
        name: "Collapse descendants",
      }),
    );
    expect(
      screen.queryByRole("treeitem", { name: /leaf decision/i }),
    ).toBeNull();
    expect(
      within(foldedBranchCard).getByRole("button", {
        name: "Show descendants",
      }).className,
    ).toContain("bg-timeline-accent");

    fireEvent.click(showAncestors);
    expect(
      screen.getByRole("treeitem", { name: /root decision/i }),
    ).toBeDefined();
    expect(
      screen.getByRole("treeitem", { name: /sibling decision/i }),
    ).toBeDefined();
    expect(
      screen.queryByRole("treeitem", { name: /leaf decision/i }),
    ).toBeNull();

    const restoredBranchCard = screen
      .getByRole("treeitem", { name: /branch decision/i })
      .closest<HTMLElement>("[data-chat-tree-node]");
    if (restoredBranchCard === null)
      throw new Error("Restored branch card was not rendered");
    fireEvent.click(
      within(restoredBranchCard).getByRole("button", {
        name: "Show descendants",
      }),
    );
    expect(
      screen.getByRole("treeitem", { name: /leaf decision/i }),
    ).toBeDefined();
    expect(slot.navigateCalls).toHaveLength(0);
  });

  it("shows switching feedback only after 500ms without adding a flow row", async () => {
    const slowSelection = deferred<void>();
    const selectThreadConversation = vi
      .fn<() => Promise<void>>()
      .mockResolvedValueOnce()
      .mockReturnValueOnce(slowSelection.promise);
    renderSlot(treePanel, BASE_PROPS, {
      selectThreadConversation,
      rpc: {
        listNodes: () =>
          treeResult([
            node("thr_root", { label: "Root decision" }),
            node("thr_fast", {
              label: "Fast branch",
              parentNodeId: "thr_root",
            }),
            node("thr_slow", {
              label: "Slow branch",
              parentNodeId: "thr_root",
            }),
          ]),
      },
    });

    await screen.findByRole("treeitem", { name: /fast branch/i });
    vi.useFakeTimers();

    fireEvent.click(screen.getByRole("treeitem", { name: /fast branch/i }));
    await act(async () => undefined);
    act(() => vi.advanceTimersByTime(500));
    expect(screen.queryByText("Switching node…")).toBeNull();

    const viewport = document.querySelector("[data-tree-canvas-viewport]");
    fireEvent.click(screen.getByRole("treeitem", { name: /slow branch/i }));
    act(() => vi.advanceTimersByTime(499));
    expect(screen.queryByText("Switching node…")).toBeNull();
    act(() => vi.advanceTimersByTime(1));

    const status = screen.getByRole("status");
    expect(status.textContent).toBe("Switching node…");
    expect(status.className).toContain("absolute");
    expect(status.querySelector('[data-icon="Spinner"]')).not.toBeNull();
    expect(document.querySelector("[data-tree-canvas-viewport]")).toBe(
      viewport,
    );

    await act(async () => {
      slowSelection.resolve();
      await slowSelection.promise;
    });
    expect(screen.queryByText("Switching node…")).toBeNull();
  });

  it("lets only the latest selection generation display or clear switching feedback", async () => {
    const firstSelection = deferred<void>();
    const secondSelection = deferred<void>();
    const selectThreadConversation = vi
      .fn<() => Promise<void>>()
      .mockReturnValueOnce(firstSelection.promise)
      .mockReturnValueOnce(secondSelection.promise);
    renderSlot(treePanel, BASE_PROPS, {
      selectThreadConversation,
      rpc: {
        listNodes: () =>
          treeResult([
            node("thr_root", { label: "Root decision" }),
            node("thr_first", {
              label: "First branch",
              parentNodeId: "thr_root",
            }),
            node("thr_second", {
              label: "Second branch",
              parentNodeId: "thr_root",
            }),
          ]),
      },
    });

    await screen.findByRole("treeitem", { name: /first branch/i });
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("treeitem", { name: /first branch/i }));
    act(() => vi.advanceTimersByTime(400));
    fireEvent.click(screen.getByRole("treeitem", { name: /second branch/i }));
    act(() => vi.advanceTimersByTime(100));
    expect(screen.queryByText("Switching node…")).toBeNull();
    act(() => vi.advanceTimersByTime(400));

    const status = screen.getByRole("status");
    expect(status.dataset.chatTreeNodeId).toBe("thr_second");

    await act(async () => {
      firstSelection.resolve();
      await firstSelection.promise;
    });
    expect(screen.getByRole("status").dataset.chatTreeNodeId).toBe(
      "thr_second",
    );

    await act(async () => {
      secondSelection.resolve();
      await secondSelection.promise;
    });
    expect(screen.queryByText("Switching node…")).toBeNull();
  });

  it("retains the committed node when a target conversation cannot be read and retries that exact target", async () => {
    const root = node("thr_root", { label: "Root decision" });
    const unavailable = node("thr_offline", {
      parentNodeId: root.nodeId,
      sourceThreadId: root.owningThreadId,
      label: "Offline branch",
    });
    const selectThreadConversation = vi.fn(async () => {
      throw new Error("Host disconnected");
    });
    renderSlot(treePanel, BASE_PROPS, {
      selectThreadConversation,
      rpc: {
        listNodes: () =>
          treeResult([root, unavailable], {
            projections: [projection("thr_root"), projection("thr_offline")],
          }),
        saveNodeMetadata: () => ({ node: root }),
        forkNode: () => ({
          parentNodeId: root.nodeId,
          threadId: "thr_created",
        }),
      },
    });

    const rootItem = await screen.findByRole("treeitem", {
      name: /root decision/i,
    });
    const offlineItem = screen.getByRole("treeitem", {
      name: /offline branch/i,
    });
    fireEvent.click(offlineItem);

    const notice = await screen.findByRole("alert");
    expect(notice.textContent).toContain("Offline branch");
    expect(notice.textContent).toContain("Host disconnected");
    expect(rootItem.getAttribute("aria-selected")).toBe("true");
    expect(offlineItem.getAttribute("aria-selected")).toBe("false");
    expect(selectThreadConversation).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Retry tree" }));
    await waitFor(() => {
      expect(selectThreadConversation).toHaveBeenCalledTimes(2);
    });
  });

  it("uses the App-owned selected Node after the fixed panel remounts", async () => {
    const root = node("node_root", { label: "Root decision" });
    const branch = node("node_branch", {
      parentNodeId: root.nodeId,
      owningThreadId: "thr_branch",
      timelineThreadId: "thr_branch",
      label: "Recovered branch",
    });
    renderSlot(
      treePanel,
      {
        ...BASE_PROPS,
        experimental_selectedConversationNodeId: branch.nodeId,
      },
      {
        rpc: {
          listNodes: () => treeResult([root, branch]),
          saveNodeMetadata: () => ({ node: root }),
          forkNode: () => ({
            parentNodeId: root.nodeId,
            threadId: "thr_created",
          }),
        },
      },
    );

    expect(
      (
        await screen.findByRole("treeitem", { name: /recovered branch/i })
      ).getAttribute("aria-selected"),
    ).toBe("true");
    expect(
      screen
        .getByRole("treeitem", { name: /root decision/i })
        .getAttribute("aria-selected"),
    ).toBe("false");
  });

  it("formally selects the current execution path tip instead of drawing a local selection", async () => {
    const first = node("node_first", {
      acceptedEventSeq: 2,
      completedEventSeq: 3,
      label: "First conversation point",
      localNodeOrder: 1,
      owningThreadId: "thr_root",
      timelineThreadId: "thr_root",
    });
    const latest = node("node_latest", {
      acceptedEventSeq: 5,
      completedEventSeq: 6,
      label: "Current conversation point",
      localNodeOrder: 2,
      owningThreadId: "thr_root",
      parentNodeId: first.nodeId,
      timelineThreadId: "thr_root",
    });
    const propsWithoutNodeSelection = {
      threadId: "thr_root",
      projectId: "proj_tree",
      isCompactViewport: false,
      experimental_activeConversationThreadId: "thr_root",
    };
    const slot = renderSlot(treePanel, propsWithoutNodeSelection, {
      rpc: { listNodes: () => treeResult([first, latest]) },
    });

    await screen.findByRole("treeitem", {
      name: /current conversation point/i,
    });
    expect(
      screen
        .getByRole("treeitem", { name: /first conversation point/i })
        .getAttribute("aria-selected"),
    ).toBe("false");
    expect(
      screen
        .getByRole("treeitem", { name: /current conversation point/i })
        .getAttribute("aria-selected"),
    ).toBe("false");
    await waitFor(() =>
      expect(slot.navigateCalls).toContainEqual({
        method: "experimental_selectThreadConversation",
        selection: expect.objectContaining({
          activeThreadId: "thr_root",
          selectedNodeId: latest.nodeId,
        }),
      }),
    );

    const TreePanelComponent = treePanel.component;
    slot.rerender(
      <TreePanelComponent
        {...propsWithoutNodeSelection}
        experimental_selectedConversationNodeId={latest.nodeId}
      />,
    );
    await waitFor(() =>
      expect(
        screen
          .getByRole("treeitem", { name: /current conversation point/i })
          .getAttribute("aria-selected"),
      ).toBe("true"),
    );
  });

  it("advances a historical selection to its first accepted hidden-branch Node", async () => {
    const historical = node("node_historical", {
      label: "Historical decision",
      localNodeOrder: 1,
      owningThreadId: "thr_root",
      timelineThreadId: "thr_root",
    });
    const branch = node("node_branch", {
      parentNodeId: historical.nodeId,
      owningThreadId: "thr_hidden_branch",
      timelineThreadId: "thr_hidden_branch",
      label: "Accepted branch decision",
      localNodeOrder: 2,
      createdAt: 2,
      updatedAt: 2,
    });
    const slot = renderSlot(
      treePanel,
      {
        ...BASE_PROPS,
        experimental_selectedConversationNodeId: historical.nodeId,
        experimental_activeConversationThreadId: branch.owningThreadId,
      },
      {
        rpc: {
          listNodes: () => treeResult([historical, branch]),
          saveNodeMetadata: () => ({ node: historical }),
          forkNode: () => ({
            parentNodeId: historical.nodeId,
            threadId: branch.owningThreadId,
          }),
        },
      },
    );

    await waitFor(() =>
      expect(slot.navigateCalls).toContainEqual({
        method: "experimental_selectThreadConversation",
        selection: {
          rootThreadId: "thr_root",
          selectedNodeId: branch.nodeId,
          activeThreadId: branch.owningThreadId,
          segments: [
            { threadId: "thr_root", throughSequence: 3 },
            { threadId: branch.owningThreadId, throughSequence: 3 },
          ],
        },
      }),
    );
    expect(
      screen
        .getByRole("treeitem", { name: /accepted branch decision/i })
        .getAttribute("aria-selected"),
    ).toBe("false");

    const TreePanelComponent = treePanel.component;
    slot.rerender(
      <TreePanelComponent
        {...BASE_PROPS}
        experimental_activeConversationThreadId={branch.owningThreadId}
        experimental_selectedConversationNodeId={branch.nodeId}
      />,
    );
    expect(
      screen
        .getByRole("treeitem", { name: /accepted branch decision/i })
        .getAttribute("aria-selected"),
    ).toBe("true");
  });

  it("advances a current leaf to its newly accepted same-thread child", async () => {
    const root = node("node_root", {
      label: "Current leaf",
      localNodeOrder: 1,
      owningThreadId: "thr_root",
      timelineThreadId: "thr_root",
    });
    const child = node("node_child", {
      acceptedEventSeq: 4,
      completedEventSeq: 5,
      label: "New sequential child",
      localNodeOrder: 2,
      owningThreadId: "thr_root",
      parentNodeId: root.nodeId,
      timelineThreadId: "thr_root",
    });
    let nodes = [root];
    const slot = renderSlot(
      treePanel,
      {
        ...BASE_PROPS,
        experimental_activeConversationThreadId: "thr_root",
        experimental_selectedConversationNodeId: root.nodeId,
      },
      {
        rpc: {
          listNodes: () => treeResult(nodes),
        },
      },
    );
    await screen.findByRole("treeitem", { name: /current leaf/i });

    nodes = [root, child];
    await slot.emitRealtime("tree-changed", {});

    await waitFor(() =>
      expect(slot.navigateCalls).toContainEqual({
        method: "experimental_selectThreadConversation",
        selection: expect.objectContaining({
          activeThreadId: "thr_root",
          selectedNodeId: child.nodeId,
        }),
      }),
    );
    expect(
      screen
        .getByRole("treeitem", { name: /new sequential child/i })
        .getAttribute("aria-selected"),
    ).toBe("false");
    const TreePanelComponent = treePanel.component;
    slot.rerender(
      <TreePanelComponent
        {...BASE_PROPS}
        experimental_activeConversationThreadId="thr_root"
        experimental_selectedConversationNodeId={child.nodeId}
      />,
    );
    expect(
      screen
        .getByRole("treeitem", { name: /new sequential child/i })
        .getAttribute("aria-selected"),
    ).toBe("true");
  });

  it("does not jump from a manually selected parent to an existing same-thread child", async () => {
    const root = node("node_root", {
      label: "Selected parent",
      localNodeOrder: 1,
      owningThreadId: "thr_root",
      timelineThreadId: "thr_root",
    });
    const child = node("node_child", {
      label: "Existing sequential child",
      localNodeOrder: 2,
      owningThreadId: "thr_root",
      parentNodeId: root.nodeId,
      timelineThreadId: "thr_root",
    });
    const slot = renderSlot(
      treePanel,
      {
        ...BASE_PROPS,
        experimental_activeConversationThreadId: "thr_root",
        experimental_selectedConversationNodeId: root.nodeId,
      },
      { rpc: { listNodes: () => treeResult([root, child]) } },
    );

    await screen.findByRole("treeitem", {
      name: /existing sequential child/i,
    });
    expect(
      screen
        .getByRole("treeitem", { name: /selected parent/i })
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(
      slot.navigateCalls.filter(
        (call) => call.method === "experimental_selectThreadConversation",
      ),
    ).toHaveLength(0);
  });

  it("does not let a late child refresh steal a newer App-owned selection", async () => {
    const root = node("node_root", {
      label: "Original parent",
      localNodeOrder: 1,
      owningThreadId: "thr_root",
      timelineThreadId: "thr_root",
    });
    const sibling = node("node_sibling", {
      label: "New user selection",
      localNodeOrder: 1,
      owningThreadId: "thr_sibling",
      parentNodeId: root.nodeId,
      timelineThreadId: "thr_sibling",
    });
    const child = node("node_child", {
      label: "Late accepted child",
      localNodeOrder: 2,
      owningThreadId: "thr_root",
      parentNodeId: root.nodeId,
      timelineThreadId: "thr_root",
    });
    const late = deferred<ReturnType<typeof treeResult>>();
    const listNodes = vi
      .fn()
      .mockReturnValueOnce(treeResult([root, sibling]))
      .mockReturnValueOnce(late.promise)
      .mockReturnValue(treeResult([root, sibling, child]));
    const slot = renderSlot(
      treePanel,
      {
        ...BASE_PROPS,
        experimental_activeConversationThreadId: "thr_root",
        experimental_selectedConversationNodeId: root.nodeId,
      },
      { rpc: { listNodes } },
    );
    await screen.findByRole("treeitem", { name: /original parent/i });

    await slot.emitRealtime("tree-changed", {});
    const TreePanelComponent = treePanel.component;
    slot.rerender(
      <TreePanelComponent
        {...BASE_PROPS}
        experimental_activeConversationThreadId="thr_sibling"
        experimental_selectedConversationNodeId={sibling.nodeId}
      />,
    );
    late.resolve(treeResult([root, sibling, child]));
    await screen.findByRole("treeitem", { name: /late accepted child/i });

    await waitFor(() =>
      expect(
        screen
          .getByRole("treeitem", { name: /new user selection/i })
          .getAttribute("aria-selected"),
      ).toBe("true"),
    );
    expect(
      slot.navigateCalls.filter(
        (call) => call.method === "experimental_selectThreadConversation",
      ),
    ).toHaveLength(0);
  });

  it("keeps keyboard tree navigation reversible", async () => {
    renderTree();
    const root = await screen.findByRole("treeitem", {
      name: /root decision/i,
    });
    root.focus();
    fireEvent.keyDown(root, { key: "ArrowLeft" });
    await waitFor(() => {
      expect(
        screen.queryByRole("treeitem", { name: /left branch/i }),
      ).toBeNull();
    });
    expect(document.activeElement).toBe(root);
    fireEvent.keyDown(root, { key: "ArrowRight" });
    expect(
      await screen.findByRole("treeitem", { name: /left branch/i }),
    ).toBeDefined();

    const left = screen.getByRole("treeitem", { name: /left branch/i });
    root.focus();
    fireEvent.keyDown(root, { key: "ArrowDown" });
    expect(document.activeElement).toBe(left);
    fireEvent.keyDown(left, { key: "ArrowUp" });
    expect(document.activeElement).toBe(root);
  });

  it("opens a node once when a double click emits its second click", async () => {
    const slot = renderTree();
    const root = await screen.findByRole("treeitem", {
      name: /root decision/i,
    });

    fireEvent.click(root, { detail: 1 });
    fireEvent.click(root, { detail: 2 });

    expect(
      slot.navigateCalls.filter(
        (call) => call.method === "experimental_selectThreadConversation",
      ),
    ).toHaveLength(1);
  });

  it("keeps Space selection single-shot and opens metadata editing from Enter or F2", async () => {
    const slot = renderTree();
    const root = await screen.findByRole("treeitem", {
      name: /root decision/i,
    });

    fireEvent.keyDown(root, { key: " " });
    expect(
      slot.navigateCalls.filter(
        (call) => call.method === "experimental_selectThreadConversation",
      ),
    ).toHaveLength(1);

    fireEvent.keyDown(root, { key: "Enter" });
    expect(await screen.findByText("Save node details")).toBeDefined();
    expect(
      slot.navigateCalls.filter(
        (call) => call.method === "experimental_selectThreadConversation",
      ),
    ).toHaveLength(1);
    fireEvent.keyDown(screen.getByLabelText("Summary"), { key: "Escape" });
    expect(screen.queryByLabelText("Summary")).toBeNull();

    fireEvent.keyDown(root, { key: "F2" });
    expect(await screen.findByText("Save node details")).toBeDefined();
  });

  it("opens the localized Edit item from the keyboard context menu", async () => {
    const renderContextMenu = async (
      appLocale: "en" | "zh-Hans",
      label: string,
    ) => {
      renderTree({ appLocale });
      const root = await screen.findByRole("treeitem", {
        name: /root decision/i,
      });
      fireEvent.keyDown(root, { key: "F10", shiftKey: true });
      expect(
        await screen.findByRole("menuitem", { name: label }),
      ).toBeDefined();
      cleanup();
    };

    await renderContextMenu("en", "Edit");
    await renderContextMenu("zh-Hans", "编辑");
  });

  it("confirms a Node delete, selects its retained parent, and exposes its scope", async () => {
    const root = node("thr_root", { label: "Retained parent" });
    const suffix = node("thr_suffix", {
      label: "Deleted suffix",
      parentNodeId: root.nodeId,
      owningThreadId: root.owningThreadId,
      timelineThreadId: root.timelineThreadId,
      acceptedEventSeq: 4,
      completedEventSeq: 5,
      localNodeOrder: 4,
    });
    const deleteNode = vi.fn(() => ({
      deletedNodeIds: [suffix.nodeId],
      deletedThreadIds: [],
      operation: {
        operationId: "delete_1",
        pendingThreadIds: [],
        retainedParentNodeId: root.nodeId,
        state: "completed" as const,
      },
      selection: {
        rootThreadId: root.treeRootThreadId,
        selectedNodeId: root.nodeId,
        activeThreadId: root.owningThreadId,
        segments: [{ threadId: root.timelineThreadId, throughSequence: 3 }],
        experimental_branchOnSend: {
          pluginId: "chat-tree",
          method: "forkNode",
          parentNodeId: root.nodeId,
          sourceSeqEnd: 3,
        },
      },
    }));
    const slot = renderSlot(treePanel, BASE_PROPS, {
      rpc: {
        listNodes: () => treeResult([root, suffix]),
        deleteNode,
        forkNode: () => ({
          parentNodeId: root.nodeId,
          threadId: "thr_created",
        }),
        saveNodeMetadata: () => ({ node: root }),
      },
    });

    const suffixItem = await screen.findByRole("treeitem", {
      name: /deleted suffix/i,
    });
    fireEvent.contextMenu(suffixItem);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(
      within(dialog).getByText(/Associated memory and references are removed/),
    ).toBeDefined();
    expect(
      within(dialog).getByRole("button", { name: "Cancel" }),
    ).toBeDefined();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete node" }),
    );

    await waitFor(() => {
      expect(deleteNode).toHaveBeenCalledWith({
        activeThreadId: "thr_root",
        nodeId: suffix.nodeId,
      });
    });
    expect(slot.navigateCalls).toContainEqual({
      method: "experimental_selectThreadConversation",
      selection: expect.objectContaining({ selectedNodeId: root.nodeId }),
      options: {
        experimental_removedMentionItemIds: [`tree-nodes:${suffix.nodeId}`],
      },
    });
  });

  it("shows a durable cleanup retry after a deleted branch cannot be acknowledged", async () => {
    const root = node("thr_root", { label: "Retained parent" });
    const retryDeleteNode = vi.fn(() => ({
      operation: {
        operationId: "delete_1",
        pendingThreadIds: [],
        retainedParentNodeId: root.nodeId,
        state: "completed" as const,
      },
    }));
    renderSlot(treePanel, BASE_PROPS, {
      rpc: {
        listNodes: () =>
          treeResult([root], {
            deleteOperations: [
              {
                operationId: "delete_1",
                pendingThreadIds: ["thr_deleted"],
                retainedParentNodeId: root.nodeId,
                state: "cleanup-failed",
              },
            ],
          }),
        forkNode: () => ({
          parentNodeId: root.nodeId,
          threadId: "thr_created",
        }),
        retryDeleteNode,
        saveNodeMetadata: () => ({ node: root }),
      },
    });

    expect(
      await screen.findByText(
        "The Tree changed, but a deleted branch still needs Server cleanup.",
      ),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Retry cleanup" }));
    await waitFor(() => {
      expect(retryDeleteNode).toHaveBeenCalledWith({
        activeThreadId: "thr_root",
        operationId: "delete_1",
      });
    });
  });

  it("moves from the initial loading state to an explicit empty tree", async () => {
    const result = deferred<ReturnType<typeof treeResult>>();
    renderSlot(treePanel, BASE_PROPS, {
      rpc: {
        listNodes: () => result.promise,
        saveNodeMetadata: () => ({ node: node("thr_root") }),
        forkNode: () => ({ parentNodeId: "thr_root", threadId: "thr_created" }),
      },
    });

    expect((await screen.findByRole("status")).textContent).toContain(
      "Loading conversation tree",
    );
    result.resolve(treeResult([]));
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain(
        "No conversation tree is available for this thread.",
      );
    });
  });

  it("surfaces disconnected and truncated projections without hiding the tree", async () => {
    const root = node("thr_root", { label: "Root decision" });
    renderSlot(treePanel, BASE_PROPS, {
      rpc: {
        listNodes: () =>
          treeResult([root], {
            projections: [
              {
                ...projection(root.owningThreadId),
                runtimeDisplayStatus: "host-reconnecting",
              },
            ],
            truncated: true,
          }),
        saveNodeMetadata: () => ({ node: root }),
        forkNode: () => ({
          parentNodeId: root.nodeId,
          threadId: "thr_created",
        }),
      },
    });

    await screen.findByRole("treeitem", { name: /root decision/i });
    expect(
      screen.getByText(
        "One or more Tree Nodes are waiting for their Host to reconnect.",
      ),
    ).toBeDefined();
    expect(
      screen.getByText(
        "This tree is incomplete because it reached the 200-node display limit.",
      ),
    ).toBeDefined();
  });

  it("shows a specific failed request and retries the same current Thread", async () => {
    const listNodes = vi
      .fn()
      .mockRejectedValueOnce(new Error("Host connection was refused"))
      .mockResolvedValueOnce(
        treeResult([node("thr_root", { label: "Recovered root" })]),
      );
    const slot = renderSlot(treePanel, BASE_PROPS, {
      rpc: {
        listNodes,
        saveNodeMetadata: () => ({ node: node("thr_root") }),
        forkNode: () => ({ parentNodeId: "thr_root", threadId: "thr_root" }),
      },
    });
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Host connection was refused",
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry tree" }));
    await screen.findByRole("treeitem", { name: /recovered root/i });
    expect(listNodes).toHaveBeenCalledTimes(2);
    expect(slot.rpcCalls.at(-1)).toEqual({
      method: "listNodes",
      input: { activeThreadId: "thr_root" },
    });
  });

  it("does not let a stale response from a previous Thread or Project replace the new panel", async () => {
    const first = deferred<ReturnType<typeof treeResult>>();
    const second = deferred<ReturnType<typeof treeResult>>();
    const listNodes = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const slot = renderSlot(treePanel, BASE_PROPS, {
      rpc: {
        listNodes,
        saveNodeMetadata: () => ({ node: node("thr_new") }),
        forkNode: () => ({ parentNodeId: "thr_new", threadId: "thr_new" }),
      },
    });
    await waitFor(() => expect(listNodes).toHaveBeenCalledTimes(1));
    const TreePanelComponent = treePanel.component;
    slot.rerender(
      <TreePanelComponent
        threadId="thr_new"
        projectId="proj_other"
        isCompactViewport={false}
      />,
    );
    await waitFor(() => expect(listNodes).toHaveBeenCalledTimes(2));
    second.resolve(treeResult([node("thr_new", { label: "New tree" })]));
    await screen.findByRole("treeitem", { name: /new tree/i });
    first.resolve(treeResult([node("thr_root", { label: "Old tree" })]));
    await waitFor(() => {
      expect(screen.queryByRole("treeitem", { name: /old tree/i })).toBeNull();
    });
  });

  it("keeps loaded data visible but marks it stale when a later refresh fails", async () => {
    const root = node("thr_root", { label: "Root decision" });
    let refreshFails = false;
    const slot = renderSlot(treePanel, BASE_PROPS, {
      rpc: {
        listNodes: () =>
          refreshFails
            ? Promise.reject(new Error("temporary outage"))
            : treeResult([root]),
        saveNodeMetadata: () => ({ node: root }),
        forkNode: () => ({
          parentNodeId: root.nodeId,
          threadId: root.owningThreadId,
        }),
      },
    });
    await slot.findByRole("treeitem", { name: /root decision/i });
    refreshFails = true;
    await slot.emitRealtime("tree-changed", {});
    expect((await screen.findByRole("alert")).textContent).toContain(
      "temporary outage",
    );
    expect(
      screen.getByRole("treeitem", { name: /root decision/i }),
    ).toBeDefined();
  });

  it("uses Chinese panel copy from the persisted product locale", async () => {
    renderTree({ appLocale: "zh-Hans" });
    expect(await screen.findByRole("tree", { name: "对话树" })).toBeDefined();
    expect(screen.getAllByText("缓存命中")).toHaveLength(3);
  });
});

describe("Grok test: restore last selected tree node", () => {
  it("reopens the remembered node instead of the latest tip", async () => {
    const root = node("node_root", {
      acceptedEventSeq: 1,
      label: "Greeted the user.",
      owningThreadId: "thr_root",
      timelineThreadId: "thr_root",
    });
    const historical = node("node_hist", {
      acceptedEventSeq: 4,
      label: "Checked X news.",
      owningThreadId: "thr_hist",
      parentNodeId: root.nodeId,
      timelineThreadId: "thr_hist",
    });
    const latest = node("node_latest", {
      acceptedEventSeq: 9,
      label: "Said goodbye.",
      owningThreadId: "thr_root",
      parentNodeId: root.nodeId,
      timelineThreadId: "thr_root",
    });
    writeStoredTreeSelectedNode("proj_tree", "thr_root", historical.nodeId);
    const slot = renderSlot(
      treePanel,
      {
        ...BASE_PROPS,
        experimental_selectedConversationNodeId: undefined,
      },
      {
        rpc: {
          listNodes: () => treeResult([root, historical, latest]),
        },
      },
    );

    await waitFor(() =>
      expect(slot.navigateCalls).toContainEqual({
        method: "experimental_selectThreadConversation",
        selection: expect.objectContaining({
          selectedNodeId: historical.nodeId,
        }),
      }),
    );
    expect(
      slot.navigateCalls.filter(
        (call) =>
          call.method === "experimental_selectThreadConversation" &&
          "selection" in call &&
          call.selection.selectedNodeId === latest.nodeId,
      ),
    ).toHaveLength(0);
  });

  it("hides unpublished replay controls when playback is unavailable", async () => {
    renderTree();
    await screen.findByRole("tree", { name: "Conversation tree" });
    expect(
      screen.queryByRole("button", { name: "Play tree replay" }),
    ).toBeNull();
  });

  it("replays visible nodes and types assistant text from the unpublished tape", async () => {
    const root = node("thr_root", {
      label: "Root decision",
      acceptedAt: 1_000,
      completedAt: 1_400,
    });
    const child = node("thr_left", {
      parentNodeId: "thr_root",
      sourceThreadId: "thr_root",
      label: "Left branch",
      createdAt: 2,
      acceptedAt: 2_000,
      completedAt: 2_400,
    });
    const slot = renderSlot(treePanel, BASE_PROPS, {
      rpc: {
        listNodes: () =>
          treeResult([root, child], {
            projections: [
              { ...projection("thr_root"), title: "Root decision" },
              { ...projection("thr_left"), title: "Left branch" },
            ],
          }),
        playbackAvailability: () => ({ available: true }),
        playbackTape: () => ({
          available: true,
          nodes: [
            {
              assistantText: "ROOT",
              acceptedAt: 1_000,
              acceptedTurnId: "turn_thr_root",
              cachedInputTokens: 99,
              completedAt: 1_400,
              helperInputTokens: 7,
              nodeId: root.nodeId,
              parentNodeId: null,
              uncachedInputTokens: 3,
              userPrompt: "ask root",
            },
            {
              assistantText: "LEFT",
              acceptedAt: 2_000,
              acceptedTurnId: "turn_thr_left",
              cachedInputTokens: 12,
              completedAt: 2_400,
              helperInputTokens: 1,
              nodeId: child.nodeId,
              parentNodeId: root.nodeId,
              uncachedInputTokens: 4,
              userPrompt: "ask left",
            },
          ],
        }),
        saveNodeMetadata: () => ({ node: root }),
        forkNode: () => ({
          parentNodeId: root.nodeId,
          threadId: "thr_created",
        }),
      },
    });
    await screen.findByRole("treeitem", { name: /left branch/i });
    fireEvent.click(screen.getByRole("button", { name: "Replay speed 4x" }));
    fireEvent.click(screen.getByRole("button", { name: "Play tree replay" }));
    await waitFor(() => {
      expect(
        screen.queryByRole("treeitem", { name: /left branch/i }),
      ).toBeNull();
    });
    await waitFor(
      () => {
        expect(
          screen.getByRole("treeitem", { name: /root decision/i }),
        ).toBeDefined();
      },
      { timeout: 8_000 },
    );
    expect(screen.queryByText(/^\d+:\d\d:\d\d$/)).toBeNull();
    expect(screen.getByText(/^0:0\d$/)).toBeDefined();
    expect(screen.queryByLabelText("Replay caption")).toBeNull();
    expect(slot.navigateCalls).toContainEqual(
      expect.objectContaining({ method: "experimental_setTreePlayback" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Stop tree replay" }));
    expect(
      screen.getByRole("treeitem", { name: /left branch/i }),
    ).toBeDefined();
  });

  it("does not keep a replay tape from another Logical Tree", async () => {
    const root = node("thr_root", {
      label: "Root decision",
      acceptedAt: 1_000,
      completedAt: 1_400,
    });
    const child = node("thr_left", {
      parentNodeId: "thr_root",
      sourceThreadId: "thr_root",
      label: "Left branch",
      createdAt: 2,
      acceptedAt: 2_000,
      completedAt: 2_400,
    });
    renderSlot(treePanel, BASE_PROPS, {
      rpc: {
        listNodes: () => treeResult([root, child]),
        playbackAvailability: () => ({ available: true }),
        playbackTape: () => ({
          available: true,
          nodes: [
            {
              assistantText: "ROOT",
              acceptedAt: 1_000,
              acceptedTurnId: "turn_thr_root",
              cachedInputTokens: 99,
              completedAt: 1_400,
              helperInputTokens: 7,
              nodeId: root.nodeId,
              parentNodeId: null,
              uncachedInputTokens: 3,
              userPrompt: "ask root",
            },
          ],
        }),
      },
    });
    await screen.findByRole("treeitem", { name: /left branch/i });
    fireEvent.click(screen.getByRole("button", { name: "Play tree replay" }));
    await waitFor(() => {
      expect(
        screen.queryByRole("treeitem", { name: /left branch/i }),
      ).toBeNull();
    });
    cleanup();

    const otherRoot = node("thr_other", {
      label: "Other root",
      logicalTreeId: "tree_session_other",
      treeRootThreadId: "thr_other",
    });
    const otherChild = node("thr_other_child", {
      parentNodeId: "thr_other",
      logicalTreeId: "tree_session_other",
      treeRootThreadId: "thr_other",
      label: "Other child",
    });
    renderSlot(
      treePanel,
      {
        ...BASE_PROPS,
        threadId: "thr_other",
        experimental_activeConversationThreadId: "thr_other",
        experimental_selectedConversationNodeId: "thr_other",
      },
      {
        rpc: {
          listNodes: () => treeResult([otherRoot, otherChild]),
          playbackAvailability: () => ({ available: true }),
        },
      },
    );

    expect(
      await screen.findByRole("treeitem", { name: /other root/i }),
    ).toBeDefined();
    expect(
      screen.getByRole("treeitem", { name: /other child/i }),
    ).toBeDefined();
  });
});
