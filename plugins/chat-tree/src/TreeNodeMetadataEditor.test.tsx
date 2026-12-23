// @vitest-environment jsdom
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Popover, PopoverAnchor } from "@bb/shared-ui/popover";
import { CompactViewportOverrideProvider } from "@bb/shared-ui/hooks/use-compact-viewport";
import type { TreeNodeMetadata } from "./rpc.js";
import {
  normalizedHumanLabels,
  TreeNodeMetadataEditor,
} from "./TreeNodeMetadataEditor.js";

type SaveNodeMetadata = (
  input: Pick<
    TreeNodeMetadata,
    "nodeId" | "label" | "humanLabels" | "conclusion" | "summaryOverride"
  >,
) => Promise<void>;

const saveWithoutChanges: SaveNodeMetadata = async () => {};

function metadata(overrides: Partial<TreeNodeMetadata> = {}): TreeNodeMetadata {
  return {
    nodeId: "node_1",
    nodeKind: "accepted",
    localNodeOrder: 1,
    logicalTreeId: "tree_1",
    treeRootThreadId: "thr_root",
    parentNodeId: null,
    owningThreadId: "thr_root",
    timelineThreadId: "thr_root",
    copiedFromNodeId: null,
    acceptedTurnId: "turn_1",
    acceptedEventSeq: 3,
    acceptedAt: 1_000,
    completedAt: 2_000,
    completedEventSeq: 4,
    terminalStatus: "completed",
    readAt: 4,
    acceptedRequestId: "request_1",
    acceptedRequestSeq: 1,
    executionThreadId: "exec_1",
    sourceThreadId: null,
    sourceSeqEnd: null,
    label: "Research plan",
    conclusion: "Keep the evidence separate.",
    quickSummary: "Draft a reproducible plan.",
    summaryFallback: null,
    summaryOverride: "Existing human summary.",
    quickSummaryState: "succeeded",
    quickSummaryModel: "gpt-5.6",
    quickSummaryUsage: {
      cachedInputTokens: 0,
      inputTokens: 10,
      outputTokens: 2,
      totalTokens: 12,
    },
    finalSummary: "Choose the evidence-backed experiment.",
    finalDetail: null,
    suggestedLabels: ["evidence"],
    humanLabels: ["research", "validation"],
    finalEnrichmentState: "succeeded",
    finalEnrichmentModel: "gpt-5.6",
    finalEnrichmentUsage: {
      cachedInputTokens: 0,
      inputTokens: 4,
      outputTokens: 2,
      totalTokens: 6,
    },
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  };
}

function EditorHarness({
  compact = false,
  generatedSummary,
  locale = "en",
  metadataOverrides,
  onAcceptSuggestedLabel = async () => {},
  onSaveMetadata = saveWithoutChanges,
}: {
  compact?: boolean;
  generatedSummary?: string | null;
  locale?: "en" | "zh-Hans";
  metadataOverrides?: Partial<TreeNodeMetadata>;
  onAcceptSuggestedLabel?: (input: {
    nodeId: string;
    label: string;
  }) => Promise<void>;
  onSaveMetadata?: SaveNodeMetadata;
}) {
  const [open, setOpen] = useState(true);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const node = metadata(metadataOverrides);
  const editor = (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <button ref={triggerRef} type="button">
          Node trigger
        </button>
      </PopoverAnchor>
      <TreeNodeMetadataEditor
        generatedSummary={
          generatedSummary === undefined ? node.finalSummary : generatedSummary
        }
        locale={locale}
        metadata={node}
        onAcceptSuggestedLabel={onAcceptSuggestedLabel}
        onOpenChange={setOpen}
        onSaveMetadata={onSaveMetadata}
        open={open}
        returnFocusRef={triggerRef}
        suggestedLabels={node.suggestedLabels}
      />
    </Popover>
  );
  return (
    <CompactViewportOverrideProvider isCompactViewport={compact}>
      {editor}
    </CompactViewportOverrideProvider>
  );
}

beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    (query: string): MediaQueryList => ({
      addEventListener: () => {},
      addListener: () => {},
      dispatchEvent: () => false,
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: () => {},
      removeListener: () => {},
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("TreeNodeMetadataEditor", () => {
  it("shows the generated summary when no human override exists", () => {
    render(
      <EditorHarness
        metadataOverrides={{ summaryOverride: null }}
        generatedSummary="Generated summary for this node."
      />,
    );

    expect(screen.getByLabelText<HTMLTextAreaElement>("Summary").value).toBe(
      "Generated summary for this node.",
    );
  });

  it("normalizes comma-separated human labels without conflating the generated summary", async () => {
    expect(normalizedHumanLabels(" alpha, beta，alpha, gamma ")).toEqual([
      "alpha",
      "beta",
      "gamma",
    ]);
    render(<EditorHarness />);

    expect(
      screen
        .getByLabelText("Edit node details")
        .hasAttribute("data-tree-node-editor"),
    ).toBe(true);
    expect(screen.getByText("Node metadata")).toBeDefined();
    expect(screen.queryByLabelText("Label")).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>("Human labels").value).toBe(
      "research, validation",
    );
    expect(
      screen.getByText("Separate with commas; duplicates are merged."),
    ).toBeDefined();
    expect(
      screen.getByRole("tooltip", {
        name: "Choose the evidence-backed experiment.",
      }),
    ).toBeDefined();
    expect(screen.getByLabelText<HTMLTextAreaElement>("Summary").value).toBe(
      "Existing human summary.",
    );

    const suggestion = screen.getByRole("button", { name: "Add evidence" });
    expect(suggestion.textContent).toBe("evidence");
    fireEvent.click(suggestion);
    await waitFor(() =>
      expect(
        screen.getByLabelText<HTMLInputElement>("Human labels").value,
      ).toBe("research, validation, evidence"),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Restore generated summary" }),
    );
    expect(screen.getByLabelText<HTMLTextAreaElement>("Summary").value).toBe(
      "Choose the evidence-backed experiment.",
    );
  });

  it("clears the persisted override when restoring the generated summary", async () => {
    const save = vi.fn(async () => {});
    render(<EditorHarness onSaveMetadata={save} />);

    const summary = screen.getByLabelText<HTMLTextAreaElement>("Summary");
    fireEvent.click(
      screen.getByRole("button", { name: "Restore generated summary" }),
    );
    expect(summary.value).toBe("Choose the evidence-backed experiment.");

    fireEvent.click(screen.getByRole("button", { name: "Save node details" }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({ summaryOverride: null }),
      ),
    );
  });

  it("updates an untouched generated summary when enrichment arrives while open", async () => {
    const view = render(
      <EditorHarness
        generatedSummary="Initial generated summary."
        metadataOverrides={{ summaryOverride: null }}
      />,
    );
    const summary = screen.getByLabelText<HTMLTextAreaElement>("Summary");
    expect(summary.value).toBe("Initial generated summary.");

    view.rerender(
      <EditorHarness
        generatedSummary="Updated generated summary."
        metadataOverrides={{ summaryOverride: null }}
      />,
    );
    await waitFor(() =>
      expect(summary.value).toBe("Updated generated summary."),
    );
    expect(screen.getByRole("status").getAttribute("data-state")).toBe("clean");
  });

  it("keeps a typed human override when a generated summary updates", async () => {
    const view = render(
      <EditorHarness
        generatedSummary="Initial generated summary."
        metadataOverrides={{ summaryOverride: null }}
      />,
    );
    const summary = screen.getByLabelText<HTMLTextAreaElement>("Summary");
    fireEvent.change(summary, { target: { value: "Human override." } });

    view.rerender(
      <EditorHarness
        generatedSummary="Updated generated summary."
        metadataOverrides={{ summaryOverride: null }}
      />,
    );
    await waitFor(() => expect(summary.value).toBe("Human override."));
  });

  it("retains a rejected suggested label and lets the user retry it", async () => {
    const acceptSuggestedLabel = vi
      .fn()
      .mockRejectedValueOnce(new Error("Host disconnected"))
      .mockResolvedValueOnce(undefined);
    render(<EditorHarness onAcceptSuggestedLabel={acceptSuggestedLabel} />);

    const summary = screen.getByLabelText<HTMLTextAreaElement>("Summary");
    fireEvent.change(summary, {
      target: { value: "Keep this human override." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add evidence" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Your draft is still here",
    );
    expect(summary.value).toBe("Keep this human override.");
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Add evidence" })
        .disabled,
    ).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Add evidence" }));
    await waitFor(() => expect(acceptSuggestedLabel).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(
        screen.getByLabelText<HTMLInputElement>("Human labels").value,
      ).toBe("research, validation, evidence"),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("retains a rejected-save draft, lets the user retry it, and returns focus to its node", async () => {
    const save = vi
      .fn()
      .mockRejectedValueOnce(new Error("Host disconnected"))
      .mockResolvedValueOnce(undefined);
    render(<EditorHarness onSaveMetadata={save} />);

    const summary = screen.getByLabelText<HTMLTextAreaElement>("Summary");
    const labels = screen.getByLabelText<HTMLInputElement>("Human labels");
    fireEvent.change(summary, {
      target: { value: "Keep this human override." },
    });
    fireEvent.change(labels, { target: { value: "alpha, beta，alpha" } });
    fireEvent.click(screen.getByRole("button", { name: "Save node details" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Your draft is still here",
    );
    expect(summary.value).toBe("Keep this human override.");
    expect(labels.value).toBe("alpha, beta，alpha");
    expect(save).toHaveBeenLastCalledWith({
      nodeId: "node_1",
      label: "Research plan",
      humanLabels: ["alpha", "beta"],
      conclusion: "Keep the evidence separate.",
      summaryOverride: "Keep this human override.",
    });
    await waitFor(() => expect(document.activeElement).toBe(summary));

    fireEvent.click(screen.getByRole("button", { name: "Save node details" }));
    expect(await screen.findByText("Saved")).toBeDefined();
    await waitFor(() =>
      expect(screen.queryByLabelText("Edit node details")).toBeNull(),
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Node trigger" }),
      ),
    );
  });

  it("saves a Node name and discards an unsaved replacement on cancel", async () => {
    const save = vi.fn(async () => {});
    render(<EditorHarness onSaveMetadata={save} />);

    const name = screen.getByLabelText<HTMLInputElement>("Node name");
    fireEvent.change(name, { target: { value: "Named decision" } });
    fireEvent.click(screen.getByRole("button", { name: "Save node details" }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({ label: "Named decision" }),
      ),
    );

    cleanup();
    render(<EditorHarness onSaveMetadata={save} />);
    const replacement = screen.getByLabelText<HTMLInputElement>("Node name");
    fireEvent.change(replacement, { target: { value: "Discarded name" } });
    fireEvent.click(
      screen.getByText("Cancel editing node details", { selector: "button" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Discard changes" }),
    );
    await waitFor(() =>
      expect(screen.queryByLabelText("Edit node details")).toBeNull(),
    );
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("uses Escape inside the editor before tree navigation and confirms dirty abandonment", async () => {
    render(<EditorHarness locale="zh-Hans" />);
    expect(screen.getByLabelText("人工标签")).toBeDefined();
    expect(screen.getByText("建议标签")).toBeDefined();
    expect(
      screen.getByRole("button", { name: "添加 evidence" }).textContent,
    ).toBe("evidence");
    const summary = screen.getByLabelText("摘要");
    fireEvent.change(summary, { target: { value: "人工摘要" } });
    fireEvent.keyDown(summary, { key: "Escape" });

    expect(await screen.findByText("放弃未保存的修改？")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "继续编辑" }));
    expect(screen.getByLabelText<HTMLTextAreaElement>("摘要").value).toBe(
      "人工摘要",
    );

    fireEvent.keyDown(summary, { key: "Escape" });
    fireEvent.click(await screen.findByRole("button", { name: "放弃修改" }));
    await waitFor(() =>
      expect(screen.queryByLabelText("编辑节点信息")).toBeNull(),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Node trigger" }),
    );
  });

  it("does not treat Escape as dismissal while an input method is composing", () => {
    render(<EditorHarness />);
    const summary = screen.getByLabelText("Summary");
    fireEvent.compositionStart(summary);
    fireEvent.keyDown(summary, { key: "Escape", isComposing: true });
    expect(screen.getByLabelText("Summary")).toBeDefined();
  });

  it("keeps the desktop editor above the canvas and moves it from the title bar", async () => {
    render(<EditorHarness />);
    const editor = screen.getByRole("dialog", { name: "Edit node details" });
    const handle = screen.getByRole("toolbar", { name: "Move node editor" });
    await waitFor(() => expect(editor.style.visibility).toBe("visible"));
    const initialLeft = Number.parseFloat(editor.style.left);
    const initialTop = Number.parseFloat(editor.style.top);

    Object.defineProperties(handle, {
      hasPointerCapture: { configurable: true, value: () => true },
      releasePointerCapture: { configurable: true, value: vi.fn() },
      setPointerCapture: { configurable: true, value: vi.fn() },
    });
    fireEvent.pointerDown(handle, {
      button: 0,
      clientX: initialLeft + 20,
      clientY: initialTop + 20,
      pointerId: 7,
    });
    fireEvent.pointerMove(handle, {
      clientX: initialLeft + 70,
      clientY: initialTop + 60,
      pointerId: 7,
    });
    fireEvent.pointerUp(handle, { pointerId: 7 });

    expect(Number.parseFloat(editor.style.left)).toBe(initialLeft + 50);
    expect(Number.parseFloat(editor.style.top)).toBe(initialTop + 40);
    expect(editor.style.zIndex).toBe("150");
    expect(editor.getAttribute("data-bb-portaled-overlay")).toBe("");

    handle.focus();
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    expect(Number.parseFloat(editor.style.left)).toBe(initialLeft + 60);
    expect(document.activeElement).toBe(handle);
  });

  it("uses the mounted editor height when choosing its initial viewport position", async () => {
    const originalHeight = window.innerHeight;
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this.textContent === "Node trigger") {
          return DOMRect.fromRect({ x: 900, y: 880, width: 80, height: 33 });
        }
        return DOMRect.fromRect();
      });
    const heightSpy = vi
      .spyOn(HTMLElement.prototype, "offsetHeight", "get")
      .mockImplementation(function (this: HTMLElement) {
        return this.hasAttribute("data-tree-node-editor") ? 613 : 0;
      });
    const widthSpy = vi
      .spyOn(HTMLElement.prototype, "offsetWidth", "get")
      .mockImplementation(function (this: HTMLElement) {
        return this.hasAttribute("data-tree-node-editor") ? 390 : 0;
      });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: 945,
    });

    render(<EditorHarness />);
    const editor = screen.getByRole("dialog", { name: "Edit node details" });

    await waitFor(() => expect(editor.style.visibility).toBe("visible"));
    expect(Number.parseFloat(editor.style.top)).toBe(316);

    rectSpy.mockRestore();
    heightSpy.mockRestore();
    widthSpy.mockRestore();
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: originalHeight,
    });
  });

  it("keeps the desktop editor visible after the window becomes smaller", async () => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    render(<EditorHarness />);
    const editor = screen.getByRole("dialog", { name: "Edit node details" });
    await waitFor(() => expect(editor.style.visibility).toBe("visible"));

    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 420,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: 480,
    });
    fireEvent(window, new Event("resize"));

    await waitFor(() => {
      expect(Number.parseFloat(editor.style.left)).toBe(16);
      expect(Number.parseFloat(editor.style.top)).toBe(58);
    });
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: originalWidth,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: originalHeight,
    });
  });

  it("uses the existing drawer instead of a draggable window on a compact viewport", async () => {
    render(<EditorHarness compact />);

    const editor = await waitFor(() => {
      const node = document.querySelector<HTMLElement>(
        "[data-tree-node-editor]",
      );
      expect(node).not.toBeNull();
      return node!;
    });
    expect(
      screen.queryByRole("toolbar", { name: "Move node editor" }),
    ).toBeNull();
    expect(editor.closest("[data-persistent-drawer-content]")).not.toBeNull();
  });
});
