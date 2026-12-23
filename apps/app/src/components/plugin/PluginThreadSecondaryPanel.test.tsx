// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { PluginThreadSecondaryPanelProps } from "@get-bb/plugin-sdk";
import type { PluginThreadSecondaryPanelSlot } from "@/lib/plugin-slots";
import { PluginThreadSecondaryPanelContent } from "./PluginThreadSecondaryPanel";

function SelectionProbe({
  experimental_activeConversationThreadId,
  experimental_focusView,
  experimental_threadTitle,
  experimental_selectedConversationNodeId,
}: PluginThreadSecondaryPanelProps) {
  return (
    <output data-testid="conversation-selection">
      {experimental_threadTitle}/
      {experimental_selectedConversationNodeId ?? "native-thread"}/
      {experimental_activeConversationThreadId ?? "native-thread"}/
      {experimental_focusView?.available
        ? "focus-available"
        : "focus-unavailable"}
    </output>
  );
}

const PANEL = {
  component: SelectionProbe,
  defaultOpen: true,
  generation: 1,
  id: "selection-probe",
  pluginId: "demo",
  title: "Selection probe",
} satisfies PluginThreadSecondaryPanelSlot;

afterEach(cleanup);

describe("PluginThreadSecondaryPanelContent", () => {
  it("passes the App-owned conversation Node identity into a fixed plugin panel", () => {
    render(
      <PluginThreadSecondaryPanelContent
        experimentalActiveConversationThreadId="thr_branch"
        experimentalFocusView={{
          available: true,
          isActive: false,
          setActive: () => undefined,
        }}
        experimentalSelectedConversationNodeId="node_branch"
        panel={PANEL}
        projectId="proj_demo"
        threadId="thr_root"
        threadTitle="Visible session"
      />,
    );

    expect(screen.getByTestId("conversation-selection").textContent).toBe(
      "Visible session/node_branch/thr_branch/focus-available",
    );
    expect(
      screen.getByTestId("conversation-selection").parentElement?.className,
    ).toContain("flex-col");
  });

  it("keeps the plugin panel instance when the selected conversation node changes", () => {
    const { rerender } = render(
      <PluginThreadSecondaryPanelContent
        experimentalActiveConversationThreadId="thr_branch"
        experimentalFocusView={{
          available: true,
          isActive: false,
          setActive: () => undefined,
        }}
        experimentalSelectedConversationNodeId="node_branch"
        panel={PANEL}
        projectId="proj_demo"
        threadId="thr_root"
        threadTitle="Visible session"
      />,
    );
    const mounted = screen.getByTestId("conversation-selection");

    rerender(
      <PluginThreadSecondaryPanelContent
        experimentalActiveConversationThreadId="thr_other"
        experimentalFocusView={{
          available: true,
          isActive: false,
          setActive: () => undefined,
        }}
        experimentalSelectedConversationNodeId="node_other"
        panel={PANEL}
        projectId="proj_demo"
        threadId="thr_root"
        threadTitle="Visible session"
      />,
    );

    expect(screen.getByTestId("conversation-selection")).toBe(mounted);
    expect(mounted.textContent).toBe(
      "Visible session/node_other/thr_other/focus-available",
    );
  });
});
