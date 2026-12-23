import { describe, expect, it, vi } from "vitest";
import { ComputerUseActionController } from "./action-controller.js";

function waitForAbort(signal: AbortSignal): Promise<"aborted"> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve("aborted");
      return;
    }
    signal.addEventListener("abort", () => resolve("aborted"), { once: true });
  });
}

describe("ComputerUseActionController", () => {
  it("cancels only the exact action and Thread identity", async () => {
    const controller = new ComputerUseActionController();
    const running = controller.run({
      actionId: "action-1",
      threadId: "thread-1",
      execute: waitForAbort,
    });

    expect(
      controller.cancelAction({ actionId: "action-1", threadId: "thread-2" }),
    ).toBe(false);
    expect(
      controller.cancelAction({ actionId: "action-2", threadId: "thread-1" }),
    ).toBe(false);
    expect(
      controller.cancelAction({ actionId: "action-1", threadId: "thread-1" }),
    ).toBe(true);
    await expect(running).resolves.toBe("aborted");
  });

  it("cancels only actions owned by the stopped Thread", async () => {
    const controller = new ComputerUseActionController();
    const first = controller.run({
      actionId: "action-1",
      threadId: "thread-1",
      execute: waitForAbort,
    });
    const secondExecute = vi.fn(async () => "completed" as const);
    const second = controller.run({
      actionId: "action-2",
      threadId: "thread-2",
      execute: secondExecute,
    });

    expect(controller.cancelThread("thread-1")).toBe(1);
    await expect(first).resolves.toBe("aborted");
    await expect(second).resolves.toBe("completed");
    expect(secondExecute).toHaveBeenCalledOnce();
    expect(controller.activeCount()).toBe(0);
  });

  it("aborts every active action during Host shutdown", async () => {
    const controller = new ComputerUseActionController();
    const first = controller.run({
      actionId: "action-1",
      threadId: "thread-1",
      execute: waitForAbort,
    });
    const second = controller.run({
      actionId: "action-2",
      threadId: "thread-2",
      execute: waitForAbort,
    });

    controller.shutdown();

    await expect(Promise.all([first, second])).resolves.toEqual([
      "aborted",
      "aborted",
    ]);
    expect(controller.activeCount()).toBe(0);
  });

  it("aborts an action at the Host deadline", async () => {
    const controller = new ComputerUseActionController();

    await expect(
      controller.run({
        actionId: "action-timeout",
        threadId: "thread-1",
        timeoutMs: 5,
        execute: waitForAbort,
      }),
    ).resolves.toBe("aborted");
    expect(controller.activeCount()).toBe(0);
  });
});
