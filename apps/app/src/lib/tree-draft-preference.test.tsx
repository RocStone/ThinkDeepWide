// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { createStore, Provider } from "jotai";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  getPromptDraftAccessor,
  restorePromptDraftAfterRewind,
  removePluginPromptDraftMentions,
  preservePromptDraftForOperation,
  preservedPromptDraftScope,
  usePromptDraftInputThreadIds,
  usePromptDraftStorage,
} from "@/hooks/usePromptDraftStorage";
import { NodeDraftSetting } from "@/components/settings/NodeDraftSetting";
import {
  independentNodeDraftsAtom,
  TREE_NODE_DRAFTS_STORAGE_KEY,
  treePromptDraftScope,
  useThreadPromptDraftScope,
} from "./tree-draft-preference";

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

function setup() {
  const store = createStore();
  store.set(independentNodeDraftsAtom, true);
  return {
    store,
    wrapper: ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    ),
  };
}

describe("node and shared tree drafts", () => {
  it("keeps node text and attachments across branch, tree and preference switches", () => {
    const { store, wrapper } = setup();
    const props = {
      rootThreadId: "root-a",
      selectedNodeId: "node-a",
      activeThreadId: "execution-1",
    };
    const { result, rerender, unmount } = renderHook(
      (selection) => {
        const scope = useThreadPromptDraftScope(
          "project",
          selection.activeThreadId,
          selection,
        );
        return usePromptDraftStorage(scope);
      },
      { wrapper, initialProps: props },
    );
    const draftA = {
      text: "A draft\nkeep spacing",
      mentions: [],
      attachments: [
        {
          path: "/tmp/draft.txt",
          name: "draft.txt",
          type: "localFile" as const,
          sizeBytes: 1,
        },
      ],
    };
    act(() => result.current.setDraft(draftA));
    rerender({ ...props, selectedNodeId: "node-b" });
    expect(result.current.text).toBe("");
    act(() => result.current.setTextAndMentions("B draft", []));
    rerender({
      ...props,
      selectedNodeId: "node-c",
      activeThreadId: "execution-2",
    });
    expect(result.current.text).toBe("");
    rerender(props);
    expect(result.current.getCurrent()).toEqual(draftA);
    act(() => store.set(independentNodeDraftsAtom, false));
    expect(result.current.text).toBe("");
    act(() =>
      result.current.setDraft({
        text: "shared",
        mentions: [],
        attachments: [],
      }),
    );
    rerender({
      ...props,
      selectedNodeId: "node-b",
      activeThreadId: "execution-2",
    });
    expect(result.current.text).toBe("shared");
    rerender({ ...props, rootThreadId: "root-b" });
    expect(result.current.text).toBe("");
    rerender(props);
    act(() => store.set(independentNodeDraftsAtom, true));
    expect(result.current.getCurrent()).toEqual(draftA);
    rerender({ ...props, selectedNodeId: "node-b" });
    expect(result.current.text).toBe("B draft");
    act(() => window.dispatchEvent(new Event("pagehide")));
    const key = result.current.storageKey;
    unmount();
    window.dispatchEvent(new StorageEvent("storage", { key }));
    expect(JSON.parse(window.localStorage.getItem(key)!)).toMatchObject({
      text: "B draft",
    });
    const restored = renderHook(
      () =>
        usePromptDraftStorage(
          treePromptDraftScope({
            projectId: "project",
            rootThreadId: "root-a",
            nodeId: "node-b",
            independent: true,
          }),
        ),
      { wrapper },
    );
    expect(restored.result.current.text).toBe("B draft");
  });

  it("keeps a late write on its original node and reports node drafts on the visible task", () => {
    const { wrapper } = setup();
    const nodes = { rootThreadId: "late-root", selectedNodeId: "node-a" };
    const { result, rerender } = renderHook(
      (selection) => {
        const draft = usePromptDraftStorage(
          useThreadPromptDraftScope("project", "execution", selection),
        );
        const visibleDrafts = usePromptDraftInputThreadIds([
          { id: "late-root", projectId: "project" },
        ]);
        return { draft, visibleDrafts };
      },
      { wrapper, initialProps: nodes },
    );
    const oldWrite = result.current.draft.setTextAndMentions;
    rerender({ ...nodes, selectedNodeId: "node-b" });
    act(() => oldWrite("late A", []));
    expect(result.current.draft.text).toBe("");
    expect(result.current.visibleDrafts.has("late-root")).toBe(true);
    rerender(nodes);
    expect(result.current.draft.text).toBe("late A");
  });

  it("does not collide project/root boundaries or the empty-tree draft with a node named empty", () => {
    const a = getPromptDraftAccessor(
      treePromptDraftScope({
        projectId: "p-a",
        rootThreadId: "b",
        nodeId: null,
        independent: true,
      }),
    );
    const b = getPromptDraftAccessor(
      treePromptDraftScope({
        projectId: "p",
        rootThreadId: "a-b",
        nodeId: null,
        independent: true,
      }),
    );
    const c = getPromptDraftAccessor(
      treePromptDraftScope({
        projectId: "p-a",
        rootThreadId: "b",
        nodeId: "empty",
        independent: true,
      }),
    );
    expect(new Set([a.storageKey, b.storageKey, c.storageKey]).size).toBe(3);
  });

  it("saves the Settings toggle without erasing either draft mode", () => {
    const { store, wrapper } = setup();
    render(<NodeDraftSetting />, { wrapper });
    const toggle = screen.getByRole("switch", {
      name: "Save drafts separately for each node",
    });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    expect(store.get(independentNodeDraftsAtom)).toBe(false);
    expect(window.localStorage.getItem(TREE_NODE_DRAFTS_STORAGE_KEY)).toBe(
      "false",
    );
    fireEvent.click(toggle);
    expect(store.get(independentNodeDraftsAtom)).toBe(true);
  });
});

