// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";

const app = await loadPluginApp(() => import("../app"));
const panel = app.threadPanelActions.find(
  (action) => action.id === "rewind-response-node",
)!;
const selection = {
  activeThreadId: "thr_root",
  rootThreadId: "thr_root",
  selectedNodeId: "node_parent",
  segments: [{ threadId: "thr_root", throughSequence: 3 }],
};
const preview = {
  nodeId: "node_branch",
  prompt: "original\n prompt",
  deletedNodeCount: 3,
  targetLabel: "Chosen response",
};
const result = {
  selection,
  operationId: "op_rewind",
  prompt: preview.prompt,
  deletedNodeIds: ["node_branch"],
};
const params = {
  action: "rewind",
  operationId: "op_rewind",
  sourceSeqEnd: 11,
  sourceThreadId: "thr_branch",
  sourceTurnId: "turn_response",
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolveNext) => {
    resolve = resolveNext;
  });
  return { promise, resolve };
}
afterEach(cleanup);

function setup(
  options: {
    prepare?: () => Promise<typeof preview> | typeof preview;
    rewind?: () => Promise<typeof result> | typeof result;
    select?: () => Promise<void>;
    openTree?: () => boolean;
    recover?: boolean;
  } = {},
) {
  const close = vi.fn();
  const prepare = vi.fn(options.prepare ?? (() => preview));
  const rewind = vi.fn(options.rewind ?? (() => result));
  const acknowledge = vi.fn(() => ({ acknowledged: true }));
  const slot = renderSlot(
    panel,
    {
      params: options.recover
        ? { action: "rewind", operationId: "op_rewind", recover: true }
        : params,
      threadId: "thr_root",
      experimental_closePanel: close,
    },
    {
      openThreadSecondaryPanel: options.openTree ?? (() => true),
      selectThreadConversation: options.select,
      rpc: {
        prepareRewind: prepare,
        rewindNode: rewind,
        acknowledgeRewind: acknowledge,
        getRewindOperation: () => ({
          ...preview,
          operationId: "op_rewind",
          completed: true,
        }),
      },
    },
  );
  return { slot, close, prepare, rewind, acknowledge };
}

