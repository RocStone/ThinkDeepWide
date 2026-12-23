import { describe, expect, it } from "vitest";
import type { PluginThreadConversationSelection } from "@get-bb/plugin-sdk";
import {
  branchThreadIdFromRpcResult,
  buildHistoricalBranchRpcRequest,
  selectionForHistoricalBranchThread,
} from "./threadHistoricalBranchSend";

const selection: PluginThreadConversationSelection = {
  rootThreadId: "thr_root",
  selectedNodeId: "node_historical",
  activeThreadId: "thr_root",
  segments: [{ threadId: "thr_root", throughSequence: 42 }],
  experimental_branchOnSend: {
    pluginId: "chat-tree",
    method: "forkNode",
    parentNodeId: "node_historical",
    sourceSeqEnd: 42,
  },
};

describe("historical branch Composer relay", () => {
  it("relays the text to the selected plugin and switches only the active branch Thread", () => {
    expect(
      buildHistoricalBranchRpcRequest({
        input: [{ type: "text", text: "Explore this path.", mentions: [] }],
        operationId: "op_historical",
        selection,
      }),
    ).toEqual({
      pluginId: "chat-tree",
      method: "forkNode",
      input: {
        activeThreadId: "thr_root",
        operationId: "op_historical",
        parentNodeId: "node_historical",
        prompt: "Explore this path.",
        mentions: [],
        sourceSeqEnd: 42,
        sourceThreadId: "thr_root",
        title: null,
      },
    });
    expect(
      selectionForHistoricalBranchThread(
        selection,
        branchThreadIdFromRpcResult({ threadId: "thr_hidden_branch" }),
      ),
    ).toEqual({
      rootThreadId: "thr_root",
      selectedNodeId: "node_historical",
      activeThreadId: "thr_hidden_branch",
      segments: [
        { threadId: "thr_root", throughSequence: 42 },
        { threadId: "thr_hidden_branch", throughSequence: null },
      ],
    });
  });

  it("binds the selected historical segment instead of the active thread", () => {
    const result = buildHistoricalBranchRpcRequest({
      input: [{ type: "text", text: "Branch here", mentions: [] }],
      operationId: "op_nested",
      selection: {
        ...selection,
        activeThreadId: "thr_running",
        segments: [
          { threadId: "thr_root", throughSequence: 10 },
          { threadId: "thr_ancestor", throughSequence: 42 },
        ],
      },
    });
    expect(result.input.sourceThreadId).toBe("thr_ancestor");
    expect(() =>
      buildHistoricalBranchRpcRequest({
        input: [{ type: "text", text: "Branch here", mentions: [] }],
        operationId: "op_empty",
        selection: { ...selection, segments: [] },
      }),
    ).toThrow();
  });

  it("rejects non-text input rather than silently losing an attachment", () => {
    expect(() =>
      buildHistoricalBranchRpcRequest({
        input: [
          { type: "text", text: "Keep this attachment.", mentions: [] },
          { type: "localFile", path: "/tmp/spec.md" },
        ],
        operationId: "op_historical",
        selection,
      }),
    ).toThrow("one text prompt");
  });

  it("reports historical branch failures in the selected product language", () => {
    expect(() =>
      buildHistoricalBranchRpcRequest({
        input: [
          { type: "text", text: "保留附件。", mentions: [] },
          { type: "localFile", path: "/tmp/spec.md" },
        ],
        operationId: "op_historical_zh",
        selection,
        locale: "zh-Hans",
      }),
    ).toThrow("请移除附件后重试");
    expect(() => branchThreadIdFromRpcResult(null, "zh-Hans")).toThrow(
      "未返回 Thread 标识",
    );
  });

  it("preserves text-mention identity for the selected plugin branch", () => {
    const mention = {
      start: 0,
      end: 6,
      resource: {
        kind: "plugin" as const,
        pluginId: "chat-tree",
        itemId: "tree-nodes:node_sibling",
        label: "Sibling",
      },
    };
    expect(
      buildHistoricalBranchRpcRequest({
        input: [
          { type: "text", text: "@Sibling continue", mentions: [mention] },
        ],
        operationId: "op_historical_mention",
        selection,
      }).input,
    ).toMatchObject({
      prompt: "@Sibling continue",
      mentions: [mention],
    });
  });
});
