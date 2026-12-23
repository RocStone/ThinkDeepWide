import {
  getActiveComputerUseRunForThread,
  getAppSettings,
  getComputerUseAction,
  getLatestComputerUseRunForThread,
  getPendingInteraction,
  updateComputerUseActionState,
  updateComputerUseRunState,
} from "@bb/db";
import type {
  ComputerUseAction,
  ComputerUseCapability,
  ComputerUseRun,
} from "@bb/domain";
import type {
  ThreadComputerUseControlResponse,
  ThreadComputerUseStatusResponse,
} from "@bb/server-contract";
import type { AppDeps } from "../../types.js";
import { ApiError } from "../../errors.js";
import { callHostOnlineRpc } from "../hosts/online-rpc.js";
import { appendComputerUseActionTimelineEventInTransaction } from "./computer-use-timeline.js";

const COMPUTER_USE_STATUS_TIMEOUT_MS = 15_000;
const COMPUTER_USE_CANCEL_TIMEOUT_MS = 5_000;

function unavailableCapability(
  hostId: string,
  reasonCode: "driver-failed" | "host-offline",
): ComputerUseCapability {
  return {
    hostId,
    state: reasonCode === "host-offline" ? "unavailable" : "driver-failed",
    supportedActions: [],
    reasonCode,
    checkedAt: Date.now(),
  };
}

async function readComputerUseCapability(
  deps: AppDeps,
  args: { hostId: string; providerId: string },
): Promise<ComputerUseCapability> {
  if (!getAppSettings(deps.db).computerUseEnabled) {
    return {
      hostId: args.hostId,
      state: "unavailable",
      supportedActions: [],
      reasonCode: "not-enabled",
      checkedAt: Date.now(),
    };
  }
  if (args.providerId !== "codex") {
    return {
      hostId: args.hostId,
      state: "unsupported",
      supportedActions: [],
      reasonCode: null,
      checkedAt: Date.now(),
    };
  }
  try {
    const result = await callHostOnlineRpc(deps, {
      command: { type: "computer_use.capability.read" },
      hostId: args.hostId,
      timeoutMs: COMPUTER_USE_STATUS_TIMEOUT_MS,
    });
    return { hostId: args.hostId, ...result };
  } catch (error) {
    if (error instanceof ApiError && error.body.code === "host_unavailable") {
      return unavailableCapability(args.hostId, "host-offline");
    }
    deps.logger.warn(
      { err: error, hostId: args.hostId },
      "Failed to read Computer Use capability",
    );
    return unavailableCapability(args.hostId, "driver-failed");
  }
}

function findCurrentAction(
  deps: Pick<AppDeps, "db">,
  run: ComputerUseRun | null,
): ComputerUseAction | null {
  if (run?.currentActionId === null || run?.currentActionId === undefined) {
    return null;
  }
  const action = getComputerUseAction(deps.db, run.currentActionId);
  return action?.threadId === run.threadId && action.runId === run.id
    ? action
    : null;
}

export async function getComputerUseStatus(
  deps: AppDeps,
  args: { hostId: string; providerId: string; threadId: string },
): Promise<ThreadComputerUseStatusResponse> {
  const run = getLatestComputerUseRunForThread(deps.db, args.threadId);
  const currentAction = findCurrentAction(deps, run);
  const interaction =
    currentAction?.approvalInteractionId === null ||
    currentAction?.approvalInteractionId === undefined
      ? null
      : getPendingInteraction(deps.db, currentAction.approvalInteractionId);
  const userActionRequired =
    interaction &&
    interaction.threadId === args.threadId &&
    interaction.originKind === "computer_use" &&
    interaction.computerUseActionId === currentAction?.id &&
    (interaction.status === "pending" || interaction.status === "resolving")
      ? {
          kind: "user_action_required" as const,
          reason: "action-approval" as const,
          interactionId: interaction.id,
          actionId: currentAction.id,
        }
      : null;
  return {
    capability: await readComputerUseCapability(deps, args),
    run,
    currentAction,
    userActionRequired,
  };
}

function transitionIdleRun(
  deps: Pick<AppDeps, "db">,
  run: ComputerUseRun,
  mode: "pause" | "cancel",
): ComputerUseRun {
  if (mode === "pause" && run.status === "paused") return run;
  const updated = updateComputerUseRunState(deps.db, {
    id: run.id,
    allowedCurrentStatuses: [
      "planning",
      "awaiting-action-confirmation",
      "paused",
    ],
    status: mode === "pause" ? "paused" : "cancelled",
    currentActionId: null,
    completedAt: mode === "cancel" ? Date.now() : null,
    failureCode: mode === "cancel" ? "cancelled" : run.failureCode,
    failureMessage:
      mode === "cancel" ? "Computer Use run was cancelled" : run.failureMessage,
  });
  return (
    updated ?? getLatestComputerUseRunForThread(deps.db, run.threadId) ?? run
  );
}

