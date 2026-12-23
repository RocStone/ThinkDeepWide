import { describe, expect, it } from "vitest";
import {
  exportConversationTreeMarkdown,
  formatConversationPathMarkdown,
  type ConversationExportNode,
} from "./conversation-export.js";

function node(
  nodeId: string,
  parentNodeId: string | null,
  order: number,
  overrides: Partial<ConversationExportNode> = {},
): ConversationExportNode {
  return {
    nodeId,
    parentNodeId,
    order,
    title: `Title ${nodeId}`,
    prompt: `Prompt ${nodeId}`,
    response: `Response ${nodeId}`,
    ...overrides,
  };
}

describe("conversation Markdown export", () => {
  it("formats root through a selected historical Node with explicit User and Assistant turns", () => {
    const markdown = formatConversationPathMarkdown({
      nodes: [
        node("root", null, 1),
        node("selected", "root", 2),
        node("later", "selected", 3),
        node("sibling", "root", 4),
      ],
      targetNodeId: "selected",
    });

    expect(markdown).toContain("### User\n\nPrompt root");
    expect(markdown).toContain("### Assistant\n\nResponse selected");
    expect(markdown).toContain("<!-- Node: root -->");
    expect(markdown).toContain("<!-- Node: selected -->");
    expect(markdown).not.toContain("Prompt later");
    expect(markdown).not.toContain("Prompt sibling");
  });

  it("uses caller-provided Chinese section labels", () => {
    const markdown = formatConversationPathMarkdown({
      labels: { prompt: "用户", response: "助手", conversation: "对话" },
      nodes: [node("root", null, 1)],
      targetNodeId: "root",
    });

    expect(markdown).toContain("# 对话");
    expect(markdown).toContain("### 用户");
    expect(markdown).toContain("### 助手");
  });

  it("exports a fork as maximal single-child-chain files without repeating ancestor content", () => {
    const result = exportConversationTreeMarkdown({
      nodes: [
        node("root", null, 1),
        node("fork", "root", 2),
        node("left", "fork", 3),
        node("left-tip", "left", 4),
        node("right", "fork", 5),
      ],
    });

    expect(result.files.map((file) => file.nodeIds)).toEqual([
      ["root", "fork"],
      ["left", "left-tip"],
      ["right"],
    ]);
    expect(result.files.map((file) => file.path)).toEqual([
      "branches/001.md",
      "branches/002.md",
      "branches/003.md",
    ]);
    expect(result.files[1]).toMatchObject({
      parentFilePath: "branches/001.md",
      parentNodeId: "fork",
    });
    expect(
      result.files
        .slice(1)
        .every((file) => !file.markdown.includes("Prompt root")),
    ).toBe(true);
    expect(
      result.files
        .map((file) => file.markdown)
        .join("\n")
        .match(/Prompt fork/g),
    ).toHaveLength(1);
    expect(result.readme).toContain("[Branch 1](branches/001.md)");
    expect(result.readme).toContain("after `fork`");
  });

  it("keeps a linear tree in one Markdown file", () => {
    const result = exportConversationTreeMarkdown({
      nodes: [
        node("root", null, 1),
        node("middle", "root", 2),
        node("tip", "middle", 3),
      ],
    });

    expect(result.files).toHaveLength(1);
    expect(result.files[0]!.nodeIds).toEqual(["root", "middle", "tip"]);
    expect(result.readme).toContain("maximal continuous single-child chain");
  });

  it.each([
    {
      name: "duplicate IDs",
      nodes: [node("root", null, 1), node("root", null, 2)],
      message: /duplicate Node ID/,
    },
    {
      name: "missing parents",
      nodes: [node("root", null, 1), node("orphan", "missing", 2)],
      message: /missing parent/,
    },
    {
      name: "cycles",
      nodes: [node("root", "loop", 1), node("loop", "root", 2)],
      message: /cycle/,
    },
  ])("rejects $name", ({ nodes, message }) => {
    expect(() => exportConversationTreeMarkdown({ nodes })).toThrow(message);
  });
});
