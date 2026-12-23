const STORAGE_PREFIX = "thinkdeepwide.tree-reference-lines.";
const fallback = new Map<string, boolean>();

export function readReferenceLinesVisible(treeKey: string): boolean {
  if (fallback.has(treeKey)) return fallback.get(treeKey)!;
  try {
    return (
      globalThis.localStorage?.getItem(STORAGE_PREFIX + treeKey) !== "hidden"
    );
  } catch {
    return true;
  }
}

export function writeReferenceLinesVisible(
  treeKey: string,
  visible: boolean,
): void {
  try {
    if (!globalThis.localStorage) throw new Error("Storage unavailable");
    globalThis.localStorage.setItem(
      STORAGE_PREFIX + treeKey,
      visible ? "visible" : "hidden",
    );
    fallback.delete(treeKey);
  } catch {
    // Node selection may remount the panel even when storage is unavailable.
    fallback.set(treeKey, visible);
  }
}
