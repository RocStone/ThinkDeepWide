// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type {
  TreeNodeDiagnostic,
  TreeNodeMetadata,
  TreeTurnUsageProjection,
  TreeUsageProjection,
} from "./rpc.js";

import * as filmDirector from "./film-director.js";
import { emptyPlaybackSnapshot } from "./playback.js";

const mocks = vi.hoisted(() => ({
  call: vi.fn(),
  composer: {
    experimental_selectedConversationNodeId: "node_1",
    scope: { kind: "thread", threadId: "thr_root" },
  },
  settings: { values: undefined as { hideDiagnostics?: boolean } | undefined },
}));

vi.mock("@get-bb/plugin-sdk/app", () => ({
  useComposerView: () => mocks.composer,
  useRealtime: () => undefined,
  useRpc: () => ({ call: mocks.call }),
  useSettings: () => mocks.settings,
}));

import {
  SelectedNodeUsageBanner,
  TreeCacheSummary,
} from "./SelectedNodeUsageBanner.js";

const diagnostic: TreeNodeDiagnostic = {
  logicalTreeId: "tree_1",
  nodeId: "node_1",
  bbThreadId: "thr_root",
  executionThreadId: "exec_1",
  acceptedTurnId: "turn_1",
  acceptedRequestId: "request_1",
  backendSession: { state: "established", value: "session_1" },
  promptCache: {
    group: { state: "unavailable" },
    key: { state: "unavailable" },
  },
  mainTurnUsage: {
    state: "available",
    completedTurnCount: 1,
    cachedInputTokens: 1_200,
    uncachedInputTokens: 30,
    inputTokens: 1_230,
    outputTokens: 12,
    totalTokens: 1_242,
    turnId: "turn_1",
    model: "gpt-5.6",
  },
  helpers: [
    {
      kind: "quick-summary",
      state: "succeeded",
      model: "gpt-5.6-luna",
      usage: {
        cachedInputTokens: 3,
        inputTokens: 8,
        outputTokens: 2,
        totalTokens: 10,
      },
    },
    {
      kind: "final-enrichment",
      state: "succeeded",
      model: "gpt-5.6-luna",
      usage: {
        cachedInputTokens: 1,
        inputTokens: 4,
        outputTokens: 3,
        totalTokens: 7,
      },
    },
  ],
};

function response({
  diagnosticsAvailable = true,
  diagnostics,
  nodes,
  sealedThreadIds = [],
  turnUsages,
}: {
  diagnosticsAvailable?: boolean;
  diagnostics?: readonly TreeNodeDiagnostic[];
  nodes?: readonly TreeNodeMetadata[];
  sealedThreadIds?: readonly string[];
  turnUsages?: readonly TreeTurnUsageProjection[];
} = {}) {
  const resolvedNodes = nodes ?? [
    node({
      acceptedEventSeq: 1,
      localNodeOrder: 1,
      nodeId: "node_1",
      summaryFallback: "Selected answer",
    }),
  ];
  return {
    diagnosticsAvailable,
    logicalTreeId: "tree_1",
    nodes: resolvedNodes,
    projections: [],
    turnUsages:
      turnUsages ??
      resolvedNodes.map((entry) => turnUsage(entry, diagnostic.mainTurnUsage)),
    diagnostics: diagnostics ?? [],
    forkOperations: [],
    deleteOperations: [],
    sealedThreadIds,
    truncated: false,
    viewport: null,
  };
}

function turnUsage(
  entry: TreeNodeMetadata,
  usage: TreeUsageProjection,
): TreeTurnUsageProjection {
  return {
    threadId: entry.owningThreadId,
    turnId: entry.acceptedTurnId,
    usage,
  };
}

