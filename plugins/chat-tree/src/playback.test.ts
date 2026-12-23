import { describe, expect, it } from "vitest";
import {
  assistantStreamDurationMs,
  buildPlaybackSchedule,
  chatTreePlaybackAvailable,
  compressedGenerateMs,
  directedPlaybackWaves,
  effectivePlaybackElapsedMs,
  playbackClockIsArmed,
  playbackFilmElapsedMs,
  playbackPlainCardText,
  PLAYBACK_OPENING_HOLD_MS,
  PLAYBACK_SPEEDS,
  PLAYBACK_STREAM_CHARS_PER_SEC,
  snapshotPlayback,
  sortPlaybackNodes,
  treePlaybackFrameFromSnapshot,
  typeDurationMs,
  type PlaybackDirectorTiming,
  type PlaybackNodeInput,
} from "./playback.js";

function node(
  nodeId: string,
  overrides: Partial<PlaybackNodeInput> = {},
): PlaybackNodeInput {
  return {
    assistantText: "abcd",
    acceptedAt: 1_000,
    acceptedTurnId: `turn_${nodeId}`,
    cachedInputTokens: 10,
    completedAt: 1_400,
    helperInputTokens: 2,
    nodeId,
    parentNodeId: null,
    uncachedInputTokens: 5,
    userPrompt: "ask",
    ...overrides,
  };
}

describe("chatTreePlaybackAvailable", () => {
  it("is off in a packaged environment without the override", () => {
    expect(chatTreePlaybackAvailable({})).toBe(false);
  });

  it("is on when the source launcher set BB_DEV_APP_PORT", () => {
    expect(chatTreePlaybackAvailable({ BB_DEV_APP_PORT: "4173" })).toBe(true);
  });

  it("honors an explicit override for tests", () => {
    expect(chatTreePlaybackAvailable({ BB_CHAT_TREE_PLAYBACK: "1" })).toBe(
      true,
    );
    expect(
      chatTreePlaybackAvailable({
        BB_CHAT_TREE_PLAYBACK: "0",
        BB_DEV_APP_PORT: "4173",
      }),
    ).toBe(false);
  });
});

describe("directedPlaybackWaves", () => {
  it("stages root, then siblings, then one continuation each", () => {
    const root = node("root", { acceptedAt: 1_000, completedAt: 2_000 });
    const a = node("a", {
      acceptedAt: 3_000,
      completedAt: 4_000,
      parentNodeId: "root",
    });
    const b = node("b", {
      acceptedAt: 5_000,
      completedAt: 6_000,
      parentNodeId: "root",
    });
    const a1 = node("a1", {
      acceptedAt: 7_000,
      completedAt: 8_000,
      parentNodeId: "a",
    });
    const last = node("last", {
      acceptedAt: 9_000,
      completedAt: 10_000,
      parentNodeId: "b",
    });
    expect(
      directedPlaybackWaves([root, a, b, a1, last]).map((wave) =>
        wave.map((item) => item.nodeId),
      ),
    ).toEqual([["root"], ["a", "b"], ["a1", "last"]]);
  });
});

