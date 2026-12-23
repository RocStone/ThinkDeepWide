import {
  createComputerUseAction,
  createComputerUseRun,
  getActiveComputerUseRunForThread,
  getAppSettings,
  getComputerUseAction,
  getComputerUseActionByToolCall,
  updateComputerUseActionState,
  updateComputerUseRunState,
  type DbNotifier,
  type DbTransaction,
} from "@bb/db";
import {
  computerUseActionProposalSchema,
  type ComputerUseAction,
  type DynamicTool,
  type Environment,
  type Thread,
  type ToolCallResponse,
} from "@bb/domain";
import type {
  ComputerUseActionExecuteResult,
  HostDaemonCommand,
} from "@bb/host-daemon-contract";
import type { CommandResultReportForType } from "../../internal/command-result-side-effects.js";
import type { AppDeps } from "../../types.js";
import { runLiveHostCommand } from "../hosts/live-command.js";
import { appendComputerUseActionTimelineEventInTransaction } from "./computer-use-timeline.js";

export const COMPUTER_USE_SCROLL_TOOL_NAME = "computer_use_scroll";
const COMPUTER_USE_APPROVAL_TIMEOUT_MS = 5 * 60 * 1000;
const COMPUTER_USE_EXECUTION_TIMEOUT_MS = 60 * 1000;

export const COMPUTER_USE_SCROLL_TOOL: DynamicTool = {
  name: COMPUTER_USE_SCROLL_TOOL_NAME,
  description:
    "Propose one reversible Computer Use scroll in a macOS app. First inspect the app with mcp__bb_computer_use.get_app_state, then pass the exact canonical app id, display name, current AX element index and matching element text. Every call requires user confirmation; approval never carries over to another action.",
  inputSchema: {
    type: "object",
    properties: {
      kind: { type: "string", enum: ["scroll"] },
      target: {
        type: "object",
        properties: {
          appId: { type: "string" },
          appDisplayName: { type: "string" },
        },
        required: ["appId", "appDisplayName"],
        additionalProperties: false,
      },
      elementIndex: { type: "string", pattern: "^(?:0|[1-9][0-9]*)$" },
      expectedElementText: { type: "string" },
      direction: {
        type: "string",
        enum: ["up", "down", "left", "right"],
      },
      pages: { type: "number", enum: [0.25] },
    },
    required: [
      "kind",
      "target",
      "elementIndex",
      "expectedElementText",
      "direction",
      "pages",
    ],
    additionalProperties: false,
  },
};

interface HandleComputerUseScrollArgs {
  environment: Environment;
  input: unknown;
  providerThreadId: string;
  providerToolCallId: string;
  providerTurnId: string;
  signal: AbortSignal;
  thread: Thread;
}

type ComputerUseExecuteCommand = Extract<
  HostDaemonCommand,
  { type: "computer_use.action.execute" }
>;

type ComputerUseExecuteReport = Extract<
  CommandResultReportForType<"computer_use.action.execute">,
  { type: "computer_use.action.execute" }
>;

interface ComputerUseSettlementDeps {
  db: DbTransaction;
  hub: DbNotifier;
}

function toolResponse(success: boolean, text: string): ToolCallResponse {
  return { success, contentItems: [{ type: "inputText", text }] };
}

function sameTarget(
  left: { appId: string; appDisplayName: string },
  right: { appId: string; appDisplayName: string },
): boolean {
  return (
    left.appId === right.appId && left.appDisplayName === right.appDisplayName
  );
}

function describeStoredAction(action: ComputerUseAction): ToolCallResponse {
  if (action.status === "verified") {
    return toolResponse(
      true,
      action.verificationSummary ?? "Computer Use scroll was verified.",
    );
  }
  return toolResponse(
    false,
    `This Computer Use tool call was already handled with status ${action.status}. It will not be replayed.`,
  );
}

