// @vitest-environment jsdom
import { useState } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { PluginSignal } from "@bb/server-contract";
import { useThreadPanelAutoOpen } from "./use-thread-panel-auto-open";
import { usePluginThreadSecondaryPanelSelection } from "./plugin-thread-secondary-panel";
import type { PluginThreadSecondaryPanelSlot } from "./plugin-slots";

const bus = vi.hoisted(() => ({
  handlers: new Set<(signal: PluginSignal) => void>(),
}));
vi.mock("./ws", () => ({
  wsManager: {
    onPluginSignal(handler: (signal: PluginSignal) => void) {
      bus.handlers.add(handler);
      return () => {
        bus.handlers.delete(handler);
      };
    },
  },
}));

const panels: PluginThreadSecondaryPanelSlot[] = [
  {
    id: "logical-tree",
    pluginId: "chat-tree",
    generation: 1,
    title: "Tree",
    defaultOpen: false,
    experimental_autoOpenSignal: "first-user-turn-accepted",
    component: () => null,
  },
];

function Surface() {
  const [threadId, setThreadId] = useState("first");
  const selection = usePluginThreadSecondaryPanelSelection(panels);
  useThreadPanelAutoOpen({
    threadId,
    isFocused: true,
    panels,
    open() {
      selection.select(panels[0]!);
      return true;
    },
  });
  return (
    <>
      <button
        onClick={() => setThreadId(threadId === "first" ? "second" : "first")}
      >
        Switch
      </button>
      <button onClick={selection.close}>Close</button>
      <output>{threadId}</output>
      {selection.activePanel && (
        <section aria-label="Conversation tree">Tree canvas</section>
      )}
    </>
  );
}

function accepted(threadId: string) {
  act(() => {
    for (const handler of bus.handlers)
      handler({
        type: "plugin-signal",
        pluginId: "chat-tree",
        channel: "first-user-turn-accepted",
        payload: { threadId },
      });
  });
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it("opens the actual fixed-panel selection only on the active first acceptance, retaining a manual close", () => {
  const view = render(<Surface />);
  expect(
    screen.queryByRole("region", { name: "Conversation tree" }),
  ).toBeNull();
  accepted("first");
  expect(
    screen.getByRole("region", { name: "Conversation tree" }),
  ).toBeTruthy();
  fireEvent.click(screen.getByText("Close"));
  accepted("first");
  expect(
    screen.queryByRole("region", { name: "Conversation tree" }),
  ).toBeNull();
  accepted("second");
  fireEvent.click(screen.getByText("Switch"));
  accepted("second");
  expect(
    screen.queryByRole("region", { name: "Conversation tree" }),
  ).toBeNull();
  view.unmount();
  expect(bus.handlers.size).toBe(0);
  render(<Surface />);
  accepted("first");
  expect(
    screen.queryByRole("region", { name: "Conversation tree" }),
  ).toBeNull();
});