function node({
  acceptedEventSeq,
  localNodeOrder,
  nodeId,
  owningThreadId = "thr_root",
  parentNodeId = null,
  summaryFallback = null,
}: {
  acceptedEventSeq: number;
  localNodeOrder: number;
  nodeId: string;
  owningThreadId?: string;
  parentNodeId?: string | null;
  summaryFallback?: string | null;
}): TreeNodeMetadata {
  return {
    nodeId,
    nodeKind: "accepted",
    localNodeOrder,
    logicalTreeId: "tree_1",
    treeRootThreadId: "thr_root",
    parentNodeId,
    owningThreadId,
    timelineThreadId: owningThreadId,
    copiedFromNodeId: null,
    acceptedTurnId: `turn_${nodeId}`,
    acceptedEventSeq,
    acceptedAt: 1_000 + acceptedEventSeq,
    completedAt: 2_000 + acceptedEventSeq,
    completedEventSeq: acceptedEventSeq,
    terminalStatus: "completed",
    readAt: null,
    acceptedRequestId: `request_${nodeId}`,
    acceptedRequestSeq: acceptedEventSeq,
    executionThreadId: `exec_${owningThreadId}`,
    sourceThreadId: null,
    sourceSeqEnd: null,
    label: null,
    conclusion: null,
    quickSummary: null,
    summaryFallback,
    summaryOverride: null,
    quickSummaryState: null,
    quickSummaryModel: null,
    quickSummaryUsage: {
      cachedInputTokens: null,
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
    },
    finalSummary: null,
    finalDetail: null,
    suggestedLabels: [],
    humanLabels: [],
    finalEnrichmentState: null,
    finalEnrichmentModel: null,
    finalEnrichmentUsage: {
      cachedInputTokens: null,
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
    },
    createdAt: 1,
    updatedAt: 1,
  };
}

afterEach(() => {
  cleanup();
  mocks.call.mockReset();
  mocks.composer.experimental_selectedConversationNodeId = "node_1";
  mocks.composer.scope = { kind: "thread", threadId: "thr_root" };
  mocks.settings.values = undefined;
});

