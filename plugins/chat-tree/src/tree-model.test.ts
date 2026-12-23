import { describe, expect, it } from "vitest";
import type { PluginSidebarThread } from "@get-bb/plugin-sdk";
import type {
  TreeNodeMetadata,
  TreeThreadProjection,
  TreeTurnUsageProjection,
} from "./rpc.js";
import {
  buildLogicalTree,
  effectiveNodeSummary,
  runtimeStateOf,
  usageForNode,
} from "./tree-model.js";

function thread(
  overrides: Partial<PluginSidebarThread> = {},
): PluginSidebarThread {
  return {
    id: "thr_root",
    projectId: "proj_tree",
    title: "Root",
    titleFallback: null,
    parentThreadId: null,
    sectionId: null,
    originKind: null,
    originPluginId: null,
    providerId: "codex",
    hasPendingInteraction: false,
    activity: {
      workflows: 0,
      backgroundAgents: 0,
      backgroundCommands: 0,
      planMode: 0,
      goals: 0,
    },
    indicator: "none",
    indicatorLabel: null,
    isUnread: false,
    isPinned: false,
    isArchived: false,
    environment: null,
    host: null,
    createdAt: 1,
    updatedAt: 1,
    lastReadAt: null,
    latestAttentionAt: 1,
    ...overrides,
  };
}

