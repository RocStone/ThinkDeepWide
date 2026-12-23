import { Command } from "commander";
import type { ThreadTimelineGoal } from "@bb/domain";
import { action } from "../../action.js";
import { createCliBbSdk } from "../../client.js";
import { outputJson, requireThreadIdOrSelf } from "../helpers.js";

interface ThreadGoalTargetOptions {
  json?: boolean;
  self?: boolean;
}

interface ThreadGoalObjectiveOptions extends ThreadGoalTargetOptions {
  objective: string;
  paused?: boolean;
}

interface ThreadGoalEditOptions extends ThreadGoalObjectiveOptions {
  expectedSourceSeq?: string;
}

function parseSourceSeq(value: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error("--expected-source-seq must be a non-negative integer.");
  }
  return parsed;
}

function printGoal(threadId: string, goal: ThreadTimelineGoal | null): void {
  if (goal === null) {
    console.log(`Thread ${threadId} has no Goal`);
    return;
  }
  console.log(`Thread ${threadId} Goal:`);
  console.log(`  Objective: ${goal.objective}`);
  console.log(`  Status: ${goal.status}`);
  console.log(`  Source sequence: ${goal.sourceSeq}`);
  console.log(
    `  Token budget: ${goal.tokenBudget === null ? "unlimited" : goal.tokenBudget}`,
  );
  console.log(`  Tokens used: ${goal.tokensUsed}`);
  console.log(`  Time used: ${goal.timeUsedSeconds} seconds`);
}

function printGoalMutation(args: {
  action: "edited" | "paused" | "resumed" | "set";
  changed: boolean;
  threadId: string;
}): void {
  console.log(
    args.changed
      ? `Thread ${args.threadId} Goal ${args.action}`
      : `Thread ${args.threadId} Goal unchanged`,
  );
}

export function registerGoalCommands(
  parent: Command,
  getUrl: () => string,
): void {
  const goal = parent
    .command("goal")
    .description("Inspect and control a Codex thread Goal");

  goal
    .command("get [id]")
    .description("Show the current Goal")
    .option("--self", "Target the current thread (from BB_THREAD_ID)")
    .option("--json", "Print machine-readable JSON output")
    .action(
      action(async (id: string | undefined, opts: ThreadGoalTargetOptions) => {
        const threadId = requireThreadIdOrSelf(id, opts);
        const result = await createCliBbSdk(getUrl()).threads.getGoal({
          threadId,
        });
        if (outputJson(opts, result)) return;
        printGoal(threadId, result.goal);
      }),
    );

  goal
    .command("set [id]")
    .description("Create a new Goal and start autonomous execution")
    .option("--self", "Target the current thread (from BB_THREAD_ID)")
    .requiredOption("--objective <text>", "Goal objective")
    .option("--paused", "Create the Goal without starting execution")
    .option("--json", "Print machine-readable JSON output")
    .action(
      action(
        async (id: string | undefined, opts: ThreadGoalObjectiveOptions) => {
          const threadId = requireThreadIdOrSelf(id, opts);
          const result = await createCliBbSdk(getUrl()).threads.setGoal({
            objective: opts.objective,
            status: opts.paused ? "paused" : "active",
            threadId,
          });
          if (outputJson(opts, result)) return;
          printGoalMutation({
            action: "set",
            changed: result.changed,
            threadId,
          });
        },
      ),
    );

  for (const control of [
    { action: "paused" as const, command: "pause", status: "paused" as const },
    {
      action: "resumed" as const,
      command: "resume",
      status: "active" as const,
    },
  ]) {
    goal
      .command(`${control.command} [id]`)
      .description(
        control.status === "paused"
          ? "Pause autonomous Goal execution"
          : "Resume autonomous Goal execution",
      )
      .option("--self", "Target the current thread (from BB_THREAD_ID)")
      .option("--json", "Print machine-readable JSON output")
      .action(
        action(
          async (id: string | undefined, opts: ThreadGoalTargetOptions) => {
            const threadId = requireThreadIdOrSelf(id, opts);
            const sdk = createCliBbSdk(getUrl());
            const currentGoal = (await sdk.threads.getGoal({ threadId })).goal;
            if (currentGoal === null) {
              throw new Error(
                `Thread ${threadId} does not have a Goal to ${control.command}.`,
              );
            }
            const result = await sdk.threads.setGoalStatus({
              expectedSourceSeq: currentGoal.sourceSeq,
              status: control.status,
              threadId,
            });
            if (outputJson(opts, result)) return;
            printGoalMutation({
              action: control.action,
              changed: result.changed,
              threadId,
            });
          },
        ),
      );
  }

  goal
    .command("edit [id]")
    .description("Edit the current Goal with source-sequence checking")
    .option("--self", "Target the current thread (from BB_THREAD_ID)")
    .requiredOption("--objective <text>", "Replacement Goal objective")
    .option(
      "--expected-source-seq <seq>",
      "Current Goal source sequence (fetched automatically when omitted)",
    )
    .option("--json", "Print machine-readable JSON output")
    .action(
      action(async (id: string | undefined, opts: ThreadGoalEditOptions) => {
        const threadId = requireThreadIdOrSelf(id, opts);
        const sdk = createCliBbSdk(getUrl());
        const sourceSeq =
          opts.expectedSourceSeq === undefined
            ? (await sdk.threads.getGoal({ threadId })).goal?.sourceSeq
            : parseSourceSeq(opts.expectedSourceSeq);
        if (sourceSeq === undefined) {
          throw new Error(`Thread ${threadId} does not have a Goal to edit.`);
        }
        const result = await sdk.threads.editGoal({
          expectedSourceSeq: sourceSeq,
          objective: opts.objective,
          threadId,
        });
        if (outputJson(opts, result)) return;
        printGoalMutation({
          action: "edited",
          changed: result.changed,
          threadId,
        });
      }),
    );

  goal
    .command("clear [id]")
    .description("Ask the provider to clear the current Goal")
    .option("--self", "Target the current thread (from BB_THREAD_ID)")
    .option("--json", "Print machine-readable JSON output")
    .action(
      action(async (id: string | undefined, opts: ThreadGoalTargetOptions) => {
        const threadId = requireThreadIdOrSelf(id, opts);
        await createCliBbSdk(getUrl()).threads.clearGoal({ threadId });
        if (outputJson(opts, { ok: true, threadId })) return;
        console.log(`Thread ${threadId} cleared its Goal`);
      }),
    );
}