describe("Rewind draft restoration", () => {
  const scope = (nodeId: string | null, independent = true) =>
    treePromptDraftScope({
      projectId: "rewind-project",
      rootThreadId: "rewind-root",
      nodeId,
      independent,
    });
  const separator =
    "=======⚠️注意：以上为rewind 节点的 prompt，你可以考虑保留或删除======";
  const draft = (text: string) => ({ text, mentions: [], attachments: [] });

  it("preserves the latest source and parent drafts, mention offsets, whitespace and attachments", () => {
    const source = getPromptDraftAccessor(scope("child"));
    const parent = getPromptDraftAccessor(scope("parent"));
    source.setDraft(draft("old draft"));
    const attachment = {
      type: "localFile" as const,
      path: "/tmp/draft.txt",
      name: "draft.txt",
      sizeBytes: 1,
    };
    source.setDraft({
      text: "  latest @file\n",
      mentions: [
        {
          start: 9,
          end: 14,
          resource: {
            kind: "path",
            source: "workspace",
            entryKind: "file",
            path: "file",
            label: "file",
          },
        },
      ],
      attachments: [attachment],
    });
    parent.setDraft({
      ...draft("parent\n draft"),
      attachments: [attachment, { ...attachment, path: "/tmp/parent.txt" }],
    });
    expect(
      restorePromptDraftAfterRewind({
        source: scope("child"),
        destination: scope("parent"),
        operationId: "restore-latest",
        prompt: "  prompt\n\n",
        separator,
      }),
    ).toBe(true);
    expect(parent.getCurrent().text).toBe(
      `  prompt\n\n\n${separator}\n  latest @file\n\nparent\n draft`,
    );
    const mention = parent.getCurrent().mentions[0]!;
    expect(parent.getCurrent().text.slice(mention.start, mention.end)).toBe(
      "@file",
    );
    expect(parent.getCurrent().attachments.map((item) => item.path)).toEqual([
      "/tmp/draft.txt",
      "/tmp/parent.txt",
    ]);
    expect(source.getCurrent().text).toBe("  latest @file\n");
  });

  it("restores an empty root and inserts only once across callbacks, edits and storage reloads", () => {
    const destination = getPromptDraftAccessor(scope(null));
    const input = {
      source: scope("root-node"),
      destination: scope(null),
      operationId: "root-operation",
      prompt: "first prompt",
      separator,
    };
    expect(restorePromptDraftAfterRewind(input)).toBe(true);
    expect(destination.getCurrent().text).toBe("first prompt");
    destination.setDraft(draft("edited after rewind"));
    window.dispatchEvent(
      new StorageEvent("storage", { key: destination.storageKey }),
    );
    expect(restorePromptDraftAfterRewind(input)).toBe(false);
    expect(destination.getCurrent().text).toBe("edited after rewind");
    destination.setDraft(draft(""));
    expect(restorePromptDraftAfterRewind(input)).toBe(false);
    expect(destination.getCurrent().text).toBe("");
  });

  it("keeps one shared draft and preserves attachment-only drafts", () => {
    const shared = getPromptDraftAccessor(scope("child", false));
    shared.setDraft(draft("shared text"));
    restorePromptDraftAfterRewind({
      source: scope("child", false),
      destination: scope("parent", false),
      operationId: "shared-operation",
      prompt: "original",
      separator,
    });
    expect(shared.getCurrent().text).toBe(
      `original\n${separator}\nshared text`,
    );
    const child = getPromptDraftAccessor(scope("attachment-node"));
    const attachment = {
      type: "localFile" as const,
      path: "/tmp/only.txt",
      name: "only.txt",
      sizeBytes: 1,
    };
    child.setDraft({ ...draft(""), attachments: [attachment] });
    restorePromptDraftAfterRewind({
      source: scope("attachment-node"),
      destination: scope("attachment-parent"),
      operationId: "attachment-operation",
      prompt: "original",
      separator,
    });
    const parent = getPromptDraftAccessor(scope("attachment-parent"));
    expect(parent.getCurrent()).toEqual({
      ...draft(`original\n${separator}`),
      attachments: [attachment],
    });
  });
});

