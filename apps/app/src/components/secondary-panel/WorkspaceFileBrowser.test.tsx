// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspaceFileBrowser } from "./WorkspaceFileBrowser";
import { AppLocaleOverrideProvider } from "@/lib/app-locale";

const mocks = vi.hoisted(() => ({
  refetch: vi.fn(),
  useThreadWorkspaceDirectory: vi.fn(),
}));

vi.mock("@/hooks/queries/thread-queries", () => ({
  useThreadWorkspaceDirectory: mocks.useThreadWorkspaceDirectory,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function listing(directory: string, entries: readonly [string, string][]) {
  return {
    data: {
      directory,
      parent: directory.length === 0 ? null : "",
      entries: entries.map(([kind, path]) => ({
        kind: kind as "directory" | "file",
        name: path.split("/").at(-1) ?? path,
        path,
      })),
    },
    error: null,
    isError: false,
    isFetching: false,
    refetch: mocks.refetch,
  };
}

function pending() {
  return {
    data: undefined,
    error: null,
    isError: false,
    isFetching: true,
    refetch: mocks.refetch,
  };
}

function renderBrowser(onSelect = vi.fn(), locale: "en" | "zh-Hans" = "en") {
  return render(
    <AppLocaleOverrideProvider locale={locale}>
      <WorkspaceFileBrowser
        currentThreadId="thr_1"
        environmentId="env_1"
        onBack={() => undefined}
        onSelect={onSelect}
      />
    </AppLocaleOverrideProvider>,
  );
}

describe("WorkspaceFileBrowser", () => {
  it("uses the persisted Simplified Chinese locale for visible and accessible copy", () => {
    mocks.useThreadWorkspaceDirectory.mockReturnValue(listing("", []));
    renderBrowser(vi.fn(), "zh-Hans");

    expect(screen.getByRole("region", { name: "浏览工作区文件" })).toBeTruthy();
    expect(screen.getByText("这个目录为空。")).toBeTruthy();
    expect(screen.getByRole("button", { name: "返回文件搜索" })).toBeTruthy();
  });

  it("requests only the directory the user enters and never lets a slow prior directory replace the current one", () => {
    const responses = new Map<
      string,
      ReturnType<typeof listing> | ReturnType<typeof pending>
    >([
      [
        "",
        listing("", [
          ["directory", "alpha"],
          ["directory", "beta"],
        ]),
      ],
      ["alpha", pending()],
      ["beta", pending()],
    ]);
    mocks.useThreadWorkspaceDirectory.mockImplementation(
      (_threadId: string, _environmentId: string, directory: string) =>
        responses.get(directory) ?? pending(),
    );

    const { rerender } = renderBrowser();

    expect(mocks.useThreadWorkspaceDirectory).toHaveBeenLastCalledWith(
      "thr_1",
      "env_1",
      "",
      { enabled: true },
    );
    fireEvent.click(screen.getByRole("button", { name: "alpha" }));
    expect(screen.getByText("Loading directory…")).toBeTruthy();
    expect(mocks.useThreadWorkspaceDirectory).toHaveBeenLastCalledWith(
      "thr_1",
      "env_1",
      "alpha",
      { enabled: true },
    );

    fireEvent.click(screen.getByRole("button", { name: "Workspace" }));
    fireEvent.click(screen.getByRole("button", { name: "beta" }));
    expect(mocks.useThreadWorkspaceDirectory).toHaveBeenLastCalledWith(
      "thr_1",
      "env_1",
      "beta",
      { enabled: true },
    );

    // A late alpha response is deliberately present in the mocked query cache,
    // but the active beta key continues to own the rendered listing.
    responses.set("alpha", listing("alpha", [["file", "alpha/late.md"]]));
    responses.set("beta", listing("beta", [["file", "beta/current.md"]]));
    rerender(
      <AppLocaleOverrideProvider locale="en">
        <WorkspaceFileBrowser
          currentThreadId="thr_1"
          environmentId="env_1"
          onBack={() => undefined}
          onSelect={() => undefined}
        />
      </AppLocaleOverrideProvider>,
    );

    expect(screen.getByRole("button", { name: "current.md" })).toBeTruthy();
    expect(screen.queryByText("late.md")).toBeNull();
    expect(
      mocks.useThreadWorkspaceDirectory.mock.calls.map((call) => call[2]),
    ).not.toContain("alpha/late.md");
  });

  it("uses native buttons for keyboard directory navigation and file selection", () => {
    const onSelect = vi.fn();
    mocks.useThreadWorkspaceDirectory.mockImplementation(
      (_threadId: string, _environmentId: string, directory: string) =>
        directory.length === 0
          ? listing("", [
              ["directory", "docs"],
              ["file", "README.md"],
            ])
          : listing("docs", [["file", "docs/guide.md"]]),
    );
    renderBrowser(onSelect);

    const docs = screen.getByRole("button", { name: "docs" });
    docs.focus();
    fireEvent.keyDown(docs, { key: "Enter" });
    // A native button carries the standard Enter/Space activation path; click
    // is the browser's resulting activation event in the jsdom environment.
    fireEvent.click(docs);
    expect(screen.getByRole("button", { name: "guide.md" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "guide.md" }));
    expect(onSelect).toHaveBeenCalledWith({
      source: "workspace",
      path: "docs/guide.md",
    });
  });

  it("keeps unavailable, error, retry, and empty directory states distinct", () => {
    mocks.useThreadWorkspaceDirectory.mockReturnValue({
      data: undefined,
      error: new Error("host disconnected"),
      isError: true,
      isFetching: false,
      refetch: mocks.refetch,
    });
    const { rerender } = renderBrowser();

    expect(
      screen.getByText("The workspace host is disconnected."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mocks.refetch).toHaveBeenCalledOnce();

    mocks.useThreadWorkspaceDirectory.mockReturnValue(listing("", []));
    rerender(
      <AppLocaleOverrideProvider locale="en">
        <WorkspaceFileBrowser
          currentThreadId="thr_1"
          environmentId="env_1"
          onBack={() => undefined}
          onSelect={() => undefined}
        />
      </AppLocaleOverrideProvider>,
    );
    expect(screen.getByText("This directory is empty.")).toBeTruthy();

    rerender(
      <AppLocaleOverrideProvider locale="en">
        <WorkspaceFileBrowser
          currentThreadId=""
          environmentId={null}
          onBack={() => undefined}
          onSelect={() => undefined}
        />
      </AppLocaleOverrideProvider>,
    );
    expect(
      screen.getByText(
        "This task does not have a connected workspace to browse.",
      ),
    ).toBeTruthy();
  });
});
