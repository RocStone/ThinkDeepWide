// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspaceFilePreviewTabContent } from "./ThreadSecondaryPanelTabContent";

const mocks = vi.hoisted(() => ({
  locale: "en" as "en" | "zh-Hans",
  hostStatus: "connected" as "connected" | "disconnected",
}));

vi.mock("@/lib/app-locale", () => ({
  useAppLocale: () => mocks.locale,
}));

vi.mock("@/hooks/queries/environment-queries", () => ({
  useEnvironment: () => ({ data: { hostId: "host_devbox" } }),
  useEnvironmentFilePreview: () => ({
    data: undefined,
    error: null,
    isFetching: false,
    isLoading: true,
    refetch: vi.fn(),
  }),
}));

vi.mock("@/hooks/queries/host-queries", () => ({
  useHosts: () => ({
    data: [
      {
        id: "host_devbox",
        name: "dev-box",
        status: mocks.hostStatus,
      },
    ],
  }),
}));

vi.mock("./ThreadStorageFilePreview", () => ({
  SecondaryPanelFilePreview: () => <div>Preview content</div>,
  ThreadStorageFilePreview: () => <div>Storage preview</div>,
}));

afterEach(() => {
  cleanup();
  mocks.locale = "en";
  mocks.hostStatus = "connected";
});

function renderWorkspacePreview() {
  render(
    <WorkspaceFilePreviewTabContent
      activePath="README.md"
      environmentId="env_uts"
      isPanelOpen
      lineRange={null}
      source={{ kind: "working-tree" }}
      statusLabel={null}
    />,
  );
}

describe("WorkspaceFilePreviewTabContent", () => {
  it("marks retained preview content stale when its Host disconnects", () => {
    mocks.hostStatus = "disconnected";

    renderWorkspacePreview();

    expect(screen.getByRole("status").textContent).toContain(
      "Host disconnected. Preview content may be stale.",
    );
    expect(screen.getByText("Preview content")).not.toBeNull();
  });

  it("uses the product Simplified Chinese locale for the stale notice", () => {
    mocks.hostStatus = "disconnected";
    mocks.locale = "zh-Hans";

    renderWorkspacePreview();

    expect(screen.getByRole("status").textContent).toContain(
      "主机已断开连接，预览内容可能已过期。",
    );
  });

  it("does not call current Preview content stale while its Host is connected", () => {
    renderWorkspacePreview();

    expect(screen.queryByRole("status")).toBeNull();
  });
});