describe("Rewind confirmation", () => {
  it.each(["cancel", "escape"])(
    "only reads a preview and leaves drafts and nodes untouched on %s",
    async (action) => {
      const { close, rewind, slot } = setup();
      const dialog = await screen.findByRole("alertdialog");
      await screen.findByText(/entire subtree \(3 nodes\)/);
      expect(dialog.textContent).toContain(preview.prompt);
      expect(rewind).not.toHaveBeenCalled();
      expect(slot.navigateCalls).toEqual([]);
      if (action === "cancel")
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      else fireEvent.keyDown(dialog, { key: "Escape" });
      await waitFor(() => expect(close).toHaveBeenCalledOnce());
      expect(rewind).not.toHaveBeenCalled();
      expect(slot.navigateCalls).toEqual([]);
    },
  );

  it("confirms once, restores the original prompt through the draft-preserving host and opens the Tree", async () => {
    const response = deferred<typeof result>();
    const { slot, close, rewind } = setup({ rewind: () => response.promise });
    const button = await screen.findByRole("button", {
      name: "Delete and restore prompt",
    });
    await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
    fireEvent.click(button);
    fireEvent.click(button);
    expect(rewind).toHaveBeenCalledOnce();
    expect(
      slot.navigateCalls.filter(
        (call) => call.method !== "experimental_preserveDraftForOperation",
      ),
    ).toEqual([]);
    await act(async () => {
      response.resolve(result);
      await response.promise;
    });
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(slot.rpcCalls).toContainEqual({
      method: "rewindNode",
      input: {
        rootThreadId: "thr_root",
        nodeId: "node_branch",
        operationId: "op_rewind",
      },
    });
    expect(slot.navigateCalls).toContainEqual({
      method: "experimental_selectThreadConversation",
      selection,
      options: {
        experimental_removedMentionItemIds: ["tree-nodes:node_branch"],
        experimental_restorePrompt: {
          operationId: "op_rewind",
          prompt: preview.prompt,
          separator: expect.stringContaining("prompt from the rewound node"),
        },
      },
    });
  });

  it("ignores a late preview after unmount without deleting or navigating", async () => {
    const response = deferred<typeof preview>();
    const { slot, prepare, rewind } = setup({
      prepare: () => response.promise,
    });
    await waitFor(() => expect(prepare).toHaveBeenCalledOnce());
    slot.unmount();
    await act(async () => {
      response.resolve(preview);
      await response.promise;
    });
    expect(
      slot.navigateCalls.filter(
        (call) => call.method !== "experimental_preserveDraftForOperation",
      ),
    ).toEqual([]);
    expect(rewind).not.toHaveBeenCalled();
  });

  it("keeps the confirmation open and retries the same operation after deletion or navigation failure", async () => {
    const select = vi
      .fn()
      .mockRejectedValueOnce(new Error("Host unavailable"))
      .mockResolvedValue(undefined);
    const rewind = vi
      .fn()
      .mockRejectedValueOnce(new Error("deletion unavailable"))
      .mockResolvedValue(result);
    const { slot, close } = setup({ select, rewind });
    const button = await screen.findByRole("button", {
      name: "Delete and restore prompt",
    });
    await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
    fireEvent.click(button);
    await screen.findByRole("alert");
    expect(
      slot.navigateCalls.filter(
        (call) => call.method !== "experimental_preserveDraftForOperation",
      ),
    ).toEqual([]);
    fireEvent.click(
      screen.getByRole("button", { name: "Retry response action" }),
    );
    await waitFor(() => expect(select).toHaveBeenCalledOnce());
    await screen.findByRole("button", { name: "Retry response action" });
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Retry response action" }),
    );
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(
      slot.rpcCalls
        .filter((call) => call.method === "rewindNode")
        .map((call) => call.input),
    ).toEqual(
      Array(3).fill({
        rootThreadId: "thr_root",
        nodeId: "node_branch",
        operationId: "op_rewind",
      }),
    );
  });

  it("reports failure if the fixed Tree panel cannot open", async () => {
    const { close, acknowledge } = setup({ openTree: () => false });
    const button = await screen.findByRole("button", {
      name: "Delete and restore prompt",
    });
    await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
    fireEvent.click(button);
    await screen.findByRole("alert");
    expect(close).not.toHaveBeenCalled();
    expect(acknowledge).not.toHaveBeenCalled();
  });

  it("recovers a completed operation after reopening without replacing the preserved source draft scope", async () => {
    const { slot, prepare, rewind, acknowledge, close } = setup({
      recover: true,
    });
    const button = await screen.findByRole("button", {
      name: "Recover Rewind",
    });
    expect(screen.getByRole("alertdialog").textContent).toContain(
      "already been deleted",
    );
    expect(prepare).not.toHaveBeenCalled();
    expect(rewind).not.toHaveBeenCalled();
    expect(slot.navigateCalls).toEqual([]);
    fireEvent.click(button);
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(
      slot.navigateCalls.some(
        (call) => call.method === "experimental_preserveDraftForOperation",
      ),
    ).toBe(false);
    expect(slot.rpcCalls).toContainEqual({
      method: "rewindNode",
      input: {
        rootThreadId: "thr_root",
        nodeId: "node_branch",
        operationId: "op_rewind",
      },
    });
    expect(acknowledge).toHaveBeenCalledOnce();
  });

  it("leaves a completed deletion recoverable if the panel closes while its request is pending", async () => {
    const response = deferred<typeof result>();
    const { slot, acknowledge } = setup({ rewind: () => response.promise });
    fireEvent.click(
      await screen.findByRole("button", { name: "Delete and restore prompt" }),
    );
    slot.unmount();
    await act(async () => {
      response.resolve(result);
      await response.promise;
    });
    expect(acknowledge).not.toHaveBeenCalled();
    expect(slot.navigateCalls).toEqual([
      {
        method: "experimental_preserveDraftForOperation",
        operationId: "op_rewind",
      },
    ]);
  });
});
