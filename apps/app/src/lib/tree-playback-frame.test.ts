import { describe, expect, it } from "vitest";
import type {
  TimelineConversationRow,
  TimelineRow,
  TimelineTurnRow,
} from "@bb/server-contract";
import { applyTreePlaybackToTimelineRows } from "./tree-playback-frame.js";

type TimelineUserConversationRow = Extract<
  TimelineConversationRow,
  { role: "user" }
>;
type TimelineAssistantConversationRow = Extract<
  TimelineConversationRow,
  { role: "assistant" }
>;

function userRow(
  turnId: string | null,
  createdAt: number,
  text: string,
): TimelineUserConversationRow {
  return {
    id: `user_${turnId ?? "none"}`,
    threadId: "thr",
    turnId,
    sourceSeqStart: 1,
    sourceSeqEnd: 1,
    startedAt: createdAt,
    createdAt,
    kind: "conversation",
    role: "user",
    text,
    attachments: null,
    initiator: "user",
    senderThreadId: null,
    systemMessageKind: "unlabeled",
    systemMessageSubject: null,
    turnRequest: { isGrouped: false, kind: "message", status: "accepted" },
    mentions: [],
  };
}

function assistantRow(
  turnId: string,
  createdAt: number,
  text: string,
): TimelineAssistantConversationRow {
  return {
    id: `asst_${turnId}`,
    threadId: "thr",
    turnId,
    sourceSeqStart: 2,
    sourceSeqEnd: 3,
    startedAt: createdAt,
    createdAt,
    kind: "conversation",
    role: "assistant",
    text,
    attachments: null,
    turnRequest: null,
  };
}

