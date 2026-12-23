export const DEFAULT_TREE_WIDTH = 220;

export const MIN_TREE_WIDTH = 160;

export const MIN_EDITOR_WIDTH = 220;

const STORAGE_KEY = "bb-plugin-monaco-editor:file-tree-width";
const OPEN_STORAGE_KEY = "bb-plugin-monaco-editor:files-open";

export function clampTreeWidth(width: number, available: number): number {
  const max = Math.max(MIN_TREE_WIDTH, available - MIN_EDITOR_WIDTH);
  return Math.round(Math.min(Math.max(width, MIN_TREE_WIDTH), max));
}

export function readStoredTreeWidth(): number {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return DEFAULT_TREE_WIDTH;
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_TREE_WIDTH;
    return Math.max(parsed, MIN_TREE_WIDTH);
  } catch {
    return DEFAULT_TREE_WIDTH;
  }
}

export function storeTreeWidth(width: number): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(Math.round(width)));
  } catch {}
}

export function readStoredFilesOpen(): boolean {
  try {
    const raw = window.localStorage.getItem(OPEN_STORAGE_KEY);
    if (raw === null) return true;
    return raw === "1";
  } catch {
    return true;
  }
}

export function storeFilesOpen(open: boolean): void {
  try {
    window.localStorage.setItem(OPEN_STORAGE_KEY, open ? "1" : "0");
  } catch {}
}
