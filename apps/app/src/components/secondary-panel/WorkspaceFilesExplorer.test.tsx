// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppLocaleOverrideProvider } from "@/lib/app-locale";
import { WorkspaceFilesExplorer } from "./WorkspaceFilesExplorer";

const mocks = vi.hoisted(() => ({
  workspaceDirectory: vi.fn(),
}));

vi.mock("@/lib/sdk", () => ({
  sdk: {
    threads: {
      workspaceDirectory: mocks.workspaceDirectory,
    },
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function entries(
  items: readonly { kind: "directory" | "file"; path: string }[],
) {
  return items.map((item) => ({
    ...item,
    name: item.path.split("/").at(-1) ?? item.path,
  }));
}

describe("WorkspaceFilesExplorer", () => {
  it("shows the connected-workspace empty state when the task has no environment", () => {
    render(
      <AppLocaleOverrideProvider locale="zh-Hans">
        <WorkspaceFilesExplorer
          currentThreadId="thr_1"
          environmentId={null}
          onSelect={vi.fn()}
        />
      </AppLocaleOverrideProvider>,
    );

    expect(
      screen.getByText("这个任务没有可浏览的已连接工作区。"),
    ).toBeTruthy();
    expect(mocks.workspaceDirectory).not.toHaveBeenCalled();
  });

  it("opens a workspace file from the explorer tree", async () => {
    mocks.workspaceDirectory.mockResolvedValue({
      directory: "",
      parent: null,
      entries: entries([
        { kind: "directory", path: "src" },
        { kind: "file", path: "README.md" },
      ]),
    });
    const onSelect = vi.fn();

    render(
      <AppLocaleOverrideProvider locale="en">
        <WorkspaceFilesExplorer
          currentThreadId="thr_1"
          environmentId="env_1"
          onSelect={onSelect}
        />
      </AppLocaleOverrideProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "README.md" })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "README.md" }));

    expect(onSelect).toHaveBeenCalledWith({
      source: "workspace",
      path: "README.md",
    });
    expect(screen.getByLabelText("Filter files")).toBeTruthy();
  });
});
