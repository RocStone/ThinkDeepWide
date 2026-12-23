import type { DbQueryConnection } from "@bb/db";
import type { ThreadProvisionContext } from "./thread-provisioning-context.js";

const activeThreadProvisionContexts = new Map<string, ThreadProvisionContext>();

export function rememberActiveThreadProvisionContext(entry: {
  context: ThreadProvisionContext;
  threadId: string;
  db?: DbQueryConnection;
}): void {
  activeThreadProvisionContexts.set(entry.threadId, entry.context);
}

export function forgetActiveThreadProvisionContext(threadId: string): void {
  activeThreadProvisionContexts.delete(threadId);
}

export function getActiveThreadProvisionContext(
  threadId: string,
  _db?: DbQueryConnection,
): ThreadProvisionContext | null {
  return activeThreadProvisionContexts.get(threadId) ?? null;
}