function prepareAction(
  deps: Pick<AppDeps, "db" | "hub">,
  args: HandleComputerUseScrollArgs,
): ComputerUseAction | ToolCallResponse {
  return deps.db.transaction((tx) => {
    const existing = getComputerUseActionByToolCall(tx, {
      threadId: args.thread.id,
      providerToolCallId: args.providerToolCallId,
    });
    if (existing) return describeStoredAction(existing);

    let run = getActiveComputerUseRunForThread(tx, args.thread.id);
    const proposal = computerUseActionProposalSchema.parse(args.input);
    if (run && run.hostId !== args.environment.hostId) {
      return toolResponse(
        false,
        "This Thread already has an open Computer Use run on another Host. Cancel or finish it before using Computer Use on this Host.",
      );
    }
    if (run && !sameTarget(run.target, proposal.target)) {
      return toolResponse(
        false,
        `This Thread already has an open Computer Use run for ${run.target.appDisplayName}. Cancel or finish it before targeting another app.`,
      );
    }
    if (run?.currentActionId) {
      return toolResponse(
        false,
        "This Thread already has a Computer Use action in progress.",
      );
    }
    if (!run) {
      run = createComputerUseRun(tx, {
        threadId: args.thread.id,
        hostId: args.environment.hostId,
        target: proposal.target,
      });
    } else if (run.status === "paused") {
      run =
        updateComputerUseRunState(tx, {
          id: run.id,
          allowedCurrentStatuses: ["paused"],
          status: "planning",
          currentActionId: null,
          completedAt: null,
          failureCode: null,
          failureMessage: null,
        }) ?? run;
    }
    return createComputerUseAction(tx, {
      runId: run.id,
      threadId: args.thread.id,
      hostId: args.environment.hostId,
      providerTurnId: args.providerTurnId,
      providerToolCallId: args.providerToolCallId,
      proposal,
      approvalInteractionId: null,
    });
  });
}

function markActionExecuting(
  deps: Pick<AppDeps, "db" | "hub">,
  action: ComputerUseAction,
): boolean {
  return deps.db.transaction((tx) => {
    const executing = updateComputerUseActionState(tx, {
      id: action.id,
      allowedCurrentStatuses: ["awaiting-confirmation"],
      status: "executing",
      startedAt: Date.now(),
      completedAt: null,
      verificationSummary: null,
      failureCode: null,
      failureMessage: null,
    });
    const run = updateComputerUseRunState(tx, {
      id: action.runId,
      allowedCurrentStatuses: ["awaiting-action-confirmation"],
      status: "executing",
      currentActionId: action.id,
      completedAt: null,
      failureCode: null,
      failureMessage: null,
    });
    if (!executing || !run) {
      throw new Error("Computer Use action changed before execution");
    }
    appendComputerUseActionTimelineEventInTransaction(
      { db: tx, hub: deps.hub },
      executing,
      {
        status: "executing",
        message: `Executing approved scroll in ${action.proposal.target.appDisplayName}`,
      },
    );
    return true;
  });
}

function cancelPreparedAction(
  deps: Pick<AppDeps, "db" | "hub">,
  action: ComputerUseAction,
  message: string,
): void {
  deps.db.transaction((tx) => {
    const cancelled = updateComputerUseActionState(tx, {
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
      allowedCurrentStatuses: ["planning", "awaiting-action-confirmation"],
      status: "planning",
      currentActionId: null,
      completedAt: null,
      failureCode: null,
      failureMessage: null,
    });
    if (cancelled) {
      appendComputerUseActionTimelineEventInTransaction(
        { db: tx, hub: deps.hub },
        cancelled,
        { status: "cancelled", message },
      );
    }
  });
}

