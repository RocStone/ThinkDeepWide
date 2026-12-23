interface ActiveComputerUseAction {
  actionId: string;
  controller: AbortController;
  threadId: string;
}

export interface RunComputerUseActionArgs<TResult> {
  actionId: string;
  execute: (signal: AbortSignal) => Promise<TResult>;
  threadId: string;
  timeoutMs?: number;
}

/**
 * Owns only Host-local process cancellation. Durable action and run state
 * remain Server-owned, and the typed client decides whether cancellation was
 * early enough to prove that no operating-system input occurred.
 */
export class ComputerUseActionController {
  private readonly activeByActionId = new Map<
    string,
    ActiveComputerUseAction
  >();

  async run<TResult>(
    args: RunComputerUseActionArgs<TResult>,
  ): Promise<TResult> {
    if (this.activeByActionId.has(args.actionId)) {
      throw new Error(`Computer Use action ${args.actionId} is already active`);
    }
    const controller = new AbortController();
    this.activeByActionId.set(args.actionId, {
      actionId: args.actionId,
      controller,
      threadId: args.threadId,
    });
    const timer =
      args.timeoutMs === undefined
        ? null
        : setTimeout(() => controller.abort(), args.timeoutMs);
    try {
      return await args.execute(controller.signal);
    } finally {
      if (timer !== null) clearTimeout(timer);
      const current = this.activeByActionId.get(args.actionId);
      if (current?.controller === controller) {
        this.activeByActionId.delete(args.actionId);
      }
    }
  }

  cancelThread(threadId: string): number {
    let cancelled = 0;
    for (const active of this.activeByActionId.values()) {
      if (active.threadId !== threadId || active.controller.signal.aborted) {
        continue;
      }
      active.controller.abort();
      cancelled += 1;
    }
    return cancelled;
  }

  cancelAction(args: { actionId: string; threadId: string }): boolean {
    const active = this.activeByActionId.get(args.actionId);
    if (
      !active ||
      active.threadId !== args.threadId ||
      active.controller.signal.aborted
    ) {
      return false;
    }
    active.controller.abort();
    return true;
  }

  shutdown(): void {
    for (const active of this.activeByActionId.values()) {
      active.controller.abort();
    }
  }

  activeCount(): number {
    return this.activeByActionId.size;
  }
}
