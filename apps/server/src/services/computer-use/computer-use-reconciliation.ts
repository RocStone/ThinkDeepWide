import {
  failInterruptedComputerUseExecutions,
  getComputerUseAction,
  getComputerUseRun,
  listAwaitingComputerUseActions,
  listExecutingComputerUseActions,
  updateComputerUseActionState,
  updateComputerUseRunState,
} from "@bb/db";
import type { AppDeps } from "../../types.js";
import { appendComputerUseActionTimelineEventInTransaction } from "./computer-use-timeline.js";

export function reconcileInterruptedComputerUseExecutions(
  deps: Pick<AppDeps, "db" | "hub">,
  args: {
    failureCode: "host-disconnected" | "server-restarted";
    failureMessage: string;
    hostId?: string;
  },
): void {
  deps.db.transaction((tx) => {
    const executing = listExecutingComputerUseActions(tx, args.hostId);
    if (executing.length === 0) return;
    failInterruptedComputerUseExecutions(tx, args);
    for (const previous of executing) {
      const failed = getComputerUseAction(tx, previous.id);
      if (!failed) continue;
      appendComputerUseActionTimelineEventInTransaction(
        { db: tx, hub: deps.hub },
        failed,
        { status: "failed", message: args.failureMessage },
      );
    }
  });
}

export function reconcileStrandedComputerUseApprovals(
  deps: Pick<AppDeps, "db" | "hub">,
): void {
  deps.db.transaction((tx) => {
    for (const previous of listAwaitingComputerUseActions(tx)) {
      const run = getComputerUseRun(tx, previous.runId);
      const cancelled = updateComputerUseActionState(tx, {
        id: previous.id,
        allowedCurrentStatuses: ["awaiting-confirmation"],
        status: "cancelled",
        completedAt: Date.now(),
        failureCode: "server-restarted",
        failureMessage:
          "Server restarted before the approved Computer Use action began; the action will not be replayed",
        verificationSummary: null,
      });
      if (run) {
        updateComputerUseRunState(tx, {
          id: run.id,
          allowedCurrentStatuses: ["planning", "awaiting-action-confirmation"],
          status: "paused",
          currentActionId: null,
          completedAt: null,
          failureCode: "server-restarted",
          failureMessage:
            "Server restarted before Computer Use execution began",
        });
      }
      if (cancelled) {
        appendComputerUseActionTimelineEventInTransaction(
          { db: tx, hub: deps.hub },
          cancelled,
          {
            status: "cancelled",
            message:
              "Computer Use action was cancelled after Server restart and will not be replayed",
          },
        );
      }
    }
  });
}
