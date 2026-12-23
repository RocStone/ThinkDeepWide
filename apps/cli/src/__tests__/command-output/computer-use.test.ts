import { describe, expect, it, vi } from "vitest";
import {
  collectLogLines,
  runCommand,
  setupCommandOutputTestEnvironment,
  stubServerApi,
} from "../helpers/command-output-harness.js";
import type { CommandRegistrar } from "../helpers/command-output-harness.js";
import { registerComputerUseCommands } from "../../commands/computer-use.js";

const capability = {
  checkedAt: 100,
  hostId: "host_cu",
  reasonCode: null,
  state: "ready",
  supportedActions: ["scroll"],
} as const;

const run = {
  completedAt: null,
  createdAt: 101,
  currentActionId: "act_cu",
  failureCode: null,
  failureMessage: null,
  hostId: "host_cu",
  id: "run_cu",
  status: "awaiting-action-confirmation",
  target: { appDisplayName: "Notes", appId: "com.apple.Notes" },
  threadId: "thr_cu",
  updatedAt: 102,
} as const;

const computerUseAction = {
  approvalInteractionId: "int_cu",
  completedAt: null,
  createdAt: 103,
  failureCode: null,
  failureMessage: null,
  hostId: "host_cu",
  id: "act_cu",
  kind: "scroll",
  proposal: {
    direction: "down",
    elementIndex: "4",
    expectedElementText: "Notes list",
    kind: "scroll",
    pages: 0.25,
    target: { appDisplayName: "Notes", appId: "com.apple.Notes" },
  },
  providerToolCallId: "tool_cu",
  providerTurnId: "turn_cu",
  risk: "reversible",
  runId: "run_cu",
  startedAt: null,
  status: "awaiting-confirmation",
  threadId: "thr_cu",
  verificationSummary: null,
} as const;

describe("tdw computer-use command output", () => {
  setupCommandOutputTestEnvironment();

  const register: CommandRegistrar = (program) =>
    registerComputerUseCommands(program, () => "http://server");

  it("keeps a pending user action explicit in JSON status output", async () => {
    vi.stubEnv("BB_THREAD_ID", "thr_cu");
    const get = vi.fn(async () => ({
      capability,
      currentAction: computerUseAction,
      run,
      userActionRequired: {
        actionId: computerUseAction.id,
        interactionId: "int_cu",
        kind: "user_action_required",
        reason: "action-approval",
      },
    }));
    stubServerApi({ "v1.threads.:id.computer-use.$get": get });

    await runCommand(["computer-use", "status", "--self", "--json"], register);

    expect(get).toHaveBeenCalledWith({ param: { id: "thr_cu" } });
    expect(collectLogLines(vi.mocked(console.log))).toEqual([
      JSON.stringify(
        {
          capability,
          currentAction: computerUseAction,
          run,
          userActionRequired: {
            actionId: computerUseAction.id,
            interactionId: "int_cu",
            kind: "user_action_required",
            reason: "action-approval",
          },
        },
        null,
        2,
      ),
    ]);
  });

  it("reads a bounded audit page without printing element text", async () => {
    const get = vi.fn(async () => ({
      actions: [computerUseAction],
      nextOffset: 12,
    }));
    stubServerApi({ "v1.threads.:id.computer-use.actions.$get": get });

    await runCommand(
      ["computer-use", "audit", "thr_cu", "--limit", "10", "--offset", "2"],
      register,
    );

    expect(get).toHaveBeenCalledWith({
      param: { id: "thr_cu" },
      query: { limit: "10", offset: "2" },
    });
    expect(collectLogLines(vi.mocked(console.log))).toEqual([
      "Computer Use actions for Thread thr_cu:",
      "  act_cu: scroll awaiting-confirmation",
      "    Application: Notes",
      "    Risk: reversible",
      "    Approval interaction: int_cu",
      "Next offset: 12",
    ]);
  });

  it("maps pause and cancel to distinct run controls", async () => {
    const pause = vi.fn(async () => ({
      currentAction: null,
      outcome: "paused",
      run: { ...run, currentActionId: null, status: "paused" },
    }));
    const cancel = vi.fn(async () => ({
      currentAction: null,
      outcome: "cancelled",
      run: { ...run, currentActionId: null, status: "cancelled" },
    }));
    stubServerApi({
      "v1.threads.:id.computer-use.cancel.$post": cancel,
      "v1.threads.:id.computer-use.pause.$post": pause,
    });

    await runCommand(["computer-use", "pause", "thr_cu"], register);
    await runCommand(["computer-use", "cancel", "thr_cu", "--json"], register);

    expect(pause).toHaveBeenCalledWith({ param: { id: "thr_cu" } });
    expect(cancel).toHaveBeenCalledWith({ param: { id: "thr_cu" } });
    expect(collectLogLines(vi.mocked(console.log))).toEqual([
      "Computer Use for Thread thr_cu: paused",
      "  Run: run_cu (paused)",
      JSON.stringify(
        {
          currentAction: null,
          outcome: "cancelled",
          run: { ...run, currentActionId: null, status: "cancelled" },
        },
        null,
        2,
      ),
    ]);
  });

  it("rejects an invalid audit page before calling the server", async () => {
    const get = vi.fn(async () => ({ actions: [], nextOffset: null }));
    stubServerApi({ "v1.threads.:id.computer-use.actions.$get": get });

    await expect(
      runCommand(
        ["computer-use", "audit", "thr_cu", "--offset", "-1"],
        register,
      ),
    ).rejects.toThrow("process.exit:1");

    expect(get).not.toHaveBeenCalled();
    expect(vi.mocked(console.error)).toHaveBeenCalledWith(
      "Error: --offset must be a non-negative integer.",
    );
  });

  it("rejects numeric notation that is not an integer CLI token", async () => {
    const get = vi.fn(async () => ({ actions: [], nextOffset: null }));
    stubServerApi({ "v1.threads.:id.computer-use.actions.$get": get });

    await expect(
      runCommand(
        ["computer-use", "audit", "thr_cu", "--limit", "1e2"],
        register,
      ),
    ).rejects.toThrow("process.exit:1");

    expect(get).not.toHaveBeenCalled();
    expect(vi.mocked(console.error)).toHaveBeenCalledWith(
      "Error: --limit must be a positive integer no greater than 100.",
    );
  });
});