describe("SelectedNodeUsageBanner", () => {
  it("uses film snapshot telemetry instead of revealing the stored future result", async () => {
    const film = vi
      .spyOn(filmDirector, "isChatTreeFilmMode")
      .mockReturnValue(true);
    try {
      mocks.call.mockResolvedValue(response());
      const snapshot = emptyPlaybackSnapshot();
      snapshot.visibleNodeIds = ["node_1"];
      snapshot.generatingNodeIds = ["node_1"];
      snapshot.cacheByNodeId.node_1 = {
        cachedInputTokens: 1200,
        uncachedInputTokens: 30,
        helperInputTokens: 0,
      };
      const view = render(
        <SelectedNodeUsageBanner locale="en" filmSnapshot={snapshot} />,
      );
      await screen.findByLabelText("Cache efficiency");
      expect(view.container.textContent).not.toContain("97.6%");
      const completed = {
        ...snapshot,
        generatingNodeIds: [],
        cacheByNodeId: {
          node_1: {
            cachedInputTokens: 50,
            uncachedInputTokens: 50,
            helperInputTokens: 0,
          },
        },
      };
      view.rerender(
        <SelectedNodeUsageBanner locale="en" filmSnapshot={completed} />,
      );
      await screen.findByText("50%");
      expect(view.container.textContent).not.toContain("97.6%");
    } finally {
      film.mockRestore();
    }
  });
  it("reveals exact cache values immediately on entering the rate chip", async () => {
    mocks.call.mockResolvedValue(response());
    render(<SelectedNodeUsageBanner locale="en" />);
    const chip = await screen.findByLabelText(
      /Turn · Cached input tokens: 1,200 tokens/,
    );
    fireEvent.pointerMove(chip, { pointerType: "mouse" });
    await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeNull(), {
      timeout: 150,
    });
    expect(screen.getByRole("tooltip").textContent).toContain("1,200");
    fireEvent.pointerLeave(chip, { pointerType: "mouse" });
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });

  it("keeps production diagnostics hidden even when the old preference enables them", async () => {
    mocks.settings.values = { hideDiagnostics: false };
    mocks.call.mockResolvedValue(
      response({ diagnosticsAvailable: false, diagnostics: [diagnostic] }),
    );
    render(<SelectedNodeUsageBanner locale="en" />);
    await screen.findByLabelText("Cache efficiency");
    expect(screen.queryByText("Token diagnostics")).toBeNull();
  });

  it("shows diagnostics only when explicitly enabled and does not duplicate the table", async () => {
    mocks.settings.values = { hideDiagnostics: false };
    mocks.call.mockResolvedValue(response({ diagnostics: [diagnostic] }));
    const { container } = render(<SelectedNodeUsageBanner locale="en" />);

    await screen.findByText("Token diagnostics");
    expect(screen.getByLabelText("Cache efficiency")).toBeTruthy();
    expect(container.querySelectorAll("[data-cache-summary]")).toHaveLength(1);
    expect(screen.getByText("tree_1")).toBeTruthy();
    expect(screen.getByText("session_1")).toBeTruthy();
    expect(container.querySelector("details")?.open).toBe(true);
  });

  it.each([undefined, {}, { hideDiagnostics: true }])(
    "keeps only normal metrics while settings are absent or diagnostics are hidden: %j",
    async (values) => {
      mocks.settings.values = values;
      mocks.call.mockResolvedValue(response({ diagnostics: [diagnostic] }));
      render(<SelectedNodeUsageBanner locale="en" />);

      expect(await screen.findByLabelText("Cache efficiency")).toBeTruthy();
      expect(mocks.call).toHaveBeenCalled();
      expect(screen.queryByLabelText("Current conversation point")).toBeNull();
      expect(screen.queryByText("Token diagnostics")).toBeNull();
    },
  );

  it("restores context and detail when diagnostics are shown again", async () => {
    mocks.call.mockResolvedValue(response({ diagnostics: [diagnostic] }));
    mocks.settings.values = { hideDiagnostics: true };
    const view = render(<SelectedNodeUsageBanner locale="en" />);
    expect(await screen.findByLabelText("Cache efficiency")).toBeTruthy();
    expect(screen.queryByLabelText("Current conversation point")).toBeNull();

    mocks.settings.values = { hideDiagnostics: false };
    view.rerender(<SelectedNodeUsageBanner locale="en" />);

    expect(
      await screen.findByLabelText("Current conversation point"),
    ).toBeTruthy();
    expect(screen.getByText("Token diagnostics")).toBeTruthy();
    expect(screen.getByLabelText("Cache efficiency")).toBeTruthy();
  });

  it("keeps running telemetry distinct from measured zero", async () => {
    const selected = node({
      nodeId: "node_1",
      localNodeOrder: 1,
      acceptedEventSeq: 1,
    });
    const runningUsage: TreeUsageProjection = {
      ...diagnostic.mainTurnUsage,
      state: "running",
      cachedInputTokens: null,
      uncachedInputTokens: null,
    };
    render(
      <TreeCacheSummary
        locale="en"
        nodes={[selected]}
        selectedNodeId={selected.nodeId}
        turnUsages={[turnUsage(selected, runningUsage)]}
      />,
    );

    const summary = await screen.findByLabelText("Cache efficiency");
    expect(
      summary.querySelectorAll('[data-cache-hit-share="none"]'),
    ).toHaveLength(1);
    expect(summary.querySelectorAll("[data-cache-scope]")).toHaveLength(1);
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.queryByText("Token telemetry is still running")).toBeNull();
    expect(screen.queryByText("Token diagnostics")).toBeNull();
    expect(screen.queryByText("0.0K")).toBeNull();
  });

  it("keeps Session totals from completed ancestors while the selected Turn is generating", async () => {
    const root = node({
      nodeId: "node_root",
      localNodeOrder: 1,
      acceptedEventSeq: 1,
    });
    const selected = node({
      nodeId: "node_child",
      localNodeOrder: 2,
      acceptedEventSeq: 2,
      parentNodeId: root.nodeId,
    });
    render(
      <TreeCacheSummary
        locale="en"
        nodes={[root, selected]}
        selectedNodeId={selected.nodeId}
        turnUsages={[
          turnUsage(root, {
            ...diagnostic.mainTurnUsage,
            cachedInputTokens: 800,
            uncachedInputTokens: 200,
          }),
          turnUsage(selected, {
            ...diagnostic.mainTurnUsage,
            state: "running",
            cachedInputTokens: null,
            uncachedInputTokens: null,
          }),
        ]}
      />,
    );

    const summary = await screen.findByLabelText("Cache efficiency");
    expect(
      summary.querySelector('[data-cache-scope="conversation"]'),
    ).toBeNull();
    expect(summary.querySelectorAll("[data-cache-scope]")).toHaveLength(1);
    expect(screen.getByText("80%")).toBeTruthy();
    expect(screen.queryByText("—")).toBeNull();
    expect(
      screen.getByLabelText(/Session · Cached input tokens: 800 tokens/),
    ).toBeTruthy();
    expect(
      screen.getByLabelText(/Session · Uncached input tokens: 200 tokens/),
    ).toBeTruthy();
    expect(screen.getByLabelText(/Session · Hit rate: 80%/)).toBeTruthy();
    expect(
      screen.getByLabelText(/Turn. Token telemetry is still running/),
    ).toBeTruthy();
    expect(screen.queryByText("Turn")).toBeNull();
    expect(screen.queryByText("Session")).toBeNull();
    expect(screen.queryByText("对话")).toBeNull();
    expect(screen.queryByText("本 Session")).toBeNull();
  });

  it("sums measured Turns on the Session path even when an ancestor has no telemetry", async () => {
    const root = node({
      nodeId: "node_root",
      localNodeOrder: 1,
      acceptedEventSeq: 1,
    });
    const selected = node({
      nodeId: "node_child",
      localNodeOrder: 2,
      acceptedEventSeq: 2,
      parentNodeId: root.nodeId,
    });
    render(
      <TreeCacheSummary
        locale="en"
        nodes={[root, selected]}
        selectedNodeId={selected.nodeId}
        turnUsages={[
          turnUsage(root, {
            ...diagnostic.mainTurnUsage,
            state: "unavailable",
            cachedInputTokens: null,
            uncachedInputTokens: null,
          }),
          turnUsage(selected, {
            ...diagnostic.mainTurnUsage,
            cachedInputTokens: 172_000,
            uncachedInputTokens: 3_000,
          }),
        ]}
      />,
    );

    expect(
      await screen.findByLabelText(
        /Turn · Cached input tokens: 172,000 tokens/,
      ),
    ).toBeTruthy();
    expect(
      screen.getByLabelText(/Session · Cached input tokens: 172,000 tokens/),
    ).toBeTruthy();
    expect(
      screen.getByLabelText(/Session · Uncached input tokens: 3,000 tokens/),
    ).toBeTruthy();
    expect(screen.getByLabelText(/Session · Hit rate: 98.3%/)).toBeTruthy();
    expect(screen.getAllByText("98.3%")).toHaveLength(1);
    expect(screen.queryByText("98")).toBeNull();
    expect(
      screen
        .getByLabelText("Cache efficiency")
        .querySelectorAll("[data-cache-scope]"),
    ).toHaveLength(1);
  });

  it("shows six values and excludes sibling branches from the Session path", async () => {
    const root = node({
      nodeId: "node_root",
      localNodeOrder: 1,
      acceptedEventSeq: 1,
      summaryFallback: "Root prompt",
    });
    const selected = node({
      nodeId: "node_selected",
      localNodeOrder: 2,
      acceptedEventSeq: 2,
      parentNodeId: root.nodeId,
      summaryFallback: "Selected answer",
    });
    const sibling = node({
      nodeId: "node_sibling",
      localNodeOrder: 1,
      acceptedEventSeq: 3,
      owningThreadId: "thr_sibling",
      parentNodeId: root.nodeId,
      summaryFallback: "Sibling branch",
    });
    const turnUsages = [
      turnUsage(root, {
        ...diagnostic.mainTurnUsage,
        cachedInputTokens: 800,
        uncachedInputTokens: 200,
      }),
      turnUsage(selected, {
        ...diagnostic.mainTurnUsage,
        cachedInputTokens: 1_200,
        uncachedInputTokens: 30,
      }),
      turnUsage(sibling, {
        ...diagnostic.mainTurnUsage,
        cachedInputTokens: 9_999,
        uncachedInputTokens: 9_999,
      }),
    ];

    const { container } = render(
      <TreeCacheSummary
        locale="en"
        nodes={[root, selected, sibling]}
        selectedNodeId={selected.nodeId}
        turnUsages={turnUsages}
      />,
    );
    await screen.findByLabelText("Cache efficiency");

    const summary = container.querySelector("[data-cache-summary]");
    expect(summary?.classList.contains("w-full")).toBe(false);
    expect(summary?.querySelector("table")).toBeNull();
    expect(container.querySelectorAll("[data-cache-scope]")).toHaveLength(2);
    expect(container.querySelectorAll("[data-cache-gauge]")).toHaveLength(0);
    expect(screen.getByText("97.6%")).toBeTruthy();
    expect(screen.getByText("89.7%")).toBeTruthy();
    expect(
      screen.getByLabelText(/Turn · Cached input tokens: 1,200 tokens/),
    ).toBeTruthy();
    expect(
      screen.getByLabelText(/Turn · Uncached input tokens: 30 tokens/),
    ).toBeTruthy();
    expect(screen.getByLabelText(/Turn · Hit rate: 97.6%/)).toBeTruthy();
    expect(
      screen.getByLabelText(/Session · Cached input tokens: 2,000 tokens/),
    ).toBeTruthy();
    expect(
      screen.getByLabelText(/Session · Uncached input tokens: 230 tokens/),
    ).toBeTruthy();
    expect(screen.getByLabelText(/Session · Hit rate: 89.7%/)).toBeTruthy();
    expect(screen.queryByText("19K")).toBeNull();
    expect(screen.queryByText("Turn")).toBeNull();
    expect(screen.queryByText("Session")).toBeNull();
  });

  it("does not invent a percentage when measured input is zero", async () => {
    const selected = node({
      nodeId: "node_1",
      localNodeOrder: 1,
      acceptedEventSeq: 1,
    });
    const zeroUsage: TreeUsageProjection = {
      ...diagnostic.mainTurnUsage,
      cachedInputTokens: 0,
      uncachedInputTokens: 0,
    };
    render(
      <TreeCacheSummary
        locale="zh-Hans"
        nodes={[selected]}
        selectedNodeId={selected.nodeId}
        turnUsages={[turnUsage(selected, zeroUsage)]}
      />,
    );

    const summary = await screen.findByLabelText("缓存效率");
    expect(
      summary.querySelectorAll('[data-cache-hit-share="none"]'),
    ).toHaveLength(1);
    expect(summary.querySelectorAll("[data-cache-scope]")).toHaveLength(1);
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.getByLabelText(/对话 · 命中率: 没有输入 Token/)).toBeTruthy();
    expect(screen.queryByText("0%")).toBeNull();
    expect(screen.queryByText("0.0K")).toBeNull();
  });

  it("shows the exact root-to-selected path and keeps the send target on the selected execution tip", async () => {
    mocks.settings.values = { hideDiagnostics: false };
    const root = node({
      nodeId: "node_root",
      localNodeOrder: 1,
      acceptedEventSeq: 1,
      summaryFallback: "Root prompt",
    });
    const selected = node({
      nodeId: "node_selected",
      localNodeOrder: 2,
      acceptedEventSeq: 2,
      parentNodeId: root.nodeId,
      summaryFallback: "Selected answer",
    });
    const adjacentBranch = node({
      nodeId: "node_adjacent",
      localNodeOrder: 1,
      acceptedEventSeq: 3,
      owningThreadId: "thr_adjacent",
      parentNodeId: root.nodeId,
      summaryFallback: "Adjacent branch",
    });
    mocks.composer.experimental_selectedConversationNodeId = selected.nodeId;
    mocks.call.mockResolvedValue(
      response({ nodes: [root, selected, adjacentBranch] }),
    );

    render(<SelectedNodeUsageBanner locale="en" />);

    const path = await screen.findByRole("list", { name: "Path" });
    expect(path.textContent).toBe("Root prompt→Selected answer");
    expect(path.textContent).not.toContain("Adjacent branch");
    expect(screen.getByText("Continue this execution thread")).toBeTruthy();
    expect(
      screen.queryByText(
        "This historical node remains unchanged; the next message starts a branch.",
      ),
    ).toBeNull();
  });

  it("states that a historical selection starts an isolated branch", async () => {
    mocks.settings.values = { hideDiagnostics: false };
    const root = node({
      nodeId: "node_root",
      localNodeOrder: 1,
      acceptedEventSeq: 1,
      summaryFallback: "Root prompt",
    });
    const later = node({
      nodeId: "node_later",
      localNodeOrder: 2,
      acceptedEventSeq: 2,
      parentNodeId: root.nodeId,
      summaryFallback: "Later answer",
    });
    mocks.composer.experimental_selectedConversationNodeId = root.nodeId;
    mocks.call.mockResolvedValue(response({ nodes: [root, later] }));

    render(<SelectedNodeUsageBanner locale="en" />);

    expect(
      await screen.findByText("Start an isolated branch from this node"),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "This historical node remains unchanged; the next message starts a branch.",
      ),
    ).toBeTruthy();
    expect(
      screen.queryByText(
        "This retained ancestor is sealed; the next message starts a branch.",
      ),
    ).toBeNull();
  });

  it("keeps the sealed reason visible even when an adjacent branch is streaming", async () => {
    mocks.settings.values = { hideDiagnostics: false };
    const root = node({
      nodeId: "node_root",
      localNodeOrder: 1,
      acceptedEventSeq: 1,
      summaryFallback: "Root prompt",
    });
    const adjacentBranch = node({
      nodeId: "node_adjacent",
      localNodeOrder: 1,
      acceptedEventSeq: 2,
      owningThreadId: "thr_streaming_sibling",
      parentNodeId: root.nodeId,
      summaryFallback: "Streaming sibling",
    });
    mocks.composer.experimental_selectedConversationNodeId = root.nodeId;
    mocks.call.mockResolvedValue(
      response({
        nodes: [root, adjacentBranch],
        sealedThreadIds: [root.owningThreadId],
      }),
    );

    render(<SelectedNodeUsageBanner locale="en" />);

    expect(
      await screen.findByText("Start an isolated branch from this node"),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "This retained ancestor is sealed; the next message starts a branch.",
      ),
    ).toBeTruthy();
    expect(
      screen.queryByText(
        "This historical node remains unchanged; the next message starts a branch.",
      ),
    ).toBeNull();
  });

  it("does not leave an old path or send target visible while selection changes", async () => {
    mocks.settings.values = { hideDiagnostics: false };
    const first = node({
      nodeId: "node_first",
      localNodeOrder: 1,
      acceptedEventSeq: 1,
      summaryFallback: "First selection",
    });
    const second = node({
      nodeId: "node_second",
      localNodeOrder: 2,
      acceptedEventSeq: 2,
      parentNodeId: first.nodeId,
      summaryFallback: "Second selection",
    });
    let resolveFirst: (result: ReturnType<typeof response>) => void;
    const firstResponse = new Promise<ReturnType<typeof response>>(
      (resolve) => {
        resolveFirst = resolve;
      },
    );
    mocks.call.mockImplementation(() =>
      mocks.composer.experimental_selectedConversationNodeId === first.nodeId
        ? firstResponse
        : Promise.resolve(response({ nodes: [first, second] })),
    );

    const view = render(<SelectedNodeUsageBanner locale="en" />);
    await waitFor(() => expect(mocks.call).toHaveBeenCalled());

    mocks.composer.experimental_selectedConversationNodeId = second.nodeId;
    view.rerender(<SelectedNodeUsageBanner locale="en" />);
    expect(await screen.findByText("Second selection")).toBeTruthy();

    resolveFirst!(response({ nodes: [first] }));
    await waitFor(() => {
      expect(
        screen.getByLabelText("Current conversation point").textContent,
      ).toContain("Second selection");
      expect(screen.getByText("Continue this execution thread")).toBeTruthy();
    });
  });
});