export async function handleComputerUseScrollToolCall(
  deps: AppDeps,
  args: HandleComputerUseScrollArgs,
): Promise<ToolCallResponse> {
  if (!getAppSettings(deps.db).computerUseEnabled) {
    return toolResponse(
      false,
      "Computer Use is off. Enable it in Settings after installing Codex Desktop.",
    );
  }
  const parsed = computerUseActionProposalSchema.safeParse(args.input);
  if (!parsed.success) {
    return toolResponse(
      false,
      "Invalid Computer Use scroll proposal. Use the exact app and AX element values from the latest observation; pages must be 0.25.",
    );
  }
  if (args.thread.deletedAt !== null || args.thread.archivedAt !== null) {
    return toolResponse(false, "Computer Use requires an active Thread.");
  }

  const prepared = prepareAction(deps, { ...args, input: parsed.data });
  if ("success" in prepared) return prepared;

  let approval;
  try {
    approval = deps.pendingInteractions.requestComputerUseActionApproval({
      action: prepared,
      timeoutMs: COMPUTER_USE_APPROVAL_TIMEOUT_MS,
      signal: args.signal,
    });
  } catch (error) {
    cancelPreparedAction(
      deps,
      prepared,
      "Computer Use approval could not be created",
    );
    return toolResponse(
      false,
      error instanceof Error ? error.message : String(error),
    );
  }
  const decision = await approval.result;
  if (decision.outcome !== "approved") {
    return toolResponse(
      false,
      decision.outcome === "denied"
        ? "The Computer Use scroll was denied."
        : `The Computer Use scroll was cancelled: ${decision.reason}.`,
    );
  }
  let executionStarted = false;
  if (!args.signal.aborted) {
    try {
      executionStarted = markActionExecuting(deps, prepared);
    } catch {
      executionStarted = false;
    }
  }
  if (!executionStarted) {
    cancelPreparedAction(
      deps,
      prepared,
      "Computer Use action was cancelled before execution",
    );
    return toolResponse(
      false,
      "The Computer Use scroll was cancelled before execution.",
    );
  }

  try {
    await runLiveHostCommand(deps, {
      hostId: args.environment.hostId,
      timeoutMs: COMPUTER_USE_EXECUTION_TIMEOUT_MS,
      command: {
        type: "computer_use.action.execute",
        environmentId: args.environment.id,
        threadId: args.thread.id,
        runId: prepared.runId,
        actionId: prepared.id,
        providerThreadId: args.providerThreadId,
        providerTurnId: prepared.providerTurnId,
        providerToolCallId: prepared.providerToolCallId,
        proposal: prepared.proposal,
      },
    });
  } catch {
    const failed = getComputerUseAction(deps.db, prepared.id);
    return toolResponse(
      false,
      failed?.failureMessage ??
        "Computer Use execution failed after dispatch; its effect is unknown and it will not be replayed.",
    );
  }

  const settled = getComputerUseAction(deps.db, prepared.id);
  return settled
    ? describeStoredAction(settled)
    : toolResponse(false, "Computer Use action record was not found.");
}

export function settleComputerUseActionExecuteResult(args: {
  command: ComputerUseExecuteCommand;
  deps: ComputerUseSettlementDeps;
  report: ComputerUseExecuteReport;
}): void {
  const current = getComputerUseAction(args.deps.db, args.command.actionId);
  if (!current || current.status !== "executing") return;

  const result = args.report.ok ? args.report.result : null;
  const notExecutedCode =
    result?.outcome === "not-executed" ? result.failureCode : null;
  const status =
    result?.outcome === "verified"
      ? "verified"
      : notExecutedCode === "target-drift"
        ? "invalidated"
        : notExecutedCode === "cancelled" ||
            notExecutedCode === "user-intervened"
          ? "cancelled"
          : "failed";
  const failureCode =
    result?.outcome === "verified"
      ? null
      : result?.outcome === "not-executed"
        ? result.failureCode
        : "unknown-effect";
  const failureMessage =
    result?.outcome === "verified"
      ? null
      : result?.outcome === "not-executed"
        ? result.failureMessage
        : result?.outcome === "unknown-effect"
          ? result.failureMessage
          : "Host command failed after dispatch; the action effect is unknown";
  const verificationSummary =
    result?.outcome === "verified" ? result.verificationSummary : null;
  const runStatus = runStatusForActionResult(result);
  const updated = updateComputerUseActionState(args.deps.db, {
    id: current.id,
    allowedCurrentStatuses: ["executing"],
    status,
    completedAt: args.report.completedAt,
    verificationSummary,
    failureCode,
    failureMessage,
  });
  updateComputerUseRunState(args.deps.db, {
    id: current.runId,
    allowedCurrentStatuses: ["executing", "verifying"],
    status: runStatus,
    currentActionId: null,
    completedAt: runStatus === "failed" ? args.report.completedAt : null,
    failureCode,
    failureMessage,
  });
  if (updated) {
    appendComputerUseActionTimelineEventInTransaction(args.deps, updated, {
      status,
      message:
        verificationSummary ?? failureMessage ?? "Computer Use scroll verified",
    });
  }
}

function runStatusForActionResult(
  result: ComputerUseActionExecuteResult | null,
): "failed" | "paused" | "planning" {
  if (result?.outcome === "verified") return "planning";
  if (result?.outcome !== "not-executed") return "failed";
  switch (result.failureCode) {
    case "cancelled":
    case "permission-denied":
    case "permission-required":
    case "permission-revoked":
    case "screen-locked":
    case "target-drift":
    case "target-resolution-failed":
    case "user-intervened":
      return "paused";
    case "driver-failed":
    case "driver-missing":
    case "driver-signature-invalid":
    case "driver-startup-failed":
    case "host-disconnected":
    case "host-offline":
    case "not-enabled":
    case "server-restarted":
    case "unknown-effect":
    case "unsupported-platform":
      return "failed";
  }
}
