import type { TimelineRow } from "@bb/server-contract";
import type { PluginThreadConversationSelection } from "@get-bb/plugin-sdk";

export function projectTimelineRowsForConversationSelection(
  rowsByThread: ReadonlyMap<string, readonly TimelineRow[]>,
  selection: PluginThreadConversationSelection | null,
  fallbackRows: readonly TimelineRow[],
): TimelineRow[] {
  if (selection === null || selection.segments.length === 0) {
    return [...fallbackRows];
  }

  const projected: TimelineRow[] = [];
  const seen = new Set<string>();
  for (const segment of selection.segments) {
    const rows = rowsByThread.get(segment.threadId) ?? [];
    for (const row of rows) {
      if (seen.has(row.id)) continue;
      if (
        segment.throughSequence !== null &&
        row.sourceSeqEnd > segment.throughSequence
      ) {
        continue;
      }
      seen.add(row.id);
      projected.push(row);
    }
  }
  return projected;
}

export function conversationSelectionSurfaceKey(
  selection: PluginThreadConversationSelection | null,
): string {
  if (selection === null) return "full";
  return [
    selection.rootThreadId,
    selection.selectedNodeId,
    selection.activeThreadId,
    ...selection.segments.map(
      (segment) => `${segment.threadId}:${segment.throughSequence ?? "live"}`,
    ),
  ].join("|");
}