describe("snapshotPlayback", () => {
  it("returns an empty snapshot for no nodes", () => {
    expect(snapshotPlayback([], 10).visibleNodeIds).toEqual([]);
    expect(snapshotPlayback([], 10).composerText).toBe("");
    expect(snapshotPlayback([], 10).selectedNodeId).toBeNull();
  });

  it("ignores nodes without an accepted time", () => {
    const skipped = node("skip", { acceptedAt: 0, assistantText: "nope" });
    expect(sortPlaybackNodes([skipped])).toEqual([]);
    expect(snapshotPlayback([skipped], 50).visibleNodeIds).toEqual([]);
  });

  it("holds an empty stage for 3s after play, then types the first prompt", () => {
    const root = node("root", {
      userPrompt: "你好ab",
      assistantText: "R",
      acceptedAt: 10_000,
      completedAt: 11_000,
    });
    const typeMs = typeDurationMs("你好ab");
    const start = snapshotPlayback([root], 0);
    expect(start.visibleNodeIds).toEqual([]);
    expect(start.phase).toBe("idle");
    expect(start.composerText).toBe("");
    expect(start.selectedNodeId).toBeNull();
    const hold = snapshotPlayback([root], PLAYBACK_OPENING_HOLD_MS);
    expect(hold.visibleNodeIds).toEqual([]);
    expect(hold.phase).toBe("type");
    expect(hold.composerText).toBe("");
    const mid = snapshotPlayback(
      [root],
      PLAYBACK_OPENING_HOLD_MS + Math.floor(typeMs / 2),
    );
    expect(mid.visibleNodeIds).toEqual([]);
    expect(mid.phase).toBe("type");
    expect(mid.composerText.length).toBeGreaterThan(0);
    expect("你好ab".startsWith(mid.composerText)).toBe(true);
    const sent = snapshotPlayback([root], PLAYBACK_OPENING_HOLD_MS + typeMs);
    expect(sent.visibleNodeIds).toEqual(["root"]);
    expect(sent.visibleTurnIds).toEqual(["turn_root"]);
    expect(treePlaybackFrameFromSnapshot(sent).visibleTurnIds).toEqual([
      "turn_root",
    ]);
    expect(sent.composerText).toBe("");
    expect(sent.phase).toBe("generate");
    expect(sent.selectedNodeId).toBe("root");
    expect(sent.generatingNodeIds).toEqual(["root"]);
    expect(sent.streamedAssistantText).toBe("");
    expect(sent.displayElapsedByNodeId.root).toBe(0);
    expect(treePlaybackFrameFromSnapshot(sent).displayElapsedMs).toBe(0);
  });

  it("counts the original generate clock from 0 instead of snapping to the recorded duration", () => {
    const originalMs = 79_000;
    const root = node("root", {
      userPrompt: "q",
      assistantText: "你好ab",
      acceptedAt: 1_000,
      completedAt: 1_000 + originalMs,
    });
    const sendAt = PLAYBACK_OPENING_HOLD_MS + typeDurationMs("q");
    const compressed = compressedGenerateMs(root);
    const samples: number[] = [];
    for (let t = sendAt; t < sendAt + compressed; t += 50) {
      const snap = snapshotPlayback([root], t);
      const frame = treePlaybackFrameFromSnapshot(snap);
      expect(snap.streamedAssistantText).toBe("");
      expect(frame.streamedAssistantText).toBe("");
      expect(frame.generatingTurnId).toBe("turn_root");
      expect(frame.displayElapsedMs).toBe(snap.displayElapsedByNodeId.root);
      samples.push(frame.displayElapsedMs ?? -1);
    }
    expect(samples[0]).toBe(0);
    expect(samples.at(-1)!).toBeGreaterThan(originalMs * 0.9);
    expect(samples.at(-1)!).toBeLessThanOrEqual(originalMs);
    for (let index = 1; index < samples.length; index += 1) {
      expect(samples[index]!).toBeGreaterThanOrEqual(samples[index - 1]!);
    }
    const early = samples[Math.min(4, samples.length - 1)]!;
    expect(early).toBeLessThan(originalMs * 0.15);
    const mid = snapshotPlayback([root], sendAt + Math.floor(compressed / 2));
    expect(mid.displayElapsedByNodeId.root).toBeGreaterThan(originalMs * 0.35);
    expect(mid.displayElapsedByNodeId.root).toBeLessThan(originalMs * 0.65);
    expect(mid.streamedAssistantText).toBe("");
    const generateEnd = snapshotPlayback([root], sendAt + compressed);
    expect(generateEnd.displayElapsedByNodeId.root).toBe(originalMs);
    expect(generateEnd.streamedAssistantText).toBe("");
  });

  it("compresses generate waits and skips idle before the next sibling", () => {
    const root = node("root", {
      acceptedAt: 1_000,
      completedAt: 11_000,
      userPrompt: "a",
      assistantText: "R",
    });
    const child = node("child", {
      acceptedAt: 80_000,
      completedAt: 90_000,
      parentNodeId: "root",
      userPrompt: "b",
      assistantText: "C",
    });
    const schedule = buildPlaybackSchedule([root, child]);
    expect(schedule.durationMs).toBeLessThan(80_000 - 1_000);
    expect(compressedGenerateMs(root)).toBe(1_000);
    const afterRootSend = snapshotPlayback(
      [root, child],
      PLAYBACK_OPENING_HOLD_MS + typeDurationMs("a"),
    );
    expect(afterRootSend.visibleNodeIds).toEqual(["root"]);
    const done = snapshotPlayback([root, child], schedule.durationMs);
    expect(done.visibleNodeIds).toEqual(["root", "child"]);
    expect(done.streamedTextByNodeId.root).toBe("R");
    expect(done.streamedTextByNodeId.child).toBe("C");
  });

  it("types and sends a sibling while the previous sibling is still streaming", () => {
    const root = node("root", {
      acceptedAt: 1_000,
      completedAt: 1_200,
      userPrompt: "root",
      assistantText: "R",
    });
    const left = node("left", {
      acceptedAt: 2_000,
      completedAt: 22_000,
      parentNodeId: "root",
      userPrompt: "left-prompt",
      assistantText: "L".repeat(80),
    });
    const right = node("right", {
      acceptedAt: 20_000,
      completedAt: 30_000,
      parentNodeId: "root",
      userPrompt: "right-prompt",
      assistantText: "R2",
    });
    const timing: PlaybackDirectorTiming = { allowConcurrentSiblings: true };
    const schedule = buildPlaybackSchedule([root, left, right], 0, timing);
    const leftWindow = schedule.windows.find(
      (window) => window.node.nodeId === "left",
    )!;
    const rightWindow = schedule.windows.find(
      (window) => window.node.nodeId === "right",
    )!;
    expect(rightWindow.typeStart).toBeGreaterThanOrEqual(leftWindow.sendAt);
    expect(rightWindow.typeStart).toBeLessThan(leftWindow.streamEnd);
    expect(schedule.durationMs).toBe(leftWindow.streamEnd);
    const duringRightType = snapshotPlayback(
      [root, left, right],
      rightWindow.typeStart + 10,
      {
        timing,
      },
    );
    expect(duringRightType.visibleNodeIds).toEqual(["root", "left"]);
    expect(duringRightType.generatingNodeIds).toEqual(["left"]);
    expect(duringRightType.selectedNodeId).toBe("root");
    const bothGenerating = snapshotPlayback(
      [root, left, right],
      rightWindow.sendAt,
      {
        timing,
      },
    );
    expect(bothGenerating.visibleNodeIds).toEqual(["root", "left", "right"]);
    expect(bothGenerating.generatingNodeIds).toEqual(["left", "right"]);
  });

  it("waits for a direct parent response before starting any child", () => {
    const root = node("root", {
      assistantText: "R".repeat(80),
      completedAt: 1_400,
      userPrompt: "root",
    });
    const child = node("child", {
      assistantText: "C",
      completedAt: 2_000,
      parentNodeId: "root",
      userPrompt: "child",
    });
    const schedule = buildPlaybackSchedule([root, child]);
    const rootWindow = schedule.windows.find(
      (window) => window.node.nodeId === "root",
    )!;
    const childWindow = schedule.windows.find(
      (window) => window.node.nodeId === "child",
    )!;
    expect(childWindow.selectStart).toBeGreaterThanOrEqual(
      rootWindow.streamEnd,
    );
  });

  it("accepts director defaults and per-node timing without changing snapshot fields", () => {
    const root = node("root", {
      assistantText: "R".repeat(100),
      completedAt: 11_000,
      userPrompt: "q".repeat(200),
    });
    const timing: PlaybackDirectorTiming = {
      generateCompress: 100,
      openingHoldMs: 125,
      responseCharsPerSecond: 250,
      typeCharsPerSecond: 100,
      nodeTimingById: {
        root: {
          generateWaitMs: 321,
          responseCharsPerSecond: 500,
          typeCharsPerSecond: 400,
        },
      },
    };
    const schedule = buildPlaybackSchedule([root], 0, timing);
    const window = schedule.windows[0]!;
    expect(window.selectStart).toBe(125);
    expect(window.sendAt - window.typeStart).toBe(500);
    expect(window.generateEnd - window.sendAt).toBe(321);
    expect(window.streamEnd - window.generateEnd).toBe(200);
    const snapshot = snapshotPlayback([root], window.sendAt, { timing });
    expect(snapshot.generatingNodeIds).toEqual(["root"]);
    expect(snapshot.durationMs).toBe(schedule.durationMs);
  });

  it("scales the on-card elapsed to the original generate duration at 10x", () => {
    const root = node("root", {
      userPrompt: "q",
      assistantText: "你好ab",
      acceptedAt: 1_000,
      completedAt: 11_000,
    });
    const sendAt = PLAYBACK_OPENING_HOLD_MS + typeDurationMs("q");
    const half = snapshotPlayback(
      [root],
      sendAt + Math.floor(compressedGenerateMs(root) / 2),
    );
    expect(half.displayElapsedByNodeId.root).toBeGreaterThan(3_000);
    expect(half.displayElapsedByNodeId.root).toBeLessThan(8_000);
    expect(half.streamedAssistantText).toBe("");
    const streaming = snapshotPlayback(
      [root],
      sendAt +
        compressedGenerateMs(root) +
        Math.floor(assistantStreamDurationMs(root) / 2),
    );
    expect(streaming.generatingNodeId).toBe("root");
    expect(streaming.streamedAssistantText.length).toBeGreaterThan(0);
    expect("你好ab".startsWith(streaming.streamedAssistantText)).toBe(true);
  });

  it("reveals incoming references one at a time after the last node streams", () => {
    const root = node("root", {
      userPrompt: "q",
      assistantText: "R",
      acceptedAt: 1_000,
      completedAt: 1_400,
    });
    const schedule = buildPlaybackSchedule([root], 3);
    expect(
      snapshotPlayback([root], schedule.referenceStartMs, {
        incomingReferenceCount: 3,
      }).revealedReferenceCount,
    ).toBe(0);
    expect(
      snapshotPlayback([root], schedule.durationMs, {
        incomingReferenceCount: 3,
      }).revealedReferenceCount,
    ).toBe(3);
  });

  it("copies stored cache onto visible nodes", () => {
    const root = node("root", {
      cachedInputTokens: 99,
      uncachedInputTokens: 3,
      helperInputTokens: 7,
      userPrompt: "a",
      assistantText: "b",
      acceptedAt: 1_000,
      completedAt: 1_010,
    });
    const snap = snapshotPlayback(
      [root],
      PLAYBACK_OPENING_HOLD_MS + typeDurationMs("a") + 20,
    );
    expect(snap.cacheByNodeId.root).toEqual({
      cachedInputTokens: 99,
      helperInputTokens: 7,
      uncachedInputTokens: 3,
    });
  });
});

