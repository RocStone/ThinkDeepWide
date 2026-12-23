import { useAtomValue } from "jotai";
import { useMemo } from "react";
import { createJsonLocalStorage, getLocalStorage } from "./browser-storage";
import { atomWithStorage } from "jotai/utils";
import type { PromptDraftScope } from "@/hooks/usePromptDraftStorage";
import { useLocation } from "react-router-dom";
import { useRouteState } from "@/hooks/useRouteState";

export const TREE_NODE_DRAFTS_STORAGE_KEY =
  "thinkdeepwide.composer.independentNodeDrafts";
const LEGACY_TREE_NODE_DRAFTS_STORAGE_KEY =
  "chattree.composer.independentNodeDrafts";
const draftPreferenceStorage = createJsonLocalStorage<boolean>(
  (value): value is boolean => typeof value === "boolean",
);
export const independentNodeDraftsAtom = atomWithStorage(
  TREE_NODE_DRAFTS_STORAGE_KEY,
  true,
  {
    ...draftPreferenceStorage,
    getItem: (key, initialValue) =>
      draftPreferenceStorage.getItem(
        getLocalStorage()?.getItem(key) === null
          ? LEGACY_TREE_NODE_DRAFTS_STORAGE_KEY
          : key,
        initialValue,
      ),
    removeItem: (key) => {
      draftPreferenceStorage.removeItem(key);
      draftPreferenceStorage.removeItem(LEGACY_TREE_NODE_DRAFTS_STORAGE_KEY);
    },
  },
  { getOnInit: true },
);

export function treePromptDraftScope(input: {
  projectId: string;
  rootThreadId: string;
  nodeId: string | null;
  independent: boolean;
}): PromptDraftScope {
  return input.independent
    ? {
        kind: "tree-node",
        projectId: input.projectId,
        rootThreadId: input.rootThreadId,
        nodeId: input.nodeId,
      }
    : {
        kind: "tree",
        projectId: input.projectId,
        rootThreadId: input.rootThreadId,
      };
}

export function useThreadPromptDraftScope(
  projectId: string,
  threadId: string,
  selection: {
    rootThreadId: string;
    selectedNodeId: string | null;
  } | null,
): PromptDraftScope {
  const independent = useAtomValue(independentNodeDraftsAtom);
  const rootThreadId = selection?.rootThreadId;
  const nodeId = selection?.selectedNodeId ?? null;
  return useMemo(
    () =>
      rootThreadId === undefined
        ? { kind: "thread", projectId, threadId }
        : treePromptDraftScope({
            projectId,
            rootThreadId,
            nodeId,
            independent,
          }),
    [projectId, threadId, rootThreadId, nodeId, independent],
  );
}

export function useRoutePromptDraftScope(): PromptDraftScope {
  const { projectId, threadId } = useRouteState();
  const location = useLocation();
  const state: unknown = location.state;
  const selection: unknown =
    typeof state === "object" && state !== null
      ? Reflect.get(state, "pluginThreadConversationSelection")
      : null;
  const nodeId: unknown =
    typeof selection === "object" && selection !== null
      ? Reflect.get(selection, "selectedNodeId")
      : undefined;
  const root: unknown =
    typeof selection === "object" && selection !== null
      ? Reflect.get(selection, "rootThreadId")
      : undefined;
  const scope = useThreadPromptDraftScope(
    projectId ?? "",
    threadId ?? "",
    root === threadId &&
      typeof root === "string" &&
      (typeof nodeId === "string" || nodeId === null)
      ? { rootThreadId: root, selectedNodeId: nodeId }
      : null,
  );
  return threadId !== undefined && projectId !== undefined
    ? scope
    : { kind: "new-thread" };
}
