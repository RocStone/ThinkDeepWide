import { describe, expect, it } from "vitest";
import type { ThreadEventRow } from "@bb/domain";
import type { TimelineRow } from "@bb/server-contract";
import {
  createTimelineEventFactory,
  fromRows,
  renderTimelineFixture,
} from "./timeline-test-harness.js";
import { filterRecoveredSyntheticDisconnectEvents } from "../src/group-event-projection-turns.js";

type TimelineWorkRow = Extract<TimelineRow, { kind: "work" }>;
type TimelineSystemRow = Extract<TimelineRow, { kind: "system" }>;

function getNestedRows(row: TimelineRow): readonly TimelineRow[] {
  if (row.kind === "turn") {
    return row.children ?? [];
  }
  if (row.kind === "work" && row.workKind === "delegation") {
    return row.childRows;
  }
  return [];
}

function flattenTimelineRows(rows: readonly TimelineRow[]): TimelineRow[] {
  const flattenedRows: TimelineRow[] = [];
  const visitRows = (currentRows: readonly TimelineRow[]): void => {
    for (const row of currentRows) {
      flattenedRows.push(row);
      visitRows(getNestedRows(row));
    }
  };
  visitRows(rows);
  return flattenedRows;
}

function getOnlyWorkRowByCallId(
  rows: readonly TimelineRow[],
  callId: string,
): TimelineWorkRow {
  const matches = flattenTimelineRows(rows).filter(
    (row): row is TimelineWorkRow =>
      row.kind === "work" && "callId" in row && row.callId === callId,
  );
  expect(matches).toHaveLength(1);
  const row = matches[0];
  if (!row) {
    throw new Error(`Expected work row for ${callId}`);
  }
  return row;
}

function getTopLevelSystemRows(
  rows: readonly TimelineRow[],
): TimelineSystemRow[] {
  return rows.filter((row): row is TimelineSystemRow => row.kind === "system");
}

function renderIdleTimeline(events: ThreadEventRow[]) {
  return renderTimelineFixture({
    events,
    projectionOptions: {
      threadStatus: "idle",
      turnMessageDetail: "full",
    },
  });
}

function syntheticDisconnectEvents(
  event: ReturnType<typeof createTimelineEventFactory>,
  args: { cause?: "host-connection-lost" } = {},
): ThreadEventRow[] {
  return [
    event.turnStarted({ turnId: "turn-1", createdAt: 0 }),
    event.turnCompleted({
      status: "interrupted",
      turnId: "turn-1",
      createdAt: 1_000,
    }),
    event.systemError({
      code: "thread_command_failed",
      detail: "Please retry the thread to continue.",
      message: "Thread interrupted because the host daemon disconnected",
      turnId: "turn-1",
      createdAt: 1_000,
    }),
    event.systemThreadInterrupted({
      ...(args.cause ? { cause: args.cause } : {}),
      reason: "host-daemon-restarted",
      createdAt: 1_000,
    }),
  ];
}

const disconnectedTurnErrorTitle =
  "Thread interrupted because the host daemon disconnected";