describe("playbackPlainCardText", () => {
  it("strips unmatched emphasis so generating cards do not show raw markdown", () => {
    expect(playbackPlainCardText("**目前还不能把")).toBe("目前还不能把");
    expect(playbackPlainCardText("**对，你理解对了。** 补上")).toBe(
      "对，你理解对了。 补上",
    );
    expect(
      playbackPlainCardText("已整理成文档：**[笔记](/tmp/note.md)**"),
    ).toBe("已整理成文档：笔记");
  });
});

describe("directed film rates", () => {
  it("streams 100 characters per second and exposes 1x through 4x", () => {
    expect(PLAYBACK_STREAM_CHARS_PER_SEC).toBe(100);
    expect(PLAYBACK_SPEEDS).toEqual([1, 2, 3, 4]);
    expect(
      assistantStreamDurationMs(node("root", { assistantText: "abcdefghij" })),
    ).toBe(100);
  });
});

describe("effectivePlaybackElapsedMs", () => {
  it("multiplies wall elapsed by speed and floors", () => {
    expect(effectivePlaybackElapsedMs(1000, 4)).toBe(4_000);
    expect(effectivePlaybackElapsedMs(100.9, 1)).toBe(100);
    expect(effectivePlaybackElapsedMs(-1, 4)).toBe(0);
    expect(effectivePlaybackElapsedMs(100, 0)).toBe(100);
  });
});

