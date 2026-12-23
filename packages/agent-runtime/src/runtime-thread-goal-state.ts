import { LEGACY_CODEX_GOAL_EXTENSION_KIND } from "@bb/domain";
import type { ThreadEvent, ThreadTimelineGoalStatus } from "@bb/domain";

interface PendingGoalClearWaiter {
  afterRevision: number;
  resolve: (confirmed: boolean) => void;
  timeout: ReturnType<typeof setTimeout>;
}

export interface GoalUpdateExpectation {
  objective: string;
  status: ThreadTimelineGoalStatus;
  tokenBudget: number | null;
  tokensUsed: number;
  timeUsedSeconds: number;
}

interface ObservedGoalUpdate {
  event: Extract<ThreadEvent, { type: "thread/extensionState/updated" }>;
  revision: number;
}

const MAX_OBSERVED_GOAL_UPDATES_PER_THREAD = 32;

interface PendingGoalUpdateWaiter {
  afterRevision: number;
  expected: GoalUpdateExpectation;
  resolve: (confirmed: boolean) => void;
  timeout: ReturnType<typeof setTimeout>;
}

interface WaitForGoalClearArgs {
  afterRevision: number;
  threadId: string;
  timeoutMs: number;
}

export interface WaitForGoalUpdateArgs {
  afterRevision: number;
  expected: GoalUpdateExpectation;
  threadId: string;
  timeoutMs: number;
}

function isGoalExtensionEvent(
  event: ThreadEvent,
): event is Extract<ThreadEvent, { type: "thread/extensionState/updated" }> {
  return (
    event.type === "thread/extensionState/updated" &&
    event.kind === LEGACY_CODEX_GOAL_EXTENSION_KIND
  );
}

function matchesExpectedGoal(
  event: Extract<ThreadEvent, { type: "thread/extensionState/updated" }>,
  expected: GoalUpdateExpectation,
): boolean {
  const payload = event.payload;
  if (payload === null || typeof payload !== "object") {
    return false;
  }
  const record = payload as Record<string, unknown>;
  return (
    record.objective === expected.objective &&
    record.status === expected.status &&
    record.tokenBudget === expected.tokenBudget &&
    record.tokensUsed === expected.tokensUsed &&
    record.timeUsedSeconds === expected.timeUsedSeconds
  );
}

export class RuntimeThreadGoalState {
  private readonly clearRevisionByThreadId = new Map<string, number>();
  private readonly clearWaitersByThreadId = new Map<
    string,
    Set<PendingGoalClearWaiter>
  >();
  private readonly updateRevisionByThreadId = new Map<string, number>();
  private readonly updatesByThreadId = new Map<string, ObservedGoalUpdate[]>();
  private readonly updateWaitersByThreadId = new Map<
    string,
    Set<PendingGoalUpdateWaiter>
  >();

  clear(): void {
    this.clearRevisionByThreadId.clear();
    for (const threadId of [...this.clearWaitersByThreadId.keys()]) {
      this.resolveWaiters(threadId, false);
    }
    this.updateRevisionByThreadId.clear();
    this.updatesByThreadId.clear();
    for (const threadId of [...this.updateWaitersByThreadId.keys()]) {
      this.resolveUpdateWaiters(threadId, false);
    }
  }

  clearThread(threadId: string): void {
    this.clearRevisionByThreadId.delete(threadId);
    this.resolveWaiters(threadId, false);
    this.updateRevisionByThreadId.delete(threadId);
    this.updatesByThreadId.delete(threadId);
    this.resolveUpdateWaiters(threadId, false);
  }

  getClearRevision(threadId: string): number {
    return this.clearRevisionByThreadId.get(threadId) ?? 0;
  }

  getUpdateRevision(threadId: string): number {
    return this.updateRevisionByThreadId.get(threadId) ?? 0;
  }