describe("applyTreePlaybackToTimelineRows", () => {
  it("replays translated prompts and completed answers without changing the recording or duplicating a turn", () => {
    const rows = [
      userRow("t1", 100, "中文问题"),
      assistantRow("t1", 150, "中文过程"),
      assistantRow("t1", 180, "中文答案"),
    ];
    const before = structuredClone(rows);
    const translated = applyTreePlaybackToTimelineRows(rows, {
      generatingTurnId: null,
      revealUntil: 999,
      streamedAssistantText: null,
      experimental_turnText: {
        t1: {
          userPrompt: "English question",
          assistantText: "English process\n\n| A | B |\n|---|---|\n| 1 | 2 |",
        },
      },
    });
    expect(translated.map((row) => ("text" in row ? row.text : ""))).toEqual([
      "English question",
      "English process\n\n| A | B |\n|---|---|\n| 1 | 2 |",
    ]);
    expect(rows).toEqual(before);
    expect(applyTreePlaybackToTimelineRows(rows, null)).toEqual(before);
  });
  it("translates a seed prompt whose turnId is null through the following turn container", () => {
    const seed = userRow(null, 100, "原始提问");
    const turn = {
      id: "turn-t1",
      threadId: "thr",
      turnId: "t1",
      sourceSeqStart: 1,
      sourceSeqEnd: 50,
      startedAt: 100,
      createdAt: 100,
      kind: "turn",
      children: [],
      status: "completed",
    } as unknown as TimelineTurnRow;
    const result = applyTreePlaybackToTimelineRows([seed, turn], {
      generatingTurnId: null,
      revealUntil: 999,
      streamedAssistantText: null,
      experimental_turnText: {
        t1: {
          userPrompt: "Translated seed",
          assistantText: "Translated answer",
        },
      },
    });
    expect(result[0]).toMatchObject({ text: "Translated seed", turnId: null });
    expect(seed.text).toBe("原始提问");
  });
  it("keeps seed prompt translations separate across projected branch threads", () => {
    const root = userRow(null, 100, "root source");
    const branch = {
      ...userRow(null, 200, "branch source"),
      threadId: "branch",
      id: "branch-seed",
    };
    const turn = {
      id: "root-turn",
      threadId: "thr",
      turnId: "t1",
      sourceSeqStart: 1,
      sourceSeqEnd: 50,
      startedAt: 100,
      createdAt: 100,
      kind: "turn",
      children: [],
      status: "completed",
    } as unknown as TimelineTurnRow;
    const branchTurn = {
      ...turn,
      id: "branch-turn",
      threadId: "branch",
      turnId: "t2",
    };
    const rows = applyTreePlaybackToTimelineRows(
      [root, turn, branch, branchTurn],
      {
        generatingTurnId: null,
        revealUntil: 999,
        streamedAssistantText: null,
        experimental_turnText: {
          t1: { userPrompt: "Root English", assistantText: "Root answer" },
          t2: { userPrompt: "Branch English", assistantText: "Branch answer" },
        },
      },
    );
    expect(rows[0]).toMatchObject({ text: "Root English" });
    expect(rows[2]).toMatchObject({ text: "Branch English" });
  });
  it("blanks the timeline when replay has not sent the first prompt", () => {
    const rows = [userRow("t1", 100, "q1"), assistantRow("t1", 150, "a1")];
    expect(
      applyTreePlaybackToTimelineRows(rows, {
        emptyTimeline: true,
        generatingTurnId: null,
        revealUntil: 0,
        streamedAssistantText: null,
      }),
    ).toEqual([]);
  });

  it("hides rows created after revealUntil", () => {
    const rows = [
      userRow("t1", 100, "q1"),
      assistantRow("t1", 150, "a1"),
      userRow("t2", 300, "q2"),
    ];
    expect(
      applyTreePlaybackToTimelineRows(rows, {
        generatingTurnId: null,
        revealUntil: 200,
        streamedAssistantText: null,
        visibleTurnIds: ["t1"],
      }).map((row) => row.id),
    ).toEqual(["user_t1", "asst_t1"]);
  });

  it("keeps ancestor user and assistant messages while the current turn is generating", () => {
    const rows = [
      userRow("t1", 100, "q1"),
      assistantRow("t1", 150, "a1"),
      userRow("t2", 300, "q2"),
      turnRow("t2", 300, 400, null),
      assistantRow("t2", 400, "a2 full"),
    ];
    const mapped = applyTreePlaybackToTimelineRows(rows, {
      displayElapsedMs: 20_000,
      generatingTurnId: "t2",
      revealUntil: 320,
      streamedAssistantText: "a2",
      visibleTurnIds: ["t1", "t2"],
    });
    expect(mapped.map((row) => row.id)).toEqual([
      "user_t1",
      "asst_t1",
      "user_t2",
      "turn_t2",
      "asst_t2",
    ]);
    expect(mapped[1]).toMatchObject({ text: "a1" });
    expect(mapped[4]).toMatchObject({ text: "a2" });
  });

  it("hides under-development feature warnings during replay", () => {
    const rows = [
      userRow("t1", 100, "q1"),
      {
        ...assistantRow("t1", 120, "warn"),
        text: "Under-development features enabled: context_management.",
      },
      assistantRow("t1", 150, "a1"),
    ];
    expect(
      applyTreePlaybackToTimelineRows(rows, {
        generatingTurnId: null,
        hideUnstableWarnings: true,
        revealUntil: 200,
        streamedAssistantText: null,
      }).map((row) => row.id),
    ).toEqual(["user_t1", "asst_t1"]);
  });

  it("truncates the generating assistant message", () => {
    const rows = [
      userRow("t1", 100, "q1"),
      turnRow("t1", 100, 200, null),
      assistantRow("t1", 150, "abcdef"),
    ];
    const mapped = applyTreePlaybackToTimelineRows(rows, {
      generatingTurnId: "t1",
      revealUntil: 200,
      streamedAssistantText: "ab",
    });
    expect(mapped.map((row) => row.kind)).toEqual([
      "conversation",
      "turn",
      "conversation",
    ]);
    expect(mapped[1]).toMatchObject({ kind: "turn", status: "pending" });
    expect(mapped[2]).toMatchObject({
      kind: "conversation",
      text: "ab",
    });
  });

  it("emits the streamed assistant as a sibling so a collapsed turn cannot hide it", () => {
    const startedAt = 1_000;
    const rows: TimelineRow[] = [
      userRow(null, startedAt, "q1"),
      turnRow("t1", startedAt, startedAt + 79_000, null),
      assistantRow(
        "t1",
        startedAt + 79_000,
        "**目前还不能把“GPT-6 Astra 用了 looped Transformer",
      ),
    ];
    const generating = applyTreePlaybackToTimelineRows(rows, {
      displayElapsedMs: 5_000,
      generatingTurnId: "t1",
      revealUntil: startedAt,
      streamedAssistantText: "",
      visibleTurnIds: ["t1"],
    });
    expect(generating.map((row) => row.kind)).toEqual(["conversation", "turn"]);
    expect(
      generating[1] && generating[1].kind === "turn"
        ? generating[1].children
        : null,
    ).toEqual([]);
    const streaming = applyTreePlaybackToTimelineRows(rows, {
      displayElapsedMs: 79_000,
      generatingTurnId: "t1",
      revealUntil: startedAt + 79_000,
      streamedAssistantText: "**目前还不能把",
      visibleTurnIds: ["t1"],
    });
    expect(streaming.map((row) => row.kind)).toEqual([
      "conversation",
      "turn",
      "conversation",
    ]);
    expect(streaming[2]).toMatchObject({
      kind: "conversation",
      text: "目前还不能把",
    });
  });

  it("does not emit a markdown list bullet while the stream is still only * or **", () => {
    const rows = [
      userRow("t1", 100, "q1"),
      turnRow("t1", 100, 200, null),
      assistantRow("t1", 150, "**hello"),
    ];
    for (const stream of ["", "*", "**"]) {
      const mapped = applyTreePlaybackToTimelineRows(rows, {
        generatingTurnId: "t1",
        revealUntil: 200,
        streamedAssistantText: stream,
      });
      expect(mapped.map((row) => row.kind)).toEqual(["conversation", "turn"]);
    }
  });
});