describe("timeline interruption projection", () => {
  it("keeps post-turn automatic compaction pending while the thread is idle", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const events = [
      event.turnStarted({ createdAt: 0 }),
      event.turnCompleted({ createdAt: 1_000 }),
      event.contextCompactionStarted({ createdAt: 2_000 }),
    ];
    const timeline = renderIdleTimeline(events);

    expect(timeline.messages).toContainEqual(
      expect.objectContaining({
        kind: "operation",
        opType: "compaction",
        status: "pending",
        title: "Compacting context",
        completedAt: null,
      }),
    );

    const completedTimeline = renderIdleTimeline([
      ...events,
      event.threadCompacted({ createdAt: 3_000 }),
    ]);
    expect(completedTimeline.messages).toContainEqual(
      expect.objectContaining({
        kind: "operation",
        opType: "compaction",
        status: "completed",
        title: "Context compacted",
        completedAt: 3_000,
      }),
    );
  });

  it("settles a skipped manual compaction from the provider warning", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const timeline = renderIdleTimeline([
      event.turnStarted({ createdAt: 0 }),
      event.contextCompactionStarted({ createdAt: 1_000 }),
      event.providerWarning({
        category: "compaction-skipped",
        summary: "Context compaction skipped",
        details: "Compaction failed: Nothing to compact (session too small)",
        createdAt: 2_000,
      }),
      event.turnCompleted({ createdAt: 3_000 }),
    ]);

    expect(timeline.messages).toContainEqual(
      expect.objectContaining({
        kind: "operation",
        opType: "compaction",
        status: "completed",
        title: "Context compaction skipped",
        detail: "Compaction failed: Nothing to compact (session too small)",
        completedAt: 2_000,
      }),
    );
    expect(
      timeline.messages.some(
        (message) =>
          message.kind === "operation" && message.opType === "warning",
      ),
    ).toBe(false);
  });

  it("keeps a pending compaction and renders an unrelated warning in the same turn", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const timeline = renderTimelineFixture({
      events: [
        event.turnStarted({ createdAt: 0 }),
        event.contextCompactionStarted({ createdAt: 1_000 }),
        event.providerWarning({
          summary: "Model fallback",
          details: "Requested model unavailable; using a fallback.",
          createdAt: 2_000,
        }),
      ],
      projectionOptions: {
        threadStatus: "active",
        turnMessageDetail: "full",
      },
    });

    expect(timeline.messages).toContainEqual(
      expect.objectContaining({
        kind: "operation",
        opType: "compaction",
        status: "pending",
        title: "Compacting context",
        completedAt: null,
      }),
    );
    expect(timeline.messages).toContainEqual(
      expect.objectContaining({
        kind: "operation",
        opType: "warning",
        title: "Model fallback",
        detail: "Requested model unavailable; using a fallback.",
      }),
    );
  });

  it("interrupts post-turn compaction when the thread is explicitly interrupted", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const timeline = renderIdleTimeline([
      event.turnStarted({ createdAt: 0 }),
      event.turnCompleted({ createdAt: 1_000 }),
      event.contextCompactionStarted({ createdAt: 2_000 }),
      event.systemThreadInterrupted({ createdAt: 3_000 }),
    ]);

    expect(timeline.messages).toContainEqual(
      expect.objectContaining({
        kind: "operation",
        opType: "compaction",
        status: "interrupted",
        title: "Context compaction interrupted",
        completedAt: 3_000,
      }),
    );
  });

  it("does not apply an old thread interruption to a later compaction", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const timeline = renderIdleTimeline([
      event.turnStarted({ turnId: "turn-a", createdAt: 0 }),
      event.turnCompleted({
        turnId: "turn-a",
        status: "interrupted",
        createdAt: 1_000,
      }),
      event.systemThreadInterrupted({ createdAt: 1_100 }),
      event.turnStarted({ turnId: "turn-b", createdAt: 2_000 }),
      event.turnCompleted({ turnId: "turn-b", createdAt: 3_000 }),
      event.contextCompactionStarted({
        turnId: "turn-b",
        createdAt: 4_000,
      }),
    ]);

    expect(timeline.messages).toContainEqual(
      expect.objectContaining({
        kind: "operation",
        opType: "compaction",
        status: "pending",
        title: "Compacting context",
        completedAt: null,
      }),
    );
  });

  it("uses interrupted turn completion time for pending command and tool rows", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const timeline = renderIdleTimeline([
      event.turnStarted({ createdAt: 0 }),
      event.commandStarted({
        itemId: "cmd-1",
        command: "pnpm test",
        createdAt: 1_000,
      }),
      event.toolCallStarted({
        itemId: "tool-1",
        tool: "LookupTool",
        arguments: { query: "select:TodoWrite" },
        createdAt: 2_000,
      }),
      event.turnCompleted({
        status: "interrupted",
        createdAt: 6_000,
      }),
    ]);

    const commandRow = getOnlyWorkRowByCallId(timeline.rows, "cmd-1");
    const toolRow = getOnlyWorkRowByCallId(timeline.rows, "tool-1");

    expect(commandRow).toMatchObject({
      workKind: "command",
      status: "interrupted",
      startedAt: 1_000,
      completedAt: 6_000,
    });
    expect(toolRow).toMatchObject({
      workKind: "tool",
      status: "interrupted",
      startedAt: 2_000,
      completedAt: 6_000,
    });
  });

  it("uses system interruption time for pending command and web rows", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const timeline = renderIdleTimeline([
      event.turnStarted({ createdAt: 0 }),
      event.commandStarted({
        itemId: "cmd-1",
        command: "pnpm test",
        createdAt: 1_000,
      }),
      event.webSearchStarted({
        itemId: "web-1",
        queries: ["timeline renderer"],
        createdAt: 2_000,
      }),
      event.systemThreadInterrupted({ createdAt: 5_000 }),
    ]);

    const commandRow = getOnlyWorkRowByCallId(timeline.rows, "cmd-1");
    const webRow = getOnlyWorkRowByCallId(timeline.rows, "web-1");

    expect(commandRow).toMatchObject({
      workKind: "command",
      status: "interrupted",
      startedAt: 1_000,
      completedAt: 5_000,
    });
    expect(webRow).toMatchObject({
      workKind: "web-search",
      status: "interrupted",
      startedAt: 2_000,
      completedAt: 5_000,
    });
  });

  it("omits an interruption operation row when the preceding error already explains the failed turn", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const timeline = renderIdleTimeline([
      event.turnStarted({ createdAt: 0 }),
      event.commandStarted({
        itemId: "cmd-1",
        command: "pnpm test",
        createdAt: 1_000,
      }),
      event.turnCompleted({
        status: "interrupted",
        createdAt: 6_000,
      }),
      event.systemError({
        code: "thread_command_failed",
        message: "Thread interrupted because the host daemon disconnected",
        detail: "Please retry the thread to continue.",
        createdAt: 6_000,
      }),
      event.systemThreadInterrupted({
        reason: "host-daemon-restarted",
        createdAt: 6_000,
      }),
    ]);

    expect(getTopLevelSystemRows(timeline.rows)).toEqual([
      expect.objectContaining({
        systemKind: "error",
        title: "Thread interrupted because the host daemon disconnected",
        detail: "Please retry the thread to continue.",
      }),
    ]);
  });

  it("shows a late answer after host disconnect recovery without the synthetic error", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const timeline = renderIdleTimeline([
      ...syntheticDisconnectEvents(event, { cause: "host-connection-lost" }),
      event.assistantCompleted({
        itemId: "assistant-after-reconnect",
        text: "Remote work completed after reconnect.",
        turnId: "turn-1",
        createdAt: 1_001,
      }),
      event.turnCompleted({
        status: "completed",
        turnId: "turn-1",
        createdAt: 1_001,
      }),
    ]);

    expect(timeline.rows).toContainEqual(
      expect.objectContaining({
        kind: "conversation",
        role: "assistant",
        text: "Remote work completed after reconnect.",
      }),
    );
    expect(getTopLevelSystemRows(timeline.rows)).not.toContainEqual(
      expect.objectContaining({
        title: disconnectedTurnErrorTitle,
      }),
    );
  });

  it.each([
    { name: "a normal new root turn", status: "completed" as const },
    { name: "a failed new root turn", status: "failed" as const },
  ])("keeps the recovered answer after $name", ({ status }) => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const timeline = renderIdleTimeline([
      ...syntheticDisconnectEvents(event, { cause: "host-connection-lost" }),
      event.assistantCompleted({
        itemId: "assistant-after-reconnect",
        text: "Remote work completed after reconnect.",
        turnId: "turn-1",
        createdAt: 1_001,
      }),
      event.turnCompleted({
        status: "completed",
        turnId: "turn-1",
        createdAt: 1_001,
      }),
      event.turnStarted({
        turnId: "turn-2",
        createdAt: 1_002,
      }),
      event.turnCompleted({
        status,
        turnId: "turn-2",
        createdAt: 1_003,
      }),
    ]);

    expect(timeline.rows).toContainEqual(
      expect.objectContaining({
        kind: "conversation",
        role: "assistant",
        text: "Remote work completed after reconnect.",
      }),
    );
    expect(getTopLevelSystemRows(timeline.rows)).not.toContainEqual(
      expect.objectContaining({
        title: disconnectedTurnErrorTitle,
      }),
    );
  });

  it("ignores blocking events from another thread while checking recovery", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const events = [
      ...syntheticDisconnectEvents(event, { cause: "host-connection-lost" }),
      event.systemError({
        message: "The other thread failed",
        threadId: "thread-2",
        createdAt: 1_001,
      }),
      event.systemThreadInterrupted({
        threadId: "thread-2",
        reason: "manual-stop",
        createdAt: 1_002,
      }),
      event.turnStarted({
        threadId: "thread-2",
        turnId: "other-turn",
        createdAt: 1_003,
      }),
      event.turnCompleted({
        status: "failed",
        threadId: "thread-2",
        turnId: "other-turn",
        createdAt: 1_004,
      }),
      event.assistantCompleted({
        itemId: "assistant-after-reconnect",
        text: "Remote work completed after reconnect.",
        turnId: "turn-1",
        createdAt: 1_005,
      }),
      event.turnCompleted({
        status: "completed",
        turnId: "turn-1",
        createdAt: 1_005,
      }),
    ];
    const filtered = filterRecoveredSyntheticDisconnectEvents(fromRows(events));

    expect(filtered.map(({ meta }) => meta.seq)).toEqual([
      1, 5, 6, 7, 8, 9, 10,
    ]);
  });

  it.each([
    "missing connection-loss cause",
    "later same-turn failure",
    "later thread interruption",
    "later root turn",
  ])("keeps the synthetic error when recovery is blocked by %s", (caseName) => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const events = syntheticDisconnectEvents(
      event,
      caseName === "missing connection-loss cause"
        ? {}
        : { cause: "host-connection-lost" },
    );

    if (caseName === "later same-turn failure") {
      events.push(
        event.turnCompleted({
          status: "failed",
          turnId: "turn-1",
          createdAt: 1_001,
        }),
      );
    }
    if (caseName === "later thread interruption") {
      events.push(
        event.systemThreadInterrupted({
          reason: "host-daemon-restarted",
          cause: "host-connection-lost",
          createdAt: 1_001,
        }),
      );
    }
    if (caseName === "later root turn") {
      events.push(
        event.turnStarted({
          turnId: "turn-2",
          createdAt: 1_001,
        }),
      );
    }
    events.push(
      event.assistantCompleted({
        itemId: "assistant-after-recovery-block",
        text: "This answer must not bypass a later failure.",
        turnId: "turn-1",
        createdAt: 1_002,
      }),
      event.turnCompleted({
        status: "completed",
        turnId: "turn-1",
        createdAt: 1_002,
      }),
    );

    const timeline = renderIdleTimeline(events);
    expect(getTopLevelSystemRows(timeline.rows)).toContainEqual(
      expect.objectContaining({
        title: disconnectedTurnErrorTitle,
      }),
    );
    expect(
      timeline.rows.some(
        (row) =>
          row.kind === "conversation" &&
          row.text === "This answer must not bypass a later failure.",
      ),
    ).toBe(false);
  });
});
