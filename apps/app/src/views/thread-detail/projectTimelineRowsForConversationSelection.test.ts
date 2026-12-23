import { describe, expect, it } from "vitest";
import type { TimelineUserConversationRow } from "@bb/server-contract";
import type { PluginThreadConversationSelection } from "@get-bb/plugin-sdk";
import {
  conversationSelectionSurfaceKey,
  projectTimelineRowsForConversationSelection,
} from "./projectTimelineRowsForConversationSelection.js";

function userRow(
  id: string,
  threadId: string,
  sourceSeq: number,
): TimelineUserConversationRow {
  return {
    id,
    kind: "conversation",
    role: "user",
    threadId,
    turnId: null,
    sourceSeqStart: sourceSeq,
    sourceSeqEnd: sourceSeq,
    startedAt: 1,
    createdAt: 1,
    text: id,
    mentions: [],
    attachments: null,
    initiator: "user",
    senderThreadId: null,
    systemMessageKind: "unlabeled",
    systemMessageSubject: null,
    turnRequest: { isGrouped: false, kind: "message", status: "accepted" },
  };
}

const selection: PluginThreadConversationSelection = {
  rootThreadId: "thr_root",
  selectedNodeId: "node_first",
  activeThreadId: "thr_root",
  segments: [{ threadId: "thr_root", throughSequence: 3 }],
};

describe("projectTimelineRowsForConversationSelection", () => {
  it("keeps only the root-to-node prefix on the same Thread", () => {
    const first = userRow("hi", "thr_root", 2);
    const second = userRow("hellow", "thr_root", 5);
    const projected = projectTimelineRowsForConversationSelection(
      new Map([["thr_root", [first, second]]]),
      selection,
      [first, second],
    );
    expect(projected.map((row) => row.id)).toEqual(["hi"]);
  });

  it("stitches a hidden-branch suffix after the ancestor prefix", () => {
    const root = userRow("root", "thr_root", 2);
    const laterSibling = userRow("sibling", "thr_root", 8);
    const branch = userRow("branch", "thr_hidden", 4);
    const projected = projectTimelineRowsForConversationSelection(
      new Map([
        ["thr_root", [root, laterSibling]],
        ["thr_hidden", [branch]],
      ]),
      {
        ...selection,
        activeThreadId: "thr_hidden",
        segments: [
          { threadId: "thr_root", throughSequence: 3 },
          { threadId: "thr_hidden", throughSequence: 4 },
        ],
      },
      [root, laterSibling],
    );
    expect(projected.map((row) => row.id)).toEqual(["root", "branch"]);
  });

  it("keeps duplicate prefix segments in their declared order", () => {
    const first = userRow("first", "thr_root", 2);
    const second = userRow("second", "thr_root", 4);
    const third = userRow("third", "thr_root", 6);
    const duplicateSelection = {
      ...selection,
      selectedNodeId: "node_second_prefix",
      segments: [
        { threadId: "thr_root", throughSequence: 2 },
        { threadId: "thr_root", throughSequence: 4 },
        { threadId: "thr_root", throughSequence: 6 },
      ],
    };
    const projected = projectTimelineRowsForConversationSelection(
      new Map([["thr_root", [first, second, third]]]),
      duplicateSelection,
      [],
    );

    expect(projected.map((row) => row.id)).toEqual([
      first.id,
      second.id,
      third.id,
    ]);
    expect(conversationSelectionSurfaceKey(duplicateSelection)).toContain(
      "node_second_prefix",
    );
  });
});
