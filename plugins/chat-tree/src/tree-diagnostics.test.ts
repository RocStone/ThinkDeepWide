import { describe, expect, it } from "vitest";
import type {
  TreeNodeMetadata,
  TreeThreadProjection,
  TreeTurnUsageProjection,
} from "./rpc.js";
import {
  buildTreeNodeDiagnostics,
  compactHelperTokenTotal,
  compactNodeHelperTokenTotal,
} from "./tree-diagnostics.js";

const node: TreeNodeMetadata = {
  nodeId: "node_1",
  nodeKind: "accepted",
  localNodeOrder: 1,
  logicalTreeId: "logical_tree_1",
  treeRootThreadId: "thr_root",
  parentNodeId: null,
  owningThreadId: "thr_root",
  timelineThreadId: "thr_root",
  copiedFromNodeId: null,
  acceptedTurnId: "turn_1",
  acceptedEventSeq: 3,
  acceptedAt: 1_000,
  completedAt: 2_000,
  completedEventSeq: 4,
  terminalStatus: "completed",
  readAt: 5,
  acceptedRequestId: "request_1",
  acceptedRequestSeq: 2,
  executionThreadId: "exec_1",
  sourceThreadId: null,
  sourceSeqEnd: null,
  label: "Prompt text must not be copied here",
  conclusion: "Nor should this note be copied here",
  quickSummary: "Summary is product metadata, not diagnostics",
  summaryFallback: null,
  summaryOverride: null,
  quickSummaryState: "succeeded",
  quickSummaryModel: "gpt-5.6-luna",
  quickSummaryUsage: {
    cachedInputTokens: 3,
    inputTokens: 8,
    outputTokens: 2,
    totalTokens: 10,
  },
  finalSummary: null,
  finalDetail: null,
  suggestedLabels: [],
  humanLabels: [],
  finalEnrichmentState: "succeeded",
  finalEnrichmentModel: "gpt-5.6-luna",
  finalEnrichmentUsage: {
    cachedInputTokens: 1,
    inputTokens: 4,
    outputTokens: 3,
    totalTokens: 7,
  },
  createdAt: 1,
  updatedAt: 2,
};

const projection: TreeThreadProjection = {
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
  backendSession: { state: "established", value: "session_1" },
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
};

const turnUsage: TreeTurnUsageProjection = {
  threadId: "thr_root",
  turnId: "turn_1",
  usage: projection.usage,
};

describe("buildTreeNodeDiagnostics", () => {
  it("keeps exact accepted-Turn accounting and safe lineage identities without prompt metadata", () => {
    const [diagnostic] = buildTreeNodeDiagnostics(
      [node],
      [projection],
      [turnUsage],
    );

    expect(diagnostic).toMatchObject({
      logicalTreeId: "logical_tree_1",
      nodeId: "node_1",
      bbThreadId: "thr_root",
      executionThreadId: "exec_1",
      acceptedTurnId: "turn_1",
      acceptedRequestId: "request_1",
      backendSession: { state: "established", value: "session_1" },
      mainTurnUsage: { cachedInputTokens: 1_200, uncachedInputTokens: 30 },
      helpers: [
        { kind: "quick-summary", usage: { inputTokens: 8, totalTokens: 10 } },
        { kind: "final-enrichment", usage: { inputTokens: 4, totalTokens: 7 } },
      ],
    });
    expect(diagnostic.promptCache).toEqual({
      group: { state: "unavailable" },
      key: { state: "unavailable" },
    });
    expect(JSON.stringify(diagnostic)).not.toContain("Prompt text");
    expect(JSON.stringify(diagnostic)).not.toContain("Summary is product");
    expect(JSON.stringify(diagnostic)).not.toContain("Nor should this note");
  });

  it("uses explicit unavailable and not-established states when no Server projection exists", () => {
    const [diagnostic] = buildTreeNodeDiagnostics([node], [], []);

    expect(diagnostic.backendSession).toEqual({ state: "not-established" });
    expect(diagnostic.mainTurnUsage).toMatchObject({
      state: "unavailable",
      cachedInputTokens: null,
      uncachedInputTokens: null,
    });
  });
});

describe("compact helper token totals", () => {
  it("prefers totalTokens and never invents a zero from missing telemetry", () => {
    expect(
      compactHelperTokenTotal({
        cachedInputTokens: null,
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
      }),
    ).toBeNull();
    expect(
      compactHelperTokenTotal({
        cachedInputTokens: 3,
        inputTokens: 8,
        outputTokens: 2,
        totalTokens: 10,
      }),
    ).toBe(10);
    expect(
      compactHelperTokenTotal({
        cachedInputTokens: 3,
        inputTokens: 8,
        outputTokens: 2,
        totalTokens: null,
      }),
    ).toBe(10);
  });

  it("sums available helper runs for the compact Node metric", () => {
    expect(
      compactNodeHelperTokenTotal({
        quickSummaryUsage: {
          cachedInputTokens: null,
          inputTokens: 8,
          outputTokens: 2,
          totalTokens: null,
        },
        finalEnrichmentUsage: {
          cachedInputTokens: null,
          inputTokens: 4,
          outputTokens: 3,
          totalTokens: null,
        },
      }),
    ).toBe(17);
    expect(
      compactNodeHelperTokenTotal({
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
      }),
    ).toBeNull();
  });
});
