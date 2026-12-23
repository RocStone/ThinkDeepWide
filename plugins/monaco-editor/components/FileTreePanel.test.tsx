// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FileTreePanel } from "./FileTreePanel.js";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

afterEach(() => {
  cleanup();
});

describe("FileTreePanel", () => {
  it("creates a file from the header action", async () => {
    const onCreate = vi.fn().mockResolvedValue(undefined);
    render(
      <FileTreePanel
        activePath="readme.md"
        background={null}
        entries={[
          { path: "readme.md", kind: "file" },
          { path: "src", kind: "directory" },
        ]}
        error={null}
        isLoading={false}
        root="/tmp/project"
        truncated={false}
        onClose={() => {}}
        onCreate={onCreate}
        onOpenFile={() => {}}
        onRefresh={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "New file" }));
    const field = screen.getByLabelText("New file name");
    fireEvent.change(field, { target: { value: "notes.md" } });
    fireEvent.keyDown(field, { key: "Enter" });

    expect(onCreate).toHaveBeenCalledWith("notes.md", "file");
  });
});
