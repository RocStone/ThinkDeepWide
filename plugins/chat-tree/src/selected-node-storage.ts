const STORAGE_PREFIX = "thinkdeepwide.tree-selected-node.";
const LEGACY_STORAGE_PREFIX = "thinkdeepwide.legacy.tree-selected-node.";
const memory = new Map<string, string>();

export function treeSelectedNodeStorageKey(
  projectId: string,
  threadId: string,
): string {
  return `${STORAGE_PREFIX}${projectId}:${threadId}`;
}

function readFromLocalStorage(key: string): string | null {
  try {
    const storage = globalThis.localStorage;
    if (storage === undefined) return null;
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function writeToLocalStorage(key: string, value: string): boolean {
  try {
    const storage = globalThis.localStorage;
    if (storage === undefined) return false;
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function readStoredTreeSelectedNode(
  projectId: string,
  threadId: string,
): string | null {
  const key = treeSelectedNodeStorageKey(projectId, threadId);
  const stored =
    readFromLocalStorage(key) ??
    memory.get(key) ??
    readFromLocalStorage(`${LEGACY_STORAGE_PREFIX}${projectId}:${threadId}`);
  if (typeof stored !== "string") return null;
  const trimmed = stored.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function writeStoredTreeSelectedNode(
  projectId: string,
  threadId: string,
  nodeId: string,
): void {
  const trimmed = nodeId.trim();
  if (trimmed.length === 0) return;
  const key = treeSelectedNodeStorageKey(projectId, threadId);
  if (!writeToLocalStorage(key, trimmed)) {
    memory.set(key, trimmed);
  }
}

export function clearStoredTreeSelectedNodesForTests(): void {
  memory.clear();
}
