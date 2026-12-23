// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  pluginThreadSecondaryPanelIsSelected,
  usePluginThreadSecondaryPanelSelection,
} from "./plugin-thread-secondary-panel";
import type { PluginThreadSecondaryPanelSlot } from "./plugin-slots";

const TREE = {
  pluginId: "chat-tree",
  id: "logical-tree",
  title: "Conversation tree",
  defaultOpen: true,
  generation: 1,
  component: () => null,
} satisfies PluginThreadSecondaryPanelSlot;

const OTHER = {
  pluginId: "other",
  id: "other-panel",
  title: "Other",
  defaultOpen: false,
  generation: 1,
  component: () => null,
} satisfies PluginThreadSecondaryPanelSlot;

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("pluginThreadSecondaryPanelIsSelected", () => {
  it("is false when the plugin selection is closed even if a default panel exists", () => {
    expect(pluginThreadSecondaryPanelIsSelected(null, TREE)).toBe(false);
  });

  it("is true when the selected plugin panel is the visible one", () => {
    expect(pluginThreadSecondaryPanelIsSelected(TREE, TREE)).toBe(true);
    expect(pluginThreadSecondaryPanelIsSelected(TREE, OTHER)).toBe(false);
  });
});

describe("usePluginThreadSecondaryPanelSelection", () => {
  it("selects a defaultOpen panel until Info/Diff closes it", () => {
    const { result } = renderHook(() =>
      usePluginThreadSecondaryPanelSelection([TREE, OTHER]),
    );
    expect(result.current.activePanel).toEqual(TREE);

    act(() => {
      result.current.close();
    });
    expect(result.current.activePanel).toBeNull();

    act(() => {
      result.current.select(TREE);
    });
    expect(result.current.activePanel).toEqual(TREE);
  });
});