  waitForGoalClear(args: WaitForGoalClearArgs): Promise<boolean> {
    if (this.getClearRevision(args.threadId) > args.afterRevision) {
      return Promise.resolve(true);
    }

    return new Promise((resolve) => {
      const waiters =
        this.clearWaitersByThreadId.get(args.threadId) ??
        new Set<PendingGoalClearWaiter>();
      this.clearWaitersByThreadId.set(args.threadId, waiters);
      const waiter: PendingGoalClearWaiter = {
        afterRevision: args.afterRevision,
        resolve,
        timeout: setTimeout(() => {
          waiters.delete(waiter);
          if (waiters.size === 0) {
            this.clearWaitersByThreadId.delete(args.threadId);
          }
          resolve(false);
        }, args.timeoutMs),
      };
      waiters.add(waiter);
    });
  }

  waitForGoalUpdate(args: WaitForGoalUpdateArgs): Promise<boolean> {
    const updates = this.updatesByThreadId.get(args.threadId) ?? [];
    if (
      updates.some(
        (update) =>
          update.revision > args.afterRevision &&
          matchesExpectedGoal(update.event, args.expected),
      )
    ) {
      return Promise.resolve(true);
    }

    return new Promise((resolve) => {
      const waiters =
        this.updateWaitersByThreadId.get(args.threadId) ??
        new Set<PendingGoalUpdateWaiter>();
      this.updateWaitersByThreadId.set(args.threadId, waiters);
      const waiter: PendingGoalUpdateWaiter = {
        afterRevision: args.afterRevision,
        expected: args.expected,
        resolve,
        timeout: setTimeout(() => {
          waiters.delete(waiter);
          if (waiters.size === 0) {
            this.updateWaitersByThreadId.delete(args.threadId);
          }
          resolve(false);
        }, args.timeoutMs),
      };
      waiters.add(waiter);
    });
  }

  observe(event: ThreadEvent): void {
    if (!isGoalExtensionEvent(event)) {
      return;
    }
    if (event.payload !== null) {
      const revision = this.getUpdateRevision(event.threadId) + 1;
      this.updateRevisionByThreadId.set(event.threadId, revision);
      const updates = this.updatesByThreadId.get(event.threadId) ?? [];
      updates.push({ event, revision });
      if (updates.length > MAX_OBSERVED_GOAL_UPDATES_PER_THREAD) {
        updates.splice(
          0,
          updates.length - MAX_OBSERVED_GOAL_UPDATES_PER_THREAD,
        );
      }
      this.updatesByThreadId.set(event.threadId, updates);
      const waiters = this.updateWaitersByThreadId.get(event.threadId);
      if (waiters) {
        for (const waiter of [...waiters]) {
          if (
            revision > waiter.afterRevision &&
            matchesExpectedGoal(event, waiter.expected)
          ) {
            waiters.delete(waiter);
            clearTimeout(waiter.timeout);
            waiter.resolve(true);
          }
        }
        if (waiters.size === 0) {
          this.updateWaitersByThreadId.delete(event.threadId);
        }
      }
      return;
    }

    const revision = this.getClearRevision(event.threadId) + 1;
    this.clearRevisionByThreadId.set(event.threadId, revision);
    const waiters = this.clearWaitersByThreadId.get(event.threadId);
    if (!waiters) {
      return;
    }

    this.clearWaitersByThreadId.delete(event.threadId);
    for (const waiter of waiters) {
      clearTimeout(waiter.timeout);
      waiter.resolve(revision > waiter.afterRevision);
    }
  }

  private resolveWaiters(threadId: string, confirmed: boolean): void {
    const waiters = this.clearWaitersByThreadId.get(threadId);
    if (!waiters) {
      return;
    }

    this.clearWaitersByThreadId.delete(threadId);
    for (const waiter of waiters) {
      clearTimeout(waiter.timeout);
      waiter.resolve(confirmed);
    }
  }

  private resolveUpdateWaiters(threadId: string, confirmed: boolean): void {
    const waiters = this.updateWaitersByThreadId.get(threadId);
    if (!waiters) {
      return;
    }

    this.updateWaitersByThreadId.delete(threadId);
    for (const waiter of waiters) {
      clearTimeout(waiter.timeout);
      waiter.resolve(confirmed);
    }
  }
}
