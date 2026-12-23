import { Command } from "commander";
import type {
  ComputerUseControlResult,
  ComputerUseListActionsResult,
  ComputerUseStatusResult,
} from "@bb/sdk";
import { action } from "../action.js";
import { createCliBbSdk } from "../client.js";
import { outputJson, requireThreadIdOrSelf } from "./helpers.js";

interface ComputerUseTargetOptions {
  json?: boolean;
  self?: boolean;
}

interface ComputerUseAuditOptions extends ComputerUseTargetOptions {
  limit?: string;
  offset?: string;
}

function parseBoundedPositiveInteger(
  value: string | undefined,
  optionName: string,
): number | undefined {
  if (value === undefined) return undefined;
  if (!/^[1-9][0-9]*$/u.test(value)) {
    throw new Error(
      `${optionName} must be a positive integer no greater than 100.`,
    );
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
    throw new Error(
      `${optionName} must be a positive integer no greater than 100.`,
    );
  }
  return parsed;
}

function parseNonNegativeInteger(
  value: string | undefined,
  optionName: string,
): number | undefined {
  if (value === undefined) return undefined;
  if (!/^(?:0|[1-9][0-9]*)$/u.test(value)) {
    throw new Error(`${optionName} must be a non-negative integer.`);
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`${optionName} must be a non-negative integer.`);
  }
  return parsed;
}

function printStatus(threadId: string, result: ComputerUseStatusResult): void {
  console.log(`Computer Use for Thread ${threadId}:`);
  console.log(`  Capability: ${result.capability.state}`);
  console.log(`  Host: ${result.capability.hostId}`);
  console.log(
    `  Supported actions: ${result.capability.supportedActions.length === 0 ? "none" : result.capability.supportedActions.join(", ")}`,
  );
  if (result.capability.reasonCode !== null) {
    console.log(`  Capability reason: ${result.capability.reasonCode}`);
  }
  if (result.run === null) {
    console.log("  Run: none");
  } else {
    console.log(`  Run: ${result.run.id} (${result.run.status})`);
    console.log(`  Target application: ${result.run.target.appDisplayName}`);
    if (result.run.failureCode !== null) {
      console.log(`  Run failure: ${result.run.failureCode}`);
    }
  }
  if (result.currentAction === null) {
    console.log("  Current action: none");
  } else {
    console.log(
      `  Current action: ${result.currentAction.id} (${result.currentAction.kind}, ${result.currentAction.status})`,
    );
    if (result.currentAction.failureCode !== null) {
      console.log(`  Action failure: ${result.currentAction.failureCode}`);
    }
  }
  if (result.userActionRequired !== null) {
    console.log(`  User action required: ${result.userActionRequired.kind}`);
    console.log(`  Required reason: ${result.userActionRequired.reason}`);
    console.log(
      `  Approval interaction: ${result.userActionRequired.interactionId}`,
    );
    console.log(`  Pending action: ${result.userActionRequired.actionId}`);
  }
}

function printAudit(
  threadId: string,
  result: ComputerUseListActionsResult,
): void {
  if (result.actions.length === 0) {
    console.log(`Thread ${threadId} has no Computer Use actions`);
    return;
  }

  console.log(`Computer Use actions for Thread ${threadId}:`);
  for (const item of result.actions) {
    console.log(`  ${item.id}: ${item.kind} ${item.status}`);
    console.log(`    Application: ${item.proposal.target.appDisplayName}`);
    console.log(`    Risk: ${item.risk}`);
    if (item.approvalInteractionId !== null) {
      console.log(`    Approval interaction: ${item.approvalInteractionId}`);
    }
    if (item.failureCode !== null) {
      console.log(`    Failure: ${item.failureCode}`);
    }
  }
  if (result.nextOffset !== null) {
    console.log(`Next offset: ${result.nextOffset}`);
  }
}

function printControl(
  threadId: string,
  result: ComputerUseControlResult,
): void {
  console.log(`Computer Use for Thread ${threadId}: ${result.outcome}`);
  if (result.run !== null) {
    console.log(`  Run: ${result.run.id} (${result.run.status})`);
    if (result.run.failureCode !== null) {
      console.log(`  Run failure: ${result.run.failureCode}`);
    }
  }
  if (
    result.currentAction !== null &&
    result.currentAction.failureCode !== null
  ) {
    console.log(
      `  Current action failure: ${result.currentAction.failureCode}`,
    );
  }
}

export function registerComputerUseCommands(
  program: Command,
  getUrl: () => string,
): void {
  const computerUse = program
    .command("computer-use")
    .description("Inspect and control Computer Use for a thread");

  computerUse
    .command("status [id]")
    .description("Show Computer Use capability, run, and approval status")
    .option("--self", "Target the current thread (from BB_THREAD_ID)")
    .option("--json", "Print machine-readable JSON output")
    .action(
      action(async (id: string | undefined, opts: ComputerUseTargetOptions) => {
        const threadId = requireThreadIdOrSelf(id, opts);
        const result = await createCliBbSdk(getUrl()).computerUse.getStatus({
          threadId,
        });
        if (outputJson(opts, result)) return;
        printStatus(threadId, result);
      }),
    );

  computerUse
    .command("audit [id]")
    .description("Show paged Computer Use action audit records")
    .option("--self", "Target the current thread (from BB_THREAD_ID)")
    .option("--limit <1-100>", "Maximum actions to return")
    .option("--offset <n>", "Actions to skip before this page")
    .option("--json", "Print machine-readable JSON output")
    .action(
      action(async (id: string | undefined, opts: ComputerUseAuditOptions) => {
        const threadId = requireThreadIdOrSelf(id, opts);
        const limit = parseBoundedPositiveInteger(opts.limit, "--limit");
        const offset = parseNonNegativeInteger(opts.offset, "--offset");
        const result = await createCliBbSdk(getUrl()).computerUse.listActions({
          threadId,
          ...(limit === undefined ? {} : { limit }),
          ...(offset === undefined ? {} : { offset }),
        });
        if (outputJson(opts, result)) return;
        printAudit(threadId, result);
      }),
    );

  for (const control of ["pause", "cancel"] as const) {
    computerUse
      .command(`${control} [id]`)
      .description(
        control === "pause"
          ? "Pause the active Computer Use run"
          : "Cancel the active Computer Use run",
      )
      .option("--self", "Target the current thread (from BB_THREAD_ID)")
      .option("--json", "Print machine-readable JSON output")
      .action(
        action(
          async (id: string | undefined, opts: ComputerUseTargetOptions) => {
            const threadId = requireThreadIdOrSelf(id, opts);
            const result = await createCliBbSdk(getUrl()).computerUse[control]({
              threadId,
            });
            if (outputJson(opts, result)) return;
            printControl(threadId, result);
          },
        ),
      );
  }
}