function node(
  nodeId: string,
  overrides: Partial<TreeNodeMetadata> = {},
): TreeNodeMetadata {
  return {
    nodeId,
    nodeKind: "accepted",
    localNodeOrder: 2,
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
    logicalTreeId: overrides.logicalTreeId ?? "tree_session_1",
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

function projection(
  threadId: string,
  overrides: Partial<TreeThreadProjection> = {},
): TreeThreadProjection {
  return {
    threadId,
    projectId: "proj_tree",
    executionThreadId: "provider_thread_1",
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
      cachedInputTokens: 12,
      uncachedInputTokens: 3,
      inputTokens: 15,
      outputTokens: 2,
      totalTokens: 17,
      turnId: "turn_thr_root",
      model: "gpt-5.6",
    },
    ...overrides,
  };
}

function turnUsage(
  threadId: string,
  turnId: string,
  overrides: Partial<TreeTurnUsageProjection> = {},
): TreeTurnUsageProjection {
  return {
    threadId,
    turnId,
    usage: {
      state: "available",
      completedTurnCount: 1,
      cachedInputTokens: 12,
      uncachedInputTokens: 3,
      inputTokens: 15,
      outputTokens: 2,
      totalTokens: 17,
      turnId,
      model: "gpt-5.6",
    },
    ...overrides,
  };
}

describe("buildLogicalTree", () => {
  it("uses plugin tree_nodes instead of bb parentThreadId", () => {
    const tree = buildLogicalTree(
      [
        node("thr_root"),
        node("thr_a", {
          parentNodeId: "thr_root",
          sourceThreadId: "thr_root",
          createdAt: 2,
        }),
        node("thr_b", {
          parentNodeId: "thr_root",
          sourceThreadId: "thr_root",
          createdAt: 3,
        }),
      ],
      [
        thread({ id: "thr_root" }),
        // Deliberately a different bb parent: this must not change the
        // Logical Tree edge owned by the plugin.
        thread({ id: "thr_a", parentThreadId: "unrelated_bb_parent" }),
        thread({ id: "thr_b", parentThreadId: null }),
      ],
      [],
    );

    expect(tree).toHaveLength(1);
    expect(tree[0]?.children.map((child) => child.metadata.nodeId)).toEqual([
      "thr_a",
      "thr_b",
    ]);
  });

  it("keeps a corrupted cycle finite", () => {
    const tree = buildLogicalTree(
      [
        node("thr_a", { parentNodeId: "thr_b" }),
        node("thr_b", { parentNodeId: "thr_a" }),
      ],
      [],
      [],
    );
    expect(tree).toEqual([]);
  });
});

describe("authoritative projection state", () => {
  it("prefers a final generated summary without replacing a user override", () => {
    const metadata = node("thr_root", {
      finalSummary: "Final result",
      quickSummary: "Quick topic",
      summaryFallback: "Prompt excerpt",
      summaryOverride: "My wording",
    });

    expect(effectiveNodeSummary(metadata)).toEqual({
      source: "user",
      value: "My wording",
    });
    expect(
      effectiveNodeSummary({ ...metadata, summaryOverride: null }),
    ).toEqual({ source: "final", value: "Final result" });
  });

  it("falls back from persisted rubric narration without rewriting user text", () => {
    const english = node("thr_english", {
      finalSummary:
        "The highest-impact action is explaining transaction embeddings.",
      quickSummary: "Transaction embedding overview",
      summaryFallback: "Prompt excerpt",
    });
    const chinese = node("thr_chinese", {
      finalSummary: "最高影响力的行动是提出交易字段、序列和图建模的落地路线。",
      quickSummary: "交易嵌入的建模路线",
      summaryFallback: "问题摘录",
    });

    expect(effectiveNodeSummary(english)).toEqual({
      source: "quick",
      value: "Transaction embedding overview",
    });
    expect(effectiveNodeSummary(chinese)).toEqual({
      source: "quick",
      value: "交易嵌入的建模路线",
    });
    expect(
      effectiveNodeSummary({
        ...chinese,
        summaryOverride: "我的人工摘要",
      }),
    ).toEqual({ source: "user", value: "我的人工摘要" });
  });

  it("uses the measured projection instead of an absent sidebar usage field", () => {
    const built = buildLogicalTree(
      [node("thr_root")],
      [thread({ id: "thr_root" })],
      [projection("thr_root")],
      [turnUsage("thr_root", "turn_thr_root")],
    );
    const root = built[0]!;

    expect(usageForNode(root)).toMatchObject({
      state: "available",
      cachedInputTokens: 12,
      uncachedInputTokens: 3,
      turnId: "turn_thr_root",
    });
  });

  it("keeps linear Nodes on one bb Thread scoped to their own provider Turn", () => {
    const first = node("node_first", {
      owningThreadId: "thr_root",
      acceptedTurnId: "turn_first",
    });
    const second = node("node_second", {
      owningThreadId: "thr_root",
      acceptedTurnId: "turn_second",
      parentNodeId: first.nodeId,
      createdAt: 2,
    });
    const tree = buildLogicalTree(
      [first, second],
      [thread({ id: "thr_root" })],
      [projection("thr_root")],
      [
        turnUsage("thr_root", "turn_first"),
        turnUsage("thr_root", "turn_second", {
          usage: {
            state: "available",
            completedTurnCount: 1,
            cachedInputTokens: 50,
            uncachedInputTokens: 10,
            inputTokens: 60,
            outputTokens: 5,
            totalTokens: 65,
            turnId: "turn_second",
            model: "gpt-5.6",
          },
        }),
      ],
    );

    expect(usageForNode(tree[0]!)).toMatchObject({
      cachedInputTokens: 12,
      turnId: "turn_first",
    });
    expect(usageForNode(tree[0]!.children[0]!)).toMatchObject({
      cachedInputTokens: 50,
      turnId: "turn_second",
    });
  });

  it("keeps a pending interaction distinct from a running provider state", () => {
    const built = buildLogicalTree(
      [
        node("thr_root", {
          completedEventSeq: null,
          terminalStatus: null,
          readAt: null,
        }),
      ],
      [thread({ id: "thr_root", indicator: "runtime" })],
      [
        projection("thr_root", {
          activeTurn: { turnId: "turn_thr_root", acceptedAt: 1 },
          hasPendingInteraction: true,
        }),
      ],
    );
    expect(runtimeStateOf(built[0]!)).toBe("pending");
  });

  it("attributes a shared execution Thread runtime only to its exact open Turn", () => {
    const first = node("node_first", {
      owningThreadId: "thr_root",
      acceptedTurnId: "turn_first",
      readAt: 1,
      terminalStatus: "completed",
    });
    const second = node("node_second", {
      owningThreadId: "thr_root",
      acceptedTurnId: "turn_second",
      completedEventSeq: null,
      parentNodeId: first.nodeId,
      readAt: null,
      terminalStatus: null,
    });
    const running = buildLogicalTree(
      [first, second],
      [],
      [
        projection("thr_root", {
          activeTurn: { turnId: "turn_second", acceptedAt: 50 },
          runtimeDisplayStatus: "active",
          status: "active",
        }),
      ],
    );
    expect(runtimeStateOf(running[0]!)).toBe("idle");
    expect(runtimeStateOf(running[0]!.children[0]!)).toBe("running");

    const reconnecting = buildLogicalTree(
      [first, second],
      [],
      [
        projection("thr_root", {
          activeTurn: { turnId: "turn_second", acceptedAt: 50 },
          runtimeDisplayStatus: "host-reconnecting",
          status: "active",
        }),
      ],
    );
    expect(runtimeStateOf(reconnecting[0]!)).toBe("idle");
    expect(runtimeStateOf(reconnecting[0]!.children[0]!)).toBe("disconnected");
  });

  it("keeps terminal failure and completed unread on their own Nodes", () => {
    const failed = buildLogicalTree(
      [
        node("node_failed", {
          terminalStatus: "failed",
          readAt: null,
        }),
        node("node_unread", {
          parentNodeId: "node_failed",
          terminalStatus: "completed",
          readAt: null,
        }),
      ],
      [],
      [],
    );
    expect(runtimeStateOf(failed[0]!)).toBe("error");
    expect(runtimeStateOf(failed[0]!.children[0]!)).toBe("unread");
  });

  it("treats a user-stopped Turn as stopped instead of needs-attention", () => {
    const stopped = buildLogicalTree(
      [
        node("node_stopped", {
          terminalStatus: "interrupted",
          readAt: null,
        }),
      ],
      [],
      [],
    );
    expect(runtimeStateOf(stopped[0]!)).toBe("stopped");
  });
});
