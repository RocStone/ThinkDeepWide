import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  clearStoredTreeSelectedNodesForTests,
  readStoredTreeSelectedNode,
  treeSelectedNodeStorageKey,
  writeStoredTreeSelectedNode,
} from "./selected-node-storage.js";

beforeEach(() => {
  const entries = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  clearStoredTreeSelectedNodesForTests();
});

it("retains a legacy selection and writes later selections under the new product key", () => {
  const oldKey = "thinkdeepwide.legacy.tree-selected-node.project:thread";
  localStorage.setItem(oldKey, "old-node");
  expect(readStoredTreeSelectedNode("project", "thread")).toBe("old-node");
  expect(readStoredTreeSelectedNode("other", "thread")).toBeNull();
  writeStoredTreeSelectedNode("project", "thread", "new-node");
  expect(readStoredTreeSelectedNode("project", "thread")).toBe("new-node");
  expect(
    localStorage.getItem(treeSelectedNodeStorageKey("project", "thread")),
  ).toBe("new-node");
  expect(localStorage.getItem(oldKey)).toBe("old-node");
});
