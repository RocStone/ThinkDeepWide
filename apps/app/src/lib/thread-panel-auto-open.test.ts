import { describe, expect, it, vi } from "vitest";
import {
  createThreadPanelAutoOpenDispatcher,
  type ThreadPanelAutoOpenTarget,
} from "./thread-panel-auto-open";
import type { PluginSignal } from "@bb/server-contract";

function setup() {
  const dispatcher = createThreadPanelAutoOpenDispatcher();
  const open = vi.fn(() => true);
  const target: ThreadPanelAutoOpenTarget = {
    threadId: "new-session",
    isFocused: true,
    panels: [
      {
        pluginId: "chat-tree",
        generation: 1,
        id: "logical-tree",
        title: "Tree",
        defaultOpen: false,
        experimental_autoOpenSignal: "first-user-turn-accepted",
        component: () => null,
      },
    ],
    open,
  };
  const unregister = dispatcher.register(() => target);
  const signal: PluginSignal = {
    type: "plugin-signal",
    pluginId: "chat-tree",
    channel: "first-user-turn-accepted",
    payload: { threadId: "new-session" },
  };
  return { dispatcher, open, target, unregister, signal };
}

describe("first accepted panel opening", () => {
  it("opens a closed panel once and does not reopen after a manual close or remount", () => {
    const { dispatcher, open, signal, unregister, target } = setup();
    dispatcher.receive(signal);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(target.panels[0]);
    open.mockClear();
    dispatcher.receive(signal);
    unregister();
    dispatcher.register(() => target);
    dispatcher.receive(signal);
    expect(open).not.toHaveBeenCalled();
  });

  it("consumes a late notification without opening when returning to that session", () => {
    const { dispatcher, open, signal, target } = setup();
    target.threadId = "elsewhere";
    dispatcher.receive(signal);
    target.threadId = "new-session";
    dispatcher.receive(signal);
    expect(open).not.toHaveBeenCalled();
  });

  it("selects the focused pane regardless of registration order", () => {
    const { dispatcher, open, signal, target } = setup();
    target.isFocused = false;
    const focusedOpen = vi.fn(() => true);
    dispatcher.register(() => ({
      ...target,
      isFocused: true,
      open: focusedOpen,
    }));
    dispatcher.receive(signal);
    expect(open).not.toHaveBeenCalled();
    expect(focusedOpen).toHaveBeenCalledTimes(1);
  });

  it("does not defer an unfocused event and allows each separate new session once", () => {
    const { dispatcher, open, signal, target } = setup();
    target.isFocused = false;
    dispatcher.receive(signal);
    target.isFocused = true;
    dispatcher.receive(signal);
    expect(open).not.toHaveBeenCalled();
    target.threadId = "second-session";
    dispatcher.receive({ ...signal, payload: { threadId: target.threadId } });
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("ignores other owners, channels and malformed payloads", () => {
    const { dispatcher, open, signal } = setup();
    dispatcher.receive({ ...signal, pluginId: "other" });
    dispatcher.receive({ ...signal, channel: "tree-changed" });
    for (const payload of [null, {}, { threadId: 1 }, { threadId: " " }])
      dispatcher.receive({ ...signal, payload });
    expect(open).not.toHaveBeenCalled();
    dispatcher.receive(signal);
    expect(open).toHaveBeenCalledTimes(1);
  });
});
