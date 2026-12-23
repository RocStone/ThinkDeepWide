import { describe, expect, it, vi } from "vitest";
import type { ThreadTimelineGoal } from "@bb/domain";
import {
  collectLogLines,
  runCommand,
  setupCommandOutputTestEnvironment,
  stubServerApi,
} from "../helpers/command-output-harness.js";
import type { CommandRegistrar } from "../helpers/command-output-harness.js";
import { registerThreadCommands } from "../../commands/thread/index.js";

const goal: ThreadTimelineGoal = {
  objective: "Finish the Goal control surface",
  sourceSeq: 42,
  status: "active",
  timeUsedSeconds: 15,
  tokenBudget: null,
  tokensUsed: 512,
  updatedAt: 100,
};

describe("tdw thread goal command output", () => {
  setupCommandOutputTestEnvironment();

  const register: CommandRegistrar = (program) =>
    registerThreadCommands(program, () => "http://server");

  it("reads and prints the current Goal", async () => {
    const get = vi.fn(async () => ({ goal }));
    stubServerApi({ "v1.threads.:id.goal.$get": get });

    await runCommand(["thread", "goal", "get", "thread-goal"], register);

    expect(get).toHaveBeenCalledWith({ param: { id: "thread-goal" } });
    expect(collectLogLines(vi.mocked(console.log))).toEqual([
      "Thread thread-goal Goal:",
      `  Objective: ${goal.objective}`,
      "  Status: active",
      "  Source sequence: 42",
      "  Token budget: unlimited",
      "  Tokens used: 512",
      "  Time used: 15 seconds",
    ]);
  });

  it("sets a Goal and preserves the mutation result in JSON output", async () => {
    const post = vi.fn(async () => ({ changed: true, goal }));
    stubServerApi({ "v1.threads.:id.goal.$post": post });

    await runCommand(
      [
        "thread",
        "goal",
        "set",
        "thread-goal",
        "--objective",
        goal.objective,
        "--json",
      ],
      register,
    );

    expect(post).toHaveBeenCalledWith({
      json: { objective: goal.objective, status: "active" },
      param: { id: "thread-goal" },
    });
    expect(collectLogLines(vi.mocked(console.log))).toEqual([
      JSON.stringify({ changed: true, goal }, null, 2),
    ]);
  });

  it("creates a paused Goal without starting autonomous execution", async () => {
    const post = vi.fn(async () => ({
      changed: true,
      goal: { ...goal, status: "paused" as const },
    }));
    stubServerApi({ "v1.threads.:id.goal.$post": post });

    await runCommand(
      [
        "thread",
        "goal",
        "set",
        "thread-goal",
        "--objective",
        goal.objective,
        "--paused",
      ],
      register,
    );

    expect(post).toHaveBeenCalledWith({
      json: { objective: goal.objective, status: "paused" },
      param: { id: "thread-goal" },
    });
  });

  it("pauses a Goal using its current projection revision", async () => {
    const get = vi.fn(async () => ({ goal }));
    const patch = vi.fn(async () => ({
      changed: true,
      goal: { ...goal, status: "paused" as const },
    }));
    stubServerApi({
      "v1.threads.:id.goal.$get": get,
      "v1.threads.:id.goal.status.$patch": patch,
    });

    await runCommand(["thread", "goal", "pause", "thread-goal"], register);

    expect(patch).toHaveBeenCalledWith({
      json: { expectedSourceSeq: goal.sourceSeq, status: "paused" },
      param: { id: "thread-goal" },
    });
    expect(collectLogLines(vi.mocked(console.log))).toContain(
      "Thread thread-goal Goal paused",
    );
  });

  it("fetches the current source sequence before editing a Goal", async () => {
    const get = vi.fn(async () => ({ goal }));
    const patch = vi.fn(async () => ({ changed: true, goal }));
    stubServerApi({
      "v1.threads.:id.goal.$get": get,
      "v1.threads.:id.goal.$patch": patch,
    });

    await runCommand(
      [
        "thread",
        "goal",
        "edit",
        "thread-goal",
        "--objective",
        "Use the latest objective",
      ],
      register,
    );

    expect(get).toHaveBeenCalledWith({ param: { id: "thread-goal" } });
    expect(patch).toHaveBeenCalledWith({
      json: {
        expectedSourceSeq: goal.sourceSeq,
        objective: "Use the latest objective",
      },
      param: { id: "thread-goal" },
    });
    expect(collectLogLines(vi.mocked(console.log))).toContain(
      "Thread thread-goal Goal edited",
    );
  });

  it("does not edit when the Thread has no Goal", async () => {
    const get = vi.fn(async () => ({ goal: null }));
    const patch = vi.fn(async () => ({ changed: true, goal }));
    stubServerApi({
      "v1.threads.:id.goal.$get": get,
      "v1.threads.:id.goal.$patch": patch,
    });

    await expect(
      runCommand(
        [
          "thread",
          "goal",
          "edit",
          "thread-goal",
          "--objective",
          "A replacement objective",
        ],
        register,
      ),
    ).rejects.toThrow("process.exit:1");

    expect(patch).not.toHaveBeenCalled();
    expect(vi.mocked(console.error)).toHaveBeenCalledWith(
      "Error: Thread thread-goal does not have a Goal to edit.",
    );
  });

  it("uses an explicit source sequence without an extra Goal read", async () => {
    const get = vi.fn(async () => ({ goal }));
    const patch = vi.fn(async () => ({ changed: false, goal }));
    stubServerApi({
      "v1.threads.:id.goal.$get": get,
      "v1.threads.:id.goal.$patch": patch,
    });

    await runCommand(
      [
        "thread",
        "goal",
        "edit",
        "thread-goal",
        "--objective",
        goal.objective,
        "--expected-source-seq",
        "45",
      ],
      register,
    );

    expect(get).not.toHaveBeenCalled();
    expect(patch).toHaveBeenCalledWith({
      json: { expectedSourceSeq: 45, objective: goal.objective },
      param: { id: "thread-goal" },
    });
    expect(collectLogLines(vi.mocked(console.log))).toContain(
      "Thread thread-goal Goal unchanged",
    );
  });

  it("clears a Goal through the grouped command without removing the compatibility command", async () => {
    const clear = vi.fn(async () => ({ ok: true }));
    stubServerApi({ "v1.threads.:id.goal.clear.$post": clear });

    await runCommand(["thread", "goal", "clear", "thread-goal"], register);
    await runCommand(["thread", "clear-goal", "thread-goal"], register);

    expect(clear).toHaveBeenNthCalledWith(1, {
      param: { id: "thread-goal" },
    });
    expect(clear).toHaveBeenNthCalledWith(2, {
      param: { id: "thread-goal" },
    });
  });
});