function turnRow(
  turnId: string,
  startedAt: number,
  completedAt: number,
  children: TimelineRow[] | null,
): TimelineTurnRow {
  return {
    id: `turn_${turnId}`,
    threadId: "thr",
    turnId,
    sourceSeqStart: 1,
    sourceSeqEnd: 3,
    startedAt,
    createdAt: startedAt,
    kind: "turn",
    status: "completed",
    summaryCount: 1,
    completedAt,
    children,
  };
}

function turnClockMs(row: TimelineRow | undefined): number | null {
  if (row === undefined || row.kind !== "turn") return null;
  if (row.completedAt === null) return null;
  return row.completedAt - row.startedAt;
}

describe("playback working clock on historical turns", () => {
  const recordedMs = 79_000;
  const startedAt = 1_700_000_000_000;
  const rows = [
    turnRow("t1", startedAt, startedAt + recordedMs, [
      userRow("t1", startedAt, "q1"),
      assistantRow("t1", startedAt + recordedMs, "full assistant"),
    ]),
  ];

  it("does not show the recorded 1m 19s at the first generate frame", () => {
    const mapped = applyTreePlaybackToTimelineRows(rows, {
      displayElapsedMs: 0,
      generatingTurnId: "t1",
      revealUntil: startedAt,
      streamedAssistantText: "",
      visibleTurnIds: ["t1"],
    });
    expect(mapped[0]).toMatchObject({ kind: "turn", status: "pending" });
    expect(turnClockMs(mapped[0])).toBe(0);
    expect(
      mapped[0] && mapped[0].kind === "turn" ? mapped[0].children : null,
    ).toEqual([userRow("t1", startedAt, "q1")]);
  });

  it("advances the pending Working clock to the directed display elapsed", () => {
    const mapped = applyTreePlaybackToTimelineRows(rows, {
      displayElapsedMs: 40_000,
      generatingTurnId: "t1",
      revealUntil: startedAt + 40_000,
      streamedAssistantText: "",
      visibleTurnIds: ["t1"],
    });
    expect(mapped[0]).toMatchObject({ kind: "turn", status: "pending" });
    expect(turnClockMs(mapped[0])).toBe(40_000);
    expect(turnClockMs(mapped[0])).not.toBe(recordedMs);
  });

  it("treats a missing displayElapsedMs as 0 instead of the historical duration", () => {
    const mapped = applyTreePlaybackToTimelineRows(rows, {
      generatingTurnId: "t1",
      revealUntil: startedAt,
      streamedAssistantText: "",
      visibleTurnIds: ["t1"],
    });
    expect(mapped[0]).toMatchObject({ kind: "turn", status: "pending" });
    expect(turnClockMs(mapped[0])).toBe(0);
  });
});