function settleDispatchedAction(
  deps: Pick<AppDeps, "db" | "hub">,
  args: {
    action: ComputerUseAction;
    mode: "pause" | "cancel";
    run: ComputerUseRun;
  },
): { action: ComputerUseAction; run: ComputerUseRun } {
  return deps.db.transaction((tx) => {
    const message =
      args.mode === "cancel"
        ? "Computer Use was cancelled during execution; the scroll effect is unknown"
        : "Computer Use was paused during execution; the scroll effect is unknown";
    const updatedAction = updateComputerUseActionState(tx, {
      id: args.action.id,
      allowedCurrentStatuses: ["executing", "verifying"],
      status: "failed",
      completedAt: Date.now(),
      verificationSummary: null,
      failureCode: "unknown-effect",
      failureMessage: message,
    });
    const action =
      updatedAction ?? getComputerUseAction(tx, args.action.id) ?? args.action;
    const run =
      updateComputerUseRunState(tx, {
        id: args.run.id,
        allowedCurrentStatuses: ["executing", "verifying"],
        status: args.mode === "pause" ? "paused" : "cancelled",
        currentActionId: null,
        completedAt: args.mode === "cancel" ? Date.now() : null,
        failureCode: "unknown-effect",
        failureMessage: message,
      }) ??
      getLatestComputerUseRunForThread(tx, args.run.threadId) ??
      args.run;
    if (updatedAction) {
      appendComputerUseActionTimelineEventInTransaction(
        { db: tx, hub: deps.hub },
        action,
        { status: "failed", message },
      );
    }
    return { action, run };
  });
}

function cancelAwaitingAction(
  deps: Pick<AppDeps, "db" | "hub">,
  action: ComputerUseAction,
  mode: "pause" | "cancel",
): void {
  deps.db.transaction((tx) => {
    const message =
      mode === "pause"
        ? "Computer Use action was cancelled before execution because the run was paused"
        : "Computer Use action was cancelled before execution";
    const updated = updateComputerUseActionState(tx, {
      id: action.id,
      allowedCurrentStatuses: ["awaiting-confirmation"],
      status: "cancelled",
      completedAt: Date.now(),
      verificationSummary: null,
      failureCode: "cancelled",
      failureMessage: message,
    });
    updateComputerUseRunState(tx, {
      id: action.runId,
      allowedCurrentStatuses: ["awaiting-action-confirmation"],
      status: "paused",
      currentActionId: null,
      completedAt: null,
      failureCode: "cancelled",
      failureMessage: message,
    });
    if (updated) {
      appendComputerUseActionTimelineEventInTransaction(
        { db: tx, hub: deps.hub },
        updated,
        { status: "cancelled", message },
      );
    }
  });
}

export async function controlComputerUseRun(
  deps: AppDeps,
  args: { mode: "pause" | "cancel"; threadId: string },
): Promise<ThreadComputerUseControlResponse> {
  let run = getActiveComputerUseRunForThread(deps.db, args.threadId);
  if (!run) {
    return {
      outcome: "no-active-run",
      run: getLatestComputerUseRunForThread(deps.db, args.threadId),
      currentAction: null,
    };
  }
  let action = findCurrentAction(deps, run);

  if (action?.status === "awaiting-confirmation") {
    if (action.approvalInteractionId !== null) {
      deps.pendingInteractions.interruptComputerUseApproval({
        interactionId: action.approvalInteractionId,
        reason: args.mode === "pause" ? "run-paused" : "run-cancelled",
        threadId: args.threadId,
      });
    }
    run = getActiveComputerUseRunForThread(deps.db, args.threadId) ?? run;
    action = getComputerUseAction(deps.db, action.id) ?? action;
    if (action.status === "awaiting-confirmation") {
      cancelAwaitingAction(deps, action, args.mode);
      run = getActiveComputerUseRunForThread(deps.db, args.threadId) ?? run;
      action = getComputerUseAction(deps.db, action.id) ?? action;
    }
  }

  if (action?.status === "executing" || action?.status === "verifying") {
    try {
      await callHostOnlineRpc(deps, {
        command: {
          type: "computer_use.action.cancel",
          actionId: action.id,
          threadId: args.threadId,
        },
        hostId: action.hostId,
        timeoutMs: COMPUTER_USE_CANCEL_TIMEOUT_MS,
      });
    } catch (error) {
      deps.logger.warn(
        { actionId: action.id, err: error, threadId: args.threadId },
        "Computer Use Host cancellation could not be confirmed",
      );
    }
    const settled = settleDispatchedAction(deps, {
      action,
      mode: args.mode,
      run,
    });
    const activeAfterSettlement = getActiveComputerUseRunForThread(
      deps.db,
      args.threadId,
    );
    const finalRun = activeAfterSettlement
      ? transitionIdleRun(deps, activeAfterSettlement, args.mode)
      : settled.run;
    return {
      outcome: args.mode === "pause" ? "paused" : "cancelled",
      run: finalRun,
      currentAction:
        getComputerUseAction(deps.db, settled.action.id) ?? settled.action,
    };
  }

  run = transitionIdleRun(deps, run, args.mode);
  action = action ? getComputerUseAction(deps.db, action.id) : null;
  deps.hub.notifyThread(args.threadId, ["status-changed"]);
  return {
    outcome: args.mode === "pause" ? "paused" : "cancelled",
    run,
    currentAction: action,
  };
}
