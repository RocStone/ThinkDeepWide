// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { TreeForkOperation } from "./rpc.js";
import type { TreeNode } from "./tree-model.js";
import { TreeNodeCard, visibleLabelCount } from "./TreeNodeCard.js";

function node(overrides: Partial<TreeNode> = {}): TreeNode {
  return {
    children: [],
    depth: 1,
    metadata: {
      nodeId: "node_1",
      nodeKind: "accepted",
      localNodeOrder: 1,
      logicalTreeId: "tree_1",
      treeRootThreadId: "thr_root",
      parentNodeId: null,
      owningThreadId: "thr_root",
      timelineThreadId: "thr_root",
      copiedFromNodeId: null,
      acceptedTurnId: "turn_1",
      acceptedEventSeq: 3,
      acceptedAt: 1_700_000_000_000,
      completedAt: 1_700_000_065_000,
      completedEventSeq: 4,
      terminalStatus: "completed",
      readAt: 2,
      acceptedRequestId: "request_1",
      acceptedRequestSeq: 2,
      executionThreadId: "exec_1",
      sourceThreadId: null,
      sourceSeqEnd: null,
      label: "Research plan",
      conclusion: "Check the data source before the next branch.",
      quickSummary: "Plan a reproducible experiment.",
      summaryFallback: null,
      summaryOverride: null,
      quickSummaryState: "succeeded",
      quickSummaryModel: "gpt-5.6",
      quickSummaryUsage: {
        cachedInputTokens: 3,
        inputTokens: 8,
        outputTokens: 2,
        totalTokens: 10,
      },
      finalSummary: "Choose the evidence-backed experiment.",
      finalDetail: null,
      suggestedLabels: [],
      humanLabels: ["research", "validation", "follow-up"],
      finalEnrichmentState: "succeeded",
      finalEnrichmentModel: "gpt-5.6",
      finalEnrichmentUsage: {
        cachedInputTokens: 1,
        inputTokens: 4,
        outputTokens: 3,
        totalTokens: 7,
      },
      createdAt: 1,
      updatedAt: 2,
    },
    projection: {
      threadId: "thr_root",
      projectId: "project_1",
      executionThreadId: "exec_1",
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
        cachedInputTokens: 1_200,
        uncachedInputTokens: 30,
        inputTokens: 1_230,
        outputTokens: 12,
        totalTokens: 1_242,
        turnId: "turn_1",
        model: "gpt-5.6",
      },
    },
    turnUsage: {
      threadId: "thr_root",
      turnId: "turn_1",
      usage: {
        state: "available",
        completedTurnCount: 1,
        cachedInputTokens: 1_200,
        uncachedInputTokens: 0,
        inputTokens: 1_200,
        outputTokens: 12,
        totalTokens: 1_212,
        turnId: "turn_1",
        model: "gpt-5.6",
      },
    },
    thread: null,
    ...overrides,
  };
}

function renderCard(
  treeNode = node(),
  locale: "en" | "zh-Hans" = "en",
  {
    ancestorsExpanded = true,
    expanded = true,
    switching = false,
    recoverableFork,
  }: {
    ancestorsExpanded?: boolean;
    expanded?: boolean;
    switching?: boolean;
    recoverableFork?: TreeForkOperation;
  } = {},
) {
  const onOpen = vi.fn();
  return {
    ...render(
      cardElement(treeNode, locale, onOpen, {
        ancestorsExpanded,
        expanded,
        switching,
        recoverableFork,
      }),
    ),
    onOpen,
  };
}

const UNCERTAIN_FORK: TreeForkOperation = {
  operationId: "op_recover",
  parentNodeId: "node_1",
  childThreadId: null,
  prompt: "今天日期是第几天",
  sourceSeqEnd: 4,
  title: null,
  state: "uncertain",
};

