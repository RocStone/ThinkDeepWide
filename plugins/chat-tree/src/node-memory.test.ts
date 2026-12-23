import { describe, expect, it } from "vitest";
import type { TreeNodeMetadata } from "./rpc.js";
import {
  buildNodeMemoryDirectory,
  NODE_MEMORY_DIRECTORY_MAX_CHARS,
  NODE_MEMORY_RESPONSE_BLOCK_MAX_CHARS,
  searchNodeMemoryLexically,
  splitNodeMemoryResponse,
} from "./node-memory.js";

function node(
  nodeId: string,
  overrides: Partial<TreeNodeMetadata> = {},
): TreeNodeMetadata {
  return {
    nodeId,
    nodeKind: "accepted",
    localNodeOrder: 1,
    logicalTreeId: "tree_1",
    treeRootThreadId: "thread_root",
    parentNodeId: null,
    owningThreadId: "thread_root",
    timelineThreadId: "thread_root",
    copiedFromNodeId: null,
    acceptedTurnId: `turn_${nodeId}`,
    acceptedEventSeq: 1,
    acceptedAt: 1_000,
    completedAt: 2_000,
    completedEventSeq: 2,
    terminalStatus: "completed",
    readAt: 1,
    acceptedRequestId: `request_${nodeId}`,
    acceptedRequestSeq: 1,
    executionThreadId: "execution_root",
    sourceThreadId: null,
    sourceSeqEnd: null,
    label: null,
    conclusion: null,
    quickSummary: null,
    summaryFallback: null,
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
    ...overrides,
  };
}

describe("Node Memory projections", () => {
  it("names the four native tools and forbids shell or CLI lookups", () => {
    const directory = buildNodeMemoryDirectory({
      nodes: [node("node_1", { finalSummary: "Cache lineage" })],
      selectedNodeId: "node_1",
    });
    expect(directory.text).toContain("search_node_memory_index");
    expect(directory.text).toContain("read_node_memory_detail");
    expect(directory.text).toContain("search_node_response");
    expect(directory.text).toContain("read_node_response");
    expect(directory.text).toContain("Do not use shell, AGENTS.md");
    expect(directory.text).toContain("tdw chat-tree");
  });

  it("builds a deterministic, selected-first bounded Directory and leaves omissions searchable", () => {
    const nodes = Array.from({ length: 24 }, (_, index) =>
      node(`node_${String(index).padStart(2, "0")}`, {
        localNodeOrder: index,
        finalSummary: `Summary ${index} ${"context ".repeat(80)}`,
        humanLabels: [index % 2 === 0 ? "研究" : "analysis"],
        updatedAt: 10_000 - index,
      }),
    );
    const first = buildNodeMemoryDirectory({
      nodes,
      selectedNodeId: "node_17",
    });
    const second = buildNodeMemoryDirectory({
      nodes: [...nodes].reverse(),
      selectedNodeId: "node_17",
    });

    expect(first).toEqual(second);
    expect(first.text.length).toBeLessThanOrEqual(
      NODE_MEMORY_DIRECTORY_MAX_CHARS,
    );
    expect(first.text.indexOf("## Node node_17")).toBeLessThan(
      first.text.indexOf("## Node node_00"),
    );
    expect(first.omittedNodeCount).toBeGreaterThan(0);

    const matches = searchNodeMemoryLexically({
      candidates: nodes.map((item) => ({
        nodeId: item.nodeId,
        text: item.finalSummary ?? "",
      })),
      limit: 8,
      terms: "Summary 23",
    });
    expect(matches.map((match) => match.nodeId)).toContain("node_23");
  });

  it("keeps formal Markdown blocks ordered and searches CJK/English text lexically", () => {
    const blocks = splitNodeMemoryResponse({
      nodeId: "node_1",
      responseIdentity: "turn_1:9",
      text: [
        "# Result",
        "",
        "The cache plan is ready.",
        "",
        "- 保留会话身份",
        "- 清理删除分支",
        "",
        "```ts",
        "const stable = true;",
        "```",
        "",
        "$$",
        "x = y",
        "$$",
      ].join("\n"),
    });

    expect(blocks.map((block) => block.kind)).toEqual([
      "heading",
      "paragraph",
      "list",
      "code",
      "math",
    ]);
    expect(blocks.map((block) => block.blockId)).toEqual([
      "node_1:turn_1:9:1",
      "node_1:turn_1:9:2",
      "node_1:turn_1:9:3",
      "node_1:turn_1:9:4",
      "node_1:turn_1:9:5",
    ]);
    expect(
      searchNodeMemoryLexically({
        candidates: blocks,
        limit: 8,
        terms: "会话 cache",
      }).map((block) => block.kind),
    ).toEqual(expect.arrayContaining(["list", "paragraph"]));
    expect(
      searchNodeMemoryLexically({
        candidates: blocks,
        limit: 8,
        terms: "",
      }),
    ).toEqual([]);
    expect(
      searchNodeMemoryLexically({
        candidates: blocks,
        limit: 8,
        terms: "   ",
      }),
    ).toEqual([]);
  });

  it("splits a long formal block without truncating its searchable response text", () => {
    const text = "formal-response ".repeat(400);
    const blocks = splitNodeMemoryResponse({
      nodeId: "node_long",
      responseIdentity: "turn_long:9",
      text,
    });

    expect(blocks.length).toBeGreaterThan(1);
    expect(
      blocks.every(
        (block) => block.text.length <= NODE_MEMORY_RESPONSE_BLOCK_MAX_CHARS,
      ),
    ).toBe(true);
    expect(blocks.map((block) => block.text).join("")).toBe(text.trim());
  });
});