describe("playbackFilmElapsedMs", () => {
  it("advances film time from a rebased origin so changing 1x to 2x does not skip the tape", () => {
    expect(
      playbackFilmElapsedMs({
        durationMs: 200_000,
        originElapsedMs: 0,
        originWallMs: 1_000,
        speed: 1,
        wallMs: 11_000,
      }),
    ).toBe(10_000);
    expect(
      playbackFilmElapsedMs({
        durationMs: 200_000,
        originElapsedMs: 10_000,
        originWallMs: 11_000,
        speed: 2,
        wallMs: 12_000,
      }),
    ).toBe(12_000);
    expect(
      playbackFilmElapsedMs({
        durationMs: 200_000,
        originElapsedMs: 0,
        originWallMs: 1_000,
        speed: 2,
        wallMs: 11_000,
      }),
    ).toBe(20_000);
    expect(
      playbackFilmElapsedMs({
        durationMs: 8_000,
        originElapsedMs: 0,
        originWallMs: 1,
        speed: 2,
        wallMs: 1_001,
      }),
    ).toBe(2_000);
    expect(playbackClockIsArmed(0)).toBe(false);
    expect(
      playbackFilmElapsedMs({
        durationMs: 200_000,
        originElapsedMs: 5_000,
        originWallMs: 0,
        speed: 2,
        wallMs: 1_700_000_000_000,
      }),
    ).toBe(5_000);
  });
});
