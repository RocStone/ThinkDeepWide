// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  NodeContextReferences,
  NodeMemoryWorkingActivities,
} from "./NodeContextReferences.js";
import type {
  TimelineNodeContextReference,
  TimelineNodeMemoryActivity,
} from "./types.js";

const source = {
  sourceNodeId: "node_source",
  sourceNodeLabel: "Keep shared provider sessions",
};

function reference(
  overrides: Partial<TimelineNodeContextReference> = {},
): TimelineNodeContextReference {
  return {
    consumingTurnId: "turn_consumer",
    disclosureLevel: "detail",
    origin: "automatic",
    referenceId: "ref_1",
    ...source,
    state: "supplied",
    ...overrides,
  };
}

function activity(
  overrides: Partial<TimelineNodeMemoryActivity> = {},
): TimelineNodeMemoryActivity {
  return {
    disclosureLevel: "detail",
    errorMessage: null,
    operation: "read",
    operationId: "op_1",
    ...source,
    state: "in-progress",
    ...overrides,
  };
}

afterEach(cleanup);

describe("NodeContextReferences", () => {
  it("aggregates repeated automatic reads while retaining a distinct explicit request", () => {
    render(
      <NodeContextReferences
        references={[
          reference({
            disclosureLevel: "detail",
            referenceId: "ref_auto_detail",
          }),
          reference({
            disclosureLevel: "response",
            referenceId: "ref_auto_response",
          }),
          reference({
            origin: "explicit",
            referenceId: "ref_explicit",
            state: "requested",
          }),
        ]}
      />,
    );

    expect(screen.getByText("Node context")).toBeTruthy();
    expect(screen.getByText("Automatic")).toBeTruthy();
    expect(screen.getByText("Explicit")).toBeTruthy();
    expect(screen.getAllByText("Keep shared provider sessions")).toHaveLength(
      2,
    );
    expect(screen.getByText("Response")).toBeTruthy();
    expect(screen.getByText("×2")).toBeTruthy();
    expect(
      document.querySelectorAll(
        '[data-node-context-reference-origin="automatic"]',
      ),
    ).toHaveLength(1);
  });

  it("opens a source Node without making the disclosure itself responsible for navigation", () => {
    const onOpenNode = vi.fn();
    render(
      <NodeContextReferences
        references={[reference()]}
        onOpenNode={onOpenNode}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: source.sourceNodeLabel }),
    );

    expect(onOpenNode).toHaveBeenCalledWith("node_source");
  });
});

describe("NodeMemoryWorkingActivities", () => {
  it("shows the live operation and exposes a retry only for a failed read", () => {
    const onRetry = vi.fn();
    render(
      <NodeMemoryWorkingActivities
        activities={[
          activity({ operation: "search", disclosureLevel: null }),
          activity({
            errorMessage: "The source response is temporarily unavailable.",
            operationId: "op_failed",
            state: "error",
          }),
        ]}
        onRetry={onRetry}
      />,
    );

    expect(screen.getByText("Searching Node memory")).toBeTruthy();
    expect(screen.getByText("Node memory read failed")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain(
      "The source response is temporarily unavailable.",
    );

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(onRetry).toHaveBeenCalledWith("op_failed");
  });

  it("labels a directory search as Tree context instead of inventing a source Node", () => {
    render(
      <NodeMemoryWorkingActivities
        activities={[
          activity({
            disclosureLevel: null,
            operation: "search",
            sourceNodeId: null,
            sourceNodeLabel: null,
          }),
        ]}
      />,
    );

    expect(screen.getByText("Searching Node memory")).toBeTruthy();
    expect(screen.getByText("Node context")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("uses the host-provided Simplified Chinese labels", () => {
    render(
      <NodeMemoryWorkingActivities
        labels={{
          context: "节点上下文",
          searching: "正在搜索节点记忆",
        }}
        activities={[
          activity({
            disclosureLevel: null,
            operation: "search",
            sourceNodeId: null,
            sourceNodeLabel: null,
          }),
        ]}
      />,
    );

    expect(screen.getByText("正在搜索节点记忆")).toBeTruthy();
    expect(screen.getByText("节点上下文")).toBeTruthy();
  });
});
