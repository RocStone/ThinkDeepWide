// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TimelineRow } from "@bb/server-contract";
import {
  conversationRow,
  toolRow,
  turnRow,
} from "@/test/fixtures/thread-timeline-rows";
import { ThreadTimelineSurface } from "./ThreadTimelineSurface.js";

vi.mock("@/hooks/queries/system-queries", () => ({
  useSystemConfig: () => ({
    data: { experiments: { timelineWindowing: false } },
  }),
}));

vi.mock("@/components/ui/height-transition.js", () => ({
  HeightTransition: ({
    children,
    visible,
  }: {
    children: ReactNode;
    visible: boolean;
  }) => (visible ? children : null),
}));

vi.mock("./ThreadTimelineRows.js", () => ({
  ThreadTimelineRows: ({
    activeThinkingContent,
    activeThinkingTurnId,
    timelineRows,
  }: {
    activeThinkingContent?: ReactNode;
    activeThinkingTurnId?: string | null;
    timelineRows: TimelineRow[];
  }) => {
    const firstActivityIndex = timelineRows.findIndex(
      (row) =>
        activeThinkingTurnId !== null &&
        activeThinkingTurnId !== undefined &&
        row.turnId === activeThinkingTurnId &&
        row.kind === "work",
    );
    const insertionIndex =
      firstActivityIndex === -1 ? timelineRows.length : firstActivityIndex;
    const renderRows = (rows: TimelineRow[]) =>
      rows.map((row) => (
        <span data-order={row.id} key={row.id}>
          {row.id}
        </span>
      ));
    return (
      <div data-testid="timeline-rows">
        {renderRows(timelineRows.slice(0, insertionIndex))}
        {activeThinkingContent}
        {renderRows(timelineRows.slice(insertionIndex))}
      </div>
    );
  },
}));

vi.mock("./TimelineWorkingIndicator.js", () => ({
  TimelineWorkingIndicator: ({
    isThinking,
    label,
  }: {
    isThinking?: boolean;
    label?: string;
  }) => (
    <span data-testid="timeline-working-indicator" data-order="thinking">
      {label ?? (isThinking ? "Thinking..." : "Working...")}
    </span>
  ),
}));

afterEach(() => {
  cleanup();
});

function renderSurface(
  timelineRows: TimelineRow[],
  activeThinkingTurnId: string | null = "turn-running",
) {
  return render(
    <ThreadTimelineSurface
      activeThinking={{
        id: "thinking-1",
        text: "",
        startedAt: 1,
        updatedAt: 1,
      }}
      activeThinkingTurnId={activeThinkingTurnId}
      isThreadTimelinePending={false}
      showOngoingIndicator
      timelineError={false}
      timelineRows={timelineRows}
      threadId="thread-1"
      threadRuntimeDisplayStatus="active"
      workspaceRootPath={undefined}
    />,
  );
}

describe("ThreadTimelineSurface", () => {
  it("keeps completed turns above the current prompt and places Thinking before current-turn tools", () => {
    const view = renderSurface([
      turnRow({
        id: "turn-completed",
        status: "completed",
        turnId: "turn-completed",
      }),
      conversationRow({
        id: "active-prompt",
        role: "user",
        text: "Inspect the current implementation",
        turnId: "turn-running",
        seq: 2,
      }),
      toolRow({
        id: "active-tool",
        status: "pending",
        toolName: "Read",
        turnId: "turn-running",
        seq: 3,
      }),
    ]);

    const thinking = screen.getByTestId("timeline-working-indicator");
    expect(thinking.textContent).toContain("Thinking...");
    expect(
      [...view.container.querySelectorAll<HTMLElement>("[data-order]")].map(
        (element) => element.dataset.order,
      ),
    ).toEqual(["turn-completed", "active-prompt", "thinking", "active-tool"]);
  });

  it("does not infer the active turn from the last historical row", () => {
    const view = renderSurface(
      [
        turnRow({
          id: "turn-completed",
          status: "completed",
          turnId: "turn-completed",
        }),
        toolRow({
          id: "historical-tool",
          status: "completed",
          toolName: "Read",
          turnId: "turn-completed",
          seq: 2,
        }),
      ],
      null,
    );

    expect(
      [...view.container.querySelectorAll<HTMLElement>("[data-order]")].map(
        (element) => element.dataset.order,
      ),
    ).toEqual(["turn-completed", "historical-tool", "thinking"]);
  });
});
