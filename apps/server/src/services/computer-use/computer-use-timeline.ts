import { getThread, type DbNotifier, type DbTransaction } from "@bb/db";
import { turnScope, type ComputerUseAction } from "@bb/domain";
import { appendThreadEventInTransaction } from "../threads/thread-events.js";

interface ComputerUseTimelineDeps {
  db: DbTransaction;
  hub: DbNotifier;
}

export function appendComputerUseActionTimelineEventInTransaction(
  deps: ComputerUseTimelineDeps,
  action: ComputerUseAction,
  args: { message: string; status: string },
): void {
  const thread = getThread(deps.db, action.threadId);
  appendThreadEventInTransaction(deps.db, {
    threadId: action.threadId,
    environmentId: thread?.environmentId ?? null,
    type: "system/operation",
    scope: turnScope(action.providerTurnId),
    data: {
      operation: "computer_use",
      operationId: action.id,
      status: args.status,
      message: args.message,
      metadata: {
        actionId: action.id,
        runId: action.runId,
        kind: action.kind,
        appId: action.proposal.target.appId,
        appDisplayName: action.proposal.target.appDisplayName,
        elementIndex: action.proposal.elementIndex,
        expectedElementText: action.proposal.expectedElementText,
        direction: action.proposal.direction,
        pages: action.proposal.pages,
        failureCode: action.failureCode,
      },
    },
  });
  deps.hub.notifyThread(action.threadId, ["events-appended"], {
    eventTypes: ["system/operation"],
  });
}
