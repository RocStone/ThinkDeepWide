import { atom } from "jotai";
import type { PluginTreePlaybackFrame } from "@get-bb/plugin-sdk";
import type { TimelineConversationRow, TimelineRow } from "@bb/server-contract";

export const treePlaybackFrameAtom = atom<PluginTreePlaybackFrame | null>(null);

type TimelineAssistantConversationRow = Extract<
  TimelineConversationRow,
  { role: "assistant" }
>;

function isUnstableWarning(row: TimelineRow): boolean {
  if (!("text" in row) || typeof row.text !== "string") return false;
  return /under-development features/i.test(row.text);
}

function findAssistantRow(
  rows: readonly TimelineRow[],
  turnId: string,
): TimelineAssistantConversationRow | undefined {
  for (const row of rows) {
    if (
      row.kind === "conversation" &&
      row.role === "assistant" &&
      row.turnId === turnId
    ) {
      return row;
    }
    if (row.kind === "turn" && row.children !== null) {
      const nested = findAssistantRow(row.children, turnId);
      if (nested !== undefined) return nested;
    }
  }
  return undefined;
}

function closePlaybackMarkdown(text: string): string {
  let result = text;
  if ((result.split("**").length - 1) % 2 === 1) {
    const last = result.lastIndexOf("**");
    result =
      last <= 0
        ? result.slice(last + 2)
        : `${result.slice(0, last)}${result.slice(last + 2)}`;
  }
  if (result.startsWith("*") && !result.startsWith("**")) {
    result = result.slice(1);
  }
  return result;
}

function streamedAssistantChild(
  rows: readonly TimelineRow[],
  turn: TimelineRow,
  stream: string,
): TimelineAssistantConversationRow {
  const text = closePlaybackMarkdown(stream);
  const turnId = turn.kind === "turn" ? turn.turnId : (turn.turnId ?? "");
  const source = findAssistantRow(rows, turnId);
  if (source !== undefined) {
    return { ...source, text };
  }
  return {
    id: `playback-assistant:${turnId || turn.id}`,
    threadId: turn.threadId,
    turnId: turnId.length > 0 ? turnId : null,
    sourceSeqStart: turn.sourceSeqEnd,
    sourceSeqEnd: turn.sourceSeqEnd,
    startedAt: turn.startedAt,
    createdAt: turn.createdAt,
    kind: "conversation",
    role: "assistant",
    text,
    attachments: null,
    turnRequest: null,
  };
}

function mapPlaybackRows(
  rows: readonly TimelineRow[],
  frame: PluginTreePlaybackFrame,
  translatedTurns = new Set<string>(),
): TimelineRow[] {
  const visibleTurns = frame.visibleTurnIds ?? null;
  const mapped: TimelineRow[] = [];
  for (const row of rows) {
    if (frame.hideUnstableWarnings === true && isUnstableWarning(row)) {
      continue;
    }
    if (row.kind === "system") continue;
    if (
      visibleTurns !== null &&
      row.turnId !== null &&
      !visibleTurns.includes(row.turnId)
    ) {
      continue;
    }
    if (row.kind === "turn") {
      const generating = frame.generatingTurnId === row.turnId;
      const mappedChildren =
        row.children === null
          ? []
          : mapPlaybackRows(row.children, frame, translatedTurns);
      if (!generating) {
        mapped.push({
          ...row,
          children: row.children === null ? null : mappedChildren,
        });
        continue;
      }
      const elapsed = Math.max(0, frame.displayElapsedMs ?? 0);
      mapped.push({
        ...row,
        children: mappedChildren,
        completedAt: row.startedAt + elapsed,
        status: "pending",
      });
      const stream = frame.streamedAssistantText;
      if (stream !== null && closePlaybackMarkdown(stream).trim() !== "") {
        mapped.push(streamedAssistantChild(rows, row, stream));
      }
      continue;
    }
    if (row.kind === "work") continue;
    if (
      row.kind === "conversation" &&
      row.role === "assistant" &&
      frame.generatingTurnId !== null &&
      row.turnId === frame.generatingTurnId
    ) {
      continue;
    }
    if (row.kind === "conversation" && row.role === "user") {
      const promptTurnId =
        row.turnId ??
        rows.find(
          (candidate) =>
            candidate.kind === "turn" &&
            candidate.threadId === row.threadId &&
            candidate.sourceSeqStart >= row.sourceSeqStart,
        )?.turnId;
      const replacement =
        promptTurnId == null
          ? undefined
          : frame.experimental_turnText?.[promptTurnId];
      mapped.push(replacement ? { ...row, text: replacement.userPrompt } : row);
      continue;
    }
    if (row.kind === "conversation" && row.role === "assistant") {
      const replacement =
        row.turnId === null
          ? undefined
          : frame.experimental_turnText?.[row.turnId];
      if (replacement && row.turnId !== null) {
        if (!translatedTurns.has(row.turnId))
          mapped.push({ ...row, text: replacement.assistantText });
        translatedTurns.add(row.turnId);
      } else mapped.push(row);
    }
  }
  return mapped;
}

export function applyTreePlaybackToTimelineRows(
  rows: readonly TimelineRow[],
  frame: PluginTreePlaybackFrame | null,
): TimelineRow[] {
  if (frame === null) return [...rows];
  if (frame.emptyTimeline === true) return [];
  return mapPlaybackRows(rows, frame);
}