function cardElement(
  treeNode: TreeNode,
  locale: "en" | "zh-Hans" = "en",
  onOpen = vi.fn(),
  {
    ancestorsExpanded = true,
    expanded = true,
    switching = false,
    recoverableFork,
  }: {
    ancestorsExpanded?: boolean;
    expanded?: boolean;
    switching?: boolean;
    recoverableFork?: TreeForkOperation;
  } = {},
) {
  return (
    <div data-bb-plugin="chat-tree" data-bb-plugin-root="">
      <TreeNodeCard
        ancestorsExpanded={ancestorsExpanded}
        expanded={expanded}
        locale={locale}
        node={treeNode}
        recoverableFork={recoverableFork}
        selected
        switching={switching}
        onAcceptSuggestedLabel={vi.fn(async () => {})}
        onDelete={vi.fn(async () => {})}
        onFork={vi.fn(async () => {})}
        onMoveFocus={vi.fn()}
        onOpen={onOpen}
        onSaveMetadata={vi.fn(async () => {})}
        onToggleAncestors={vi.fn()}
        onToggleExpanded={vi.fn()}
      />
    </div>
  );
}

beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    (query: string): MediaQueryList => ({
      addEventListener: () => {},
      addListener: () => {},
      dispatchEvent: () => false,
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: () => {},
      removeListener: () => {},
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("TreeNodeCard", () => {
  it("omits explicit branch creation from the node menu", async () => {
    renderCard(node());
    fireEvent.contextMenu(screen.getByRole("treeitem"));
    await screen.findByRole("menuitem", { name: "Edit" });
    expect(
      screen.queryByRole("menuitem", { name: "Create branch" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Rewind" })).toBeNull();
  });

  it("hides only the redundant completed text for a read terminal node", () => {
    renderCard();

    expect(screen.getByLabelText("Completed")).toBeDefined();
    expect(screen.queryByText("Completed")).toBeNull();
    expect(screen.getByText("1:05")).toBeDefined();
  });

  it("keeps the unread completion text visible", () => {
    const unread = node({
      metadata: { ...node().metadata, readAt: null },
    });
    renderCard(unread);

    expect(screen.getByText("Completed, unread")).toBeDefined();
  });

  it("does not show completed text while switching a read terminal node", () => {
    renderCard(node(), "en", { switching: true });

    expect(screen.getByLabelText("Completed")).toBeDefined();
    expect(screen.queryByText("Completed")).toBeNull();
  });

  it("does not auto-open unfinished-send recovery when an ancestor has an uncertain fork", () => {
    renderCard(node(), "zh-Hans", { recoverableFork: UNCERTAIN_FORK });

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.queryByText("恢复未完成的发送")).toBeNull();
    expect(screen.queryByText("今天日期是第几天")).toBeNull();
  });

  it("keeps compact fixed card geometry while scanning summary, note, labels, and three metrics", () => {
    const { container } = renderCard();

    const card = container.querySelector<HTMLElement>("[data-chat-tree-node]");
    expect(card?.className).toContain("h-[170px]");
    expect(card?.className).toContain("w-[230px]");
    expect(card?.className).toContain("border-timeline-accent");
    expect(card?.className).toContain("ring-timeline-accent");
    expect(card?.className).not.toContain("ring-sidebar-ring");
    expect(card?.className).not.toContain("bg-timeline-accent/5");
    expect(card?.className).toContain(
      "shadow-[inset_0_0_0_1px_var(--timeline-accent)",
    );
    expect(card?.getAttribute("data-summary-source")).toBe("final");
    expect(
      screen
        .getByRole("treeitem", { name: /evidence-backed experiment/i })
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(container.querySelector('[title="research"]')).not.toBeNull();
    expect(container.querySelector('[title="validation"]')).not.toBeNull();
    expect(container.querySelector('[title="follow-up"]')).not.toBeNull();
    expect(screen.getByLabelText("Human note")).toBeDefined();
    expect(screen.getByText("Cache hit")).toBeDefined();
    expect(screen.getByText("Miss")).toBeDefined();
    expect(screen.getByText("AI helper")).toBeDefined();
    expect(screen.getByText("1:05")).toBeDefined();
    expect(container.querySelector("time")?.getAttribute("dateTime")).toBe(
      "PT65S",
    );
    expect(
      screen.getByLabelText("Cached input tokens: 1,200 tokens"),
    ).toBeDefined();
    expect(
      screen.getByLabelText("Uncached input tokens: 0 tokens"),
    ).toBeDefined();
    expect(
      screen.getByLabelText("Helper total tokens: 17 tokens"),
    ).toBeDefined();
  });

  it("renders missing telemetry as unavailable rather than a cache miss", () => {
    const unavailable = node({
      turnUsage: {
        threadId: "thr_root",
        turnId: "turn_1",
        usage: {
          state: "unavailable",
          completedTurnCount: 0,
          cachedInputTokens: null,
          uncachedInputTokens: null,
          inputTokens: null,
          outputTokens: null,
          totalTokens: null,
          turnId: null,
          model: null,
        },
      },
      metadata: {
        ...node().metadata,
        quickSummaryUsage: {
          cachedInputTokens: null,
          inputTokens: null,
          outputTokens: null,
          totalTokens: null,
        },
        finalEnrichmentUsage: {
          cachedInputTokens: null,
          inputTokens: null,
          outputTokens: null,
          totalTokens: null,
        },
      },
    });
    renderCard(unavailable);

    expect(
      screen.getAllByLabelText("Token telemetry unavailable"),
    ).toHaveLength(3);
    expect(screen.queryByText("0.0K")).toBeNull();
  });

  it("sums helper input and output when totalTokens is missing", () => {
    const derived = node({
      metadata: {
        ...node().metadata,
        quickSummaryUsage: {
          cachedInputTokens: 3,
          inputTokens: 8,
          outputTokens: 2,
          totalTokens: null,
        },
        finalEnrichmentUsage: {
          cachedInputTokens: 1,
          inputTokens: 4,
          outputTokens: 3,
          totalTokens: null,
        },
      },
    });
    renderCard(derived);

    expect(
      screen.getByLabelText("Helper total tokens: 17 tokens"),
    ).toBeDefined();
  });

  it("keeps every whole label that fits the measured lane", () => {
    const chipWidths = [62, 54, 66];
    const overflowWidths = new Map([
      [1, 22],
      [2, 22],
    ]);

    expect(
      visibleLabelCount({
        availableWidth: 200,
        chipWidths,
        overflowWidths,
      }),
    ).toBe(3);
    expect(
      visibleLabelCount({
        availableWidth: 172,
        chipWidths,
        overflowWidths,
      }),
    ).toBe(2);
    expect(
      visibleLabelCount({
        availableWidth: 172,
        chipWidths: [280, 50],
        overflowWidths,
      }),
    ).toBe(1);
  });

  it("only reserves a metadata lane for labels and keeps notes in the status row", () => {
    const base = node();
    const withoutMetadata = node({
      metadata: {
        ...base.metadata,
        conclusion: null,
        humanLabels: [],
        label: "  ",
        finalSummary:
          "Summarize a long conversation point across three readable lines.",
      },
    });
    const view = renderCard(withoutMetadata);
    const card = view.container.querySelector<HTMLElement>(
      "[data-chat-tree-node]",
    );
    const treeItem = screen.getByRole("treeitem");
    const summary = view.container.querySelector<HTMLElement>(
      "[data-tree-node-summary]",
    );
    const originalRows = treeItem.className;
    const originalSummaryClass = summary?.className;

    expect(card?.className).toContain("h-[170px]");
    expect(card?.className).toContain("w-[230px]");
    expect(treeItem.className).toContain("grid-rows-[16px_minmax(0,1fr)_35px]");
    expect(summary?.className).toContain("[-webkit-line-clamp:3]");
    expect(
      view.container.querySelector("[data-tree-node-metadata-lane]"),
    ).toBeNull();

    view.rerender(
      cardElement(
        node({
          metadata: {
            ...withoutMetadata.metadata,
            humanLabels: ["research"],
          },
        }),
      ),
    );

    expect(screen.getByRole("treeitem").className).toContain(
      "grid-rows-[16px_22px_minmax(0,1fr)_35px]",
    );
    expect(
      view.container.querySelector("[data-tree-node-summary]")?.className,
    ).toContain("[-webkit-line-clamp:2]");
    expect(view.container.querySelector('[title="research"]')).not.toBeNull();

    view.rerender(
      cardElement(
        node({
          metadata: {
            ...withoutMetadata.metadata,
            conclusion: "Keep this note visible.",
          },
        }),
      ),
    );

    expect(screen.getByLabelText("Human note")).toBeDefined();
    expect(
      view.container.querySelector("[data-tree-node-metadata-lane]"),
    ).toBeNull();
    expect(screen.getByRole("treeitem").className).toBe(originalRows);
    expect(
      view.container.querySelector("[data-tree-node-summary]")?.className,
    ).toBe(originalSummaryClass);
    expect(
      screen.getByLabelText("Human note").parentElement?.querySelector("time"),
    ).not.toBeNull();
  });

  it("observes only the width-owning label lane and releases it on unmount", () => {
    const observed: Element[] = [];
    const disconnectSpy = vi.fn();
    class LabelLaneResizeObserver {
      constructor(_callback: ResizeObserverCallback) {}

      disconnect = disconnectSpy;

      observe(element: Element) {
        observed.push(element);
      }

      unobserve() {}
    }
    vi.stubGlobal("ResizeObserver", LabelLaneResizeObserver);

    const view = renderCard();

    expect(observed).toHaveLength(1);
    expect(observed[0]?.className).not.toContain("-left-[9999px]");
    view.unmount();
    expect(disconnectSpy).toHaveBeenCalledOnce();
  });

  it("uses the shared magnitude scale for every card metric rather than a metric-specific color", () => {
    const magnitudeCases = [
      [0, "text-muted-foreground"],
      [999, "text-muted-foreground"],
      [1_000, "text-blue-700"],
      [10_000, "text-teal-700"],
      [1_000_000, "text-purple-700"],
      [10_000_000, "text-orange-700"],
    ] as const;

    for (const [value, magnitudeClass] of magnitudeCases) {
      const base = node();
      const view = renderCard(
        node({
          metadata: {
            ...base.metadata,
            quickSummaryUsage: {
              cachedInputTokens: 0,
              inputTokens: value,
              outputTokens: 0,
              totalTokens: value,
            },
            finalEnrichmentUsage: {
              cachedInputTokens: 0,
              inputTokens: 0,
              outputTokens: 0,
              totalTokens: 0,
            },
          },
          turnUsage: {
            threadId: "thr_root",
            turnId: "turn_1",
            usage: {
              ...base.turnUsage!.usage,
              cachedInputTokens: value,
              uncachedInputTokens: value,
            },
          },
        }),
      );
      const metrics = [
        screen.getByLabelText(/^Cached input tokens:/),
        screen.getByLabelText(/^Uncached input tokens:/),
        screen.getByLabelText(/^Helper total tokens:/),
      ];
      for (const metric of metrics) {
        expect(metric.className).toContain(magnitudeClass);
        expect(metric.className).not.toContain("text-timeline-accent");
        expect(metric.className).not.toContain("text-success");
        expect(metric.className).not.toContain("text-primary");
      }
      view.unmount();
    }
  });

  it("uses the playback clock for running elapsed instead of wall time", () => {
    const running = node({
      metadata: {
        ...node().metadata,
        acceptedAt: 1_000,
        completedEventSeq: null,
        readAt: null,
        terminalStatus: null,
      },
      playbackElapsedMs: 5_000,
      projection: {
        ...node().projection!,
        activeTurn: {
          acceptedAt: 1_000,
          turnId: "turn_1",
        },
        runtimeDisplayStatus: "working",
        status: "active",
      },
    });
    renderCard(running);
    const elapsed = screen.getByText("0:05");
    expect(elapsed.getAttribute("dateTime")).toBe("PT5S");
    expect(elapsed.getAttribute("aria-label")).toBe("Duration: 0:05");
    expect(elapsed.getAttribute("data-tree-playback-elapsed-ms")).toBe("5000");
  });

  it("renders the exact active Turn as running with a live elapsed value", () => {
    const running = node({
      metadata: {
        ...node().metadata,
        completedEventSeq: null,
        readAt: null,
        terminalStatus: null,
      },
      projection: {
        ...node().projection!,
        activeTurn: {
          acceptedAt: Date.now() - 5_000,
          turnId: "turn_1",
        },
        runtimeDisplayStatus: "active",
        status: "active",
      },
    });
    renderCard(running);

    const status = screen.getByLabelText("Running");
    expect(status).toBeDefined();
    expect(status.className).toContain("motion-reduce:animate-none");
    expect(
      document.querySelector("[data-chat-tree-node]")?.className,
    ).toContain("motion-reduce:transition-none");
    expect(screen.getByText(/^0:0[45]$/)).toBeDefined();
  });

  it("labels a user-stopped Turn as stopped instead of needs attention", () => {
    renderCard(
      node({
        metadata: {
          ...node().metadata,
          terminalStatus: "interrupted",
        },
      }),
    );

    expect(screen.getByLabelText("Stopped")).toBeDefined();
    expect(screen.getByText("Stopped")).toBeDefined();
    expect(screen.queryByLabelText("Needs attention")).toBeNull();
  });

  it("freezes terminal elapsed time and exposes the exact completion time to focus", async () => {
    vi.useFakeTimers();
    try {
      renderCard(
        node({
          metadata: {
            ...node().metadata,
            acceptedAt: 1_700_000_000_000,
            completedAt: 1_700_003_723_000,
            terminalStatus: "interrupted",
          },
        }),
      );

      const elapsed = screen.getByText("1:02:03");
      expect(elapsed.getAttribute("dateTime")).toBe("PT3723S");
      expect(elapsed.getAttribute("aria-label")).toMatch(
        /^Duration: 1:02:03\. Completed at:/,
      );
      expect(screen.queryByText(/^Completed at:/)).toBeNull();

      fireEvent.focus(elapsed);
      await act(() => vi.advanceTimersByTimeAsync(999));
      expect(screen.queryByText(/^Completed at:/)).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(screen.getAllByText(/^Completed at:/).length).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not invent a terminal duration without a valid persisted boundary", () => {
    renderCard(
      node({
        metadata: {
          ...node().metadata,
          acceptedAt: null,
          completedAt: null,
        },
      }),
      "zh-Hans",
    );

    expect(screen.getByLabelText("耗时不可用").textContent).toBe("—");
  });

  it("keeps the prototype information hierarchy localized for Simplified Chinese", () => {
    renderCard(node(), "zh-Hans");

    expect(screen.getByLabelText("已完成")).toBeDefined();
    expect(screen.queryByText("AI 整理 · 已生成")).toBeNull();
    expect(screen.getByText("缓存命中")).toBeDefined();
    expect(screen.getByText("未命中")).toBeDefined();
    expect(screen.getByText("AI 整理")).toBeDefined();
  });

  it("opens the top-level editor from F2 and gives clean Escape back to the Tree Node", () => {
    const { container } = renderCard();
    const treeItem = screen.getByRole("treeitem", {
      name: /evidence-backed experiment/i,
    });
    const card = container.querySelector<HTMLElement>("[data-chat-tree-node]");
    treeItem.focus();

    fireEvent.keyDown(treeItem, { key: "F2" });
    expect(screen.getByLabelText("Summary")).toBeDefined();
    expect(screen.getByText("Node metadata")).toBeDefined();
    expect(
      card?.contains(screen.getByRole("dialog", { name: "Edit node details" })),
    ).toBe(false);
    expect(card?.className).toContain("h-[170px]");

    fireEvent.keyDown(screen.getByLabelText("Summary"), { key: "Escape" });
    expect(screen.queryByLabelText("Summary")).toBeNull();
    expect(document.activeElement).toBe(treeItem);
  });

  it("opens the editor from Enter without selecting the Node", () => {
    const { onOpen } = renderCard();
    const treeItem = screen.getByRole("treeitem", {
      name: /evidence-backed experiment/i,
    });
    treeItem.focus();

    fireEvent.keyDown(treeItem, { key: "Enter" });

    expect(screen.getByLabelText("Summary")).toBeDefined();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("opens a neutral card-adjacent summary-and-note disclosure on hover and keyboard focus without changing card geometry", () => {
    const { container } = renderCard();
    const treeItem = screen.getByRole("treeitem", {
      name: /evidence-backed experiment/i,
    });
    const card = container.querySelector<HTMLElement>("[data-chat-tree-node]");

    fireEvent.focus(treeItem);

    const tooltip = screen.getByRole("tooltip");
    expect(tooltip.textContent).toContain(
      "Check the data source before the next branch.",
    );
    expect(tooltip.textContent).toContain("Human note");
    expect(tooltip.textContent).not.toContain("AI refined · generated");
    expect(tooltip.className).toContain(
      "bg-[linear-gradient(145deg,color-mix(in_oklab,var(--timeline-accent)_12%,var(--canvas))",
    );
    expect(tooltip.className).not.toContain("bg-muted");
    expect(tooltip.className).toContain("rounded-[9px]");
    expect(tooltip.className).toContain("shadow-[0_0_0_1px");
    const portal = tooltip.closest<HTMLElement>(
      "[data-tree-node-disclosure-portal]",
    );
    expect(portal?.getAttribute("data-bb-plugin")).toBe("chat-tree");
    expect(portal?.getAttribute("data-bb-plugin-root")).toBe("");
    expect(portal?.getAttribute("data-bb-portaled-overlay")).toBe("");
    expect(tooltip.closest("[data-chat-tree-node]")).toBeNull();
    expect(treeItem.getAttribute("aria-describedby")).toBe(tooltip.id);

    fireEvent.blur(treeItem, { relatedTarget: document.body });
    expect(treeItem.getAttribute("aria-describedby")).toBeNull();

    fireEvent.mouseEnter(card!);
    expect(treeItem.getAttribute("aria-describedby")).toBe(tooltip.id);
  });

  it("keeps the disclosure at a fixed readable screen size when the canvas card is transformed", () => {
    const { container } = renderCard();
    const treeItem = screen.getByRole("treeitem", {
      name: /evidence-backed experiment/i,
    });
    const card = container.querySelector<HTMLElement>("[data-chat-tree-node]");
    if (card === null) throw new Error("Missing Tree Node card");
    vi.spyOn(card, "getBoundingClientRect").mockReturnValue({
      bottom: 440,
      height: 340,
      left: 120,
      right: 580,
      top: 100,
      width: 460,
      x: 120,
      y: 100,
      toJSON: () => ({}),
    });

    fireEvent.focus(treeItem);

    const tooltip = screen.getByRole("tooltip");
    const portal = tooltip.closest<HTMLElement>(
      "[data-tree-node-disclosure-portal]",
    );
    expect(tooltip.className).toContain("w-[280px]");
    expect(portal?.style.left).toBe("350px");
    expect(portal?.style.top).toBe("88px");
    expect(portal?.style.transform).toBe("translate(-50%, -100%)");
    expect(portal?.style.transform).not.toContain("scale(");
  });

  it("keeps the disclosure inside the viewport while its arrow still points toward an edge Node", () => {
    vi.stubGlobal("innerWidth", 400);
    const { container } = renderCard();
    const treeItem = screen.getByRole("treeitem", {
      name: /evidence-backed experiment/i,
    });
    const card = container.querySelector<HTMLElement>("[data-chat-tree-node]");
    if (card === null) throw new Error("Missing Tree Node card");
    vi.spyOn(card, "getBoundingClientRect").mockReturnValue({
      bottom: 270,
      height: 170,
      left: 460,
      right: 540,
      top: 100,
      width: 80,
      x: 460,
      y: 100,
      toJSON: () => ({}),
    });

    fireEvent.focus(treeItem);

    const tooltip = screen.getByRole("tooltip");
    const portal = tooltip.closest<HTMLElement>(
      "[data-tree-node-disclosure-portal]",
    );
    const arrow = tooltip.querySelector<HTMLElement>('[aria-hidden="true"]');
    expect(portal?.style.left).toBe("248px");
    expect(arrow?.style.left).toBe("262px");
  });

  it("shows a user summary without exposing source status or card diagnostics", () => {
    const metadata = {
      ...node().metadata,
      summaryOverride: "A user-written summary for the selected branch.",
    };
    renderCard(node({ metadata }), "en");

    fireEvent.focus(
      screen.getByRole("treeitem", {
        name: "A user-written summary for the selected branch.",
      }),
    );

    const tooltip = screen.getByRole("tooltip");
    expect(tooltip.textContent).toContain(metadata.summaryOverride);
    expect(tooltip.textContent).not.toContain("Edited summary");
    expect(tooltip.textContent).not.toContain("AI refined");
    expect(tooltip.textContent).not.toContain("Cache hit");
    expect(tooltip.textContent).not.toContain("AI helper");
  });

  it("keeps the two disclosure sections when a Node has no human note", () => {
    renderCard(
      node({ metadata: { ...node().metadata, conclusion: null } }),
      "en",
    );
    const treeItem = screen.getByRole("treeitem", {
      name: /evidence-backed experiment/i,
    });

    fireEvent.focus(treeItem);

    const tooltip = screen.getByRole("tooltip");
    expect(tooltip.textContent).toContain("Human note");
    expect(tooltip.textContent).not.toContain("AI refined · generated");
    expect(tooltip.textContent).toContain("No human note");
  });

  it("shows and hides the disclosure in the same hover interaction without a grace timer", () => {
    const { container } = renderCard();
    const card = container.querySelector<HTMLElement>("[data-chat-tree-node]");

    fireEvent.mouseEnter(card!);
    expect(screen.getByRole("tooltip")).toBeDefined();

    fireEvent.mouseLeave(card!);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("does not treat pointer focus as keyboard focus when opening the disclosure", () => {
    const { container } = renderCard();
    const treeItem = screen.getByRole("treeitem", {
      name: /evidence-backed experiment/i,
    });
    const card = container.querySelector<HTMLElement>("[data-chat-tree-node]");

    fireEvent.pointerDown(treeItem, { pointerType: "mouse" });
    fireEvent.focus(treeItem);
    expect(screen.queryByRole("tooltip")).toBeNull();

    fireEvent.pointerUp(treeItem, { pointerType: "mouse" });
    fireEvent.blur(treeItem, { relatedTarget: document.body });
    fireEvent.focus(treeItem);
    expect(screen.getByRole("tooltip")).toBeDefined();

    fireEvent.pointerDown(treeItem, { pointerType: "mouse" });
    fireEvent.mouseLeave(card!);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("opens the Node context menu without an enter or exit animation", () => {
    const { container } = renderCard();
    const card = container.querySelector<HTMLElement>("[data-chat-tree-node]");

    fireEvent.contextMenu(card!);

    const menu = screen.getByRole("menu", { name: "Edit node details" });
    expect(screen.getByRole("menuitem", { name: "Edit" })).toBeDefined();
    expect(menu.className).not.toContain("animate-in");
    expect(menu.className).not.toContain("animate-out");
  });

  it("uses prototype-style paper depth and keeps a leaf header aligned without a fake collapse slot", () => {
    const { container } = renderCard();
    const card = container.querySelector<HTMLElement>("[data-chat-tree-node]");
    const treeItem = screen.getByRole("treeitem", {
      name: /evidence-backed experiment/i,
    });

    expect(card?.className).toContain(
      "shadow-[inset_0_0_0_1px_var(--timeline-accent)",
    );
    expect(card?.className).toContain("ring-timeline-accent/70");
    expect(
      treeItem.querySelector('[aria-label="Show descendants"]'),
    ).toBeNull();
    expect(treeItem.firstElementChild?.className).toContain("gap-1.5");
  });

  it("places the subtree toggle at the bottom connector junction with distinct expanded and collapsed states", () => {
    const child = node({
      depth: 2,
      metadata: {
        ...node().metadata,
        nodeId: "node_child",
        parentNodeId: "node_1",
      },
    });
    const parent = node({ children: [child] });

    const expandedView = renderCard(parent, "en", { expanded: true });
    const expandedToggle = screen.getByRole("button", {
      name: "Collapse descendants",
    });
    expect(expandedToggle.closest('[role="treeitem"]')).toBeNull();
    expect(expandedToggle.closest("[data-chat-tree-node]")).not.toBeNull();
    expect(expandedToggle.className).toContain("bottom-0");
    expect(expandedToggle.className).toContain("left-1/2");
    expect(expandedToggle.className).toContain("translate-y-1/2");
    expect(expandedToggle.getAttribute("data-state")).toBe("expanded");
    expect(
      expandedToggle.querySelector('[data-icon="ChevronUp"]'),
    ).not.toBeNull();
    expandedView.unmount();

    renderCard(parent, "en", { expanded: false });
    const collapsedToggle = screen.getByRole("button", {
      name: "Show descendants",
    });
    expect(collapsedToggle.getAttribute("data-state")).toBe("collapsed");
    expect(collapsedToggle.className).toContain("bg-timeline-accent");
    expect(
      collapsedToggle.querySelector('[data-icon="ChevronDown"]'),
    ).not.toBeNull();
  });

  it("places the ancestor toggle at the top connector junction and localizes both folded states", () => {
    const child = node({
      depth: 2,
      metadata: {
        ...node().metadata,
        nodeId: "node_child",
        parentNodeId: "node_parent",
      },
    });

    const expandedView = renderCard(child, "en", {
      ancestorsExpanded: true,
    });
    const expandedToggle = screen.getByRole("button", {
      name: "Collapse ancestors",
    });
    expect(expandedToggle.closest('[role="treeitem"]')).toBeNull();
    expect(expandedToggle.className).toContain("top-0");
    expect(expandedToggle.className).toContain("-translate-y-1/2");
    expect(expandedToggle.getAttribute("aria-expanded")).toBe("true");
    expect(expandedToggle.getAttribute("data-state")).toBe("expanded");
    expect(
      expandedToggle.querySelector('[data-icon="ChevronDown"]'),
    ).not.toBeNull();
    expandedView.unmount();

    renderCard(child, "zh-Hans", { ancestorsExpanded: false });
    const collapsedToggle = screen.getByRole("button", {
      name: "展开上级节点",
    });
    expect(collapsedToggle.getAttribute("aria-expanded")).toBe("false");
    expect(collapsedToggle.className).toContain("bg-timeline-accent");
    expect(
      collapsedToggle.querySelector('[data-icon="ChevronUp"]'),
    ).not.toBeNull();
  });

  it("keeps keyboard focus on the rounded card shell instead of drawing an inner square border", () => {
    const { container } = renderCard();
    const card = container.querySelector<HTMLElement>("[data-chat-tree-node]");
    const treeItem = screen.getByRole("treeitem", {
      name: /evidence-backed experiment/i,
    });

    expect(treeItem.className).not.toContain("focus-visible:ring-2");
    expect(treeItem.className).not.toContain("ring-foreground");
    expect(card?.className).toContain("has-[:focus-visible]:outline");
    expect(card?.className).toContain(
      "has-[:focus-visible]:[outline-style:solid]",
    );
    expect(card?.className).toContain("has-[:focus-visible]:rounded-xl");
  });
});