it("removes deleted source references from saved and live drafts while preserving their text and other plugins", () => {
  const source = getPromptDraftAccessor({
    kind: "tree-node",
    projectId: "p",
    rootThreadId: "tree",
    nodeId: "a",
  });
  const shared = getPromptDraftAccessor({
    kind: "tree",
    projectId: "p",
    rootThreadId: "tree",
  });
  const removed = {
    start: 0,
    end: 4,
    resource: {
      kind: "plugin" as const,
      pluginId: "chat-tree",
      itemId: "tree-nodes:gone",
      label: "gone",
    },
  };
  const other = {
    ...removed,
    resource: { ...removed.resource, pluginId: "other-plugin" },
  };
  source.setDraft({
    text: "@old text stays",
    mentions: [removed, other],
    attachments: [],
  });
  shared.setDraft({
    text: "@old shared",
    mentions: [removed],
    attachments: [],
  });
  removePluginPromptDraftMentions("chat-tree", ["tree-nodes:gone"]);
  expect(source.getCurrent()).toEqual({
    text: "@old text stays",
    mentions: [other],
    attachments: [],
  });
  expect(shared.getCurrent()).toEqual({
    text: "@old shared",
    mentions: [],
    attachments: [],
  });
});

it("retains the original draft identity for recovery after changing nodes or reloading", () => {
  const original = {
    kind: "tree-node" as const,
    projectId: "p",
    rootThreadId: "tree",
    nodeId: "old",
  };
  const later = { ...original, nodeId: "later" };
  const source = getPromptDraftAccessor(original);
  source.setDraft({ text: "original draft", mentions: [], attachments: [] });
  preservePromptDraftForOperation("chat-tree", "durable-operation", original);
  source.setDraft({
    text: "latest original draft",
    mentions: [],
    attachments: [],
  });
  preservePromptDraftForOperation("chat-tree", "durable-operation", later);
  const recovered = preservedPromptDraftScope(
    "chat-tree",
    "durable-operation",
    later,
  );
  expect(recovered).toEqual(original);
  restorePromptDraftAfterRewind({
    source: recovered,
    destination: later,
    operationId: "durable-operation",
    prompt: "prompt",
    separator: "warning",
  });
  expect(getPromptDraftAccessor(later).getCurrent().text).toBe(
    "prompt\nwarning\nlatest original draft",
  );
});

it("retains the legacy node draft preference until the user changes it", () => {
  window.localStorage.setItem(
    "chattree.composer.independentNodeDrafts",
    "false",
  );
  const store = createStore();
  render(
    <Provider store={store}>
      <NodeDraftSetting />
    </Provider>,
  );
  expect(store.get(independentNodeDraftsAtom)).toBe(false);
  act(() => store.set(independentNodeDraftsAtom, true));
  expect(window.localStorage.getItem(TREE_NODE_DRAFTS_STORAGE_KEY)).toBe(
    "true",
  );
  expect(
    window.localStorage.getItem("chattree.composer.independentNodeDrafts"),
  ).toBe("false");
});

it("recovers a pre-rebrand Rewind draft identity without overwriting it", () => {
  const original = {
    kind: "tree-node" as const,
    projectId: "p",
    rootThreadId: "t",
    nodeId: "old",
  };
  const later = { ...original, nodeId: "later" };
  window.localStorage.setItem(
    "chattree.draft-operation:chat-tree:legacy-rewind",
    JSON.stringify(original),
  );
  preservePromptDraftForOperation("chat-tree", "legacy-rewind", later);
  expect(
    preservedPromptDraftScope("chat-tree", "legacy-rewind", later),
  ).toEqual(original);
});
