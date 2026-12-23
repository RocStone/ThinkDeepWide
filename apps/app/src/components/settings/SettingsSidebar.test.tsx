// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { SidebarProvider } from "@/components/ui/sidebar";
import { SETTINGS_NAV_SECTIONS } from "./settings-sections";
import { SettingsSidebarContent } from "./SettingsSidebar";
import { settingsSearchQueryAtom } from "./settings-search-catalog";
import { AppLocaleOverrideProvider } from "@/lib/app-locale";
import type { SettingsSurface } from "./settings-surface";

const productPlugin = {
  icon: null,
  id: "chat-tree",
  label: "chat-tree",
};

const unsupportedPlugin = {
  icon: null,
  id: "linear",
  label: "Linear",
};

function RouteState() {
  return (
    <div data-testid="returned-state">
      {JSON.stringify(useLocation().state)}
    </div>
  );
}

function renderSidebar(args?: {
  activePluginId?: string | null;
  settingsSurface?: SettingsSurface;
  appRouteState?: unknown;
}) {
  const activePluginId = args?.activePluginId ?? null;
  return render(
    <MemoryRouter>
      <RouteState />
      <SidebarProvider>
        <SettingsSidebarContent
          appRoutePath="/"
          appRouteState={args?.appRouteState}
          isResizing={false}
          mobileHosted
          navigation={{
            activePluginId,
            activeSection: activePluginId === null ? "general" : null,
            pluginEntries: [productPlugin, unsupportedPlugin],
            sections: SETTINGS_NAV_SECTIONS,
            settingsSurface: args?.settingsSurface ?? "product",
          }}
          onResizeMouseDown={() => {}}
          showTopReserve={false}
        />
      </SidebarProvider>
    </MemoryRouter>,
  );
}

afterEach(() => {
  getDefaultStore().set(settingsSearchQueryAtom, "");
  cleanup();
});

describe("SettingsSidebarContent plugin navigation", () => {
  it("returns the saved node state through Back to app", () => {
    const state = {
      pluginThreadConversationSelection: { selectedNodeId: "node-b" },
    };
    renderSidebar({ appRouteState: state });
    fireEvent.click(screen.getByRole("link", { name: /Back to app|返回应用/ }));
    expect(
      JSON.parse(screen.getByTestId("returned-state").textContent!),
    ).toEqual(state);
  });

  it("shows the product tree and hides unsupported bb items until expanded", () => {
    renderSidebar();

    expect(screen.getByRole("link", { name: "Keyboard" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Machines" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Updates" })).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "MCP servers" }).getAttribute("href"),
    ).toBe("/settings/mcp");
    expect(screen.getByRole("link", { name: "chat-tree" })).toBeTruthy();
    expect(
      screen.queryByRole("link", { name: "Plugin marketplaces" }),
    ).toBeNull();
    expect(screen.queryByRole("link", { name: "Linear" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Unsupported bb features" }),
    ).toBeTruthy();
  });

  it("expands the unsupported bb tree with the same section structure", () => {
    renderSidebar();
    fireEvent.click(
      screen.getByRole("button", { name: "Unsupported bb features" }),
    );

    expect(
      screen
        .getByRole("link", { name: "Plugin marketplaces" })
        .getAttribute("href"),
    ).toBe("/settings/marketplaces?bb=1");
    expect(screen.getByRole("link", { name: "Experiments" })).toBeTruthy();
    expect(
      screen.getAllByRole("link", { name: "Updates" })[1]?.getAttribute("href"),
    ).toBe("/settings/updates?bb=1");
    expect(
      screen
        .getAllByRole("link", { name: "Providers" })[1]
        ?.getAttribute("href"),
    ).toBe("/settings/providers?bb=1");
    expect(
      screen
        .getAllByRole("link", { name: "Usage limits" })[1]
        ?.getAttribute("href"),
    ).toBe("/settings/usage?bb=1");
    expect(
      screen.getByRole("link", { name: "Linear" }).getAttribute("href"),
    ).toBe("/settings/plugins/linear?bb=1");
    const generalLinks = screen.getAllByRole("link", { name: "General" });
    expect(generalLinks).toHaveLength(2);
    expect(generalLinks[1]?.getAttribute("href")).toBe("/settings?bb=1");
  });

  it("offers installed management on the product tree", () => {
    renderSidebar();
    expect(
      screen
        .getByRole("link", { name: "Installed plugins" })
        .getAttribute("href"),
    ).toBe("/settings/plugins");
  });

  it("marks the active unsupported plugin after the second tree opens", () => {
    renderSidebar({
      activePluginId: "linear",
      settingsSurface: "unsupported-bb",
    });
    expect(
      screen.getByRole("link", { name: "Linear" }).getAttribute("aria-current"),
    ).toBe("page");
  });

  it("translates settings navigation into Simplified Chinese", () => {
    render(
      <AppLocaleOverrideProvider locale="zh-Hans">
        <MemoryRouter>
          <SidebarProvider>
            <SettingsSidebarContent
              appRoutePath="/"
              isResizing={false}
              mobileHosted
              navigation={{
                activePluginId: null,
                activeSection: "general",
                pluginEntries: [],
                sections: [
                  { icon: "Settings", id: "general", label: "General" },
                  { icon: "Laptop", id: "machines", label: "Machines" },
                ],
                settingsSurface: "product",
              }}
              onResizeMouseDown={() => {}}
              showTopReserve={false}
            />
          </SidebarProvider>
        </MemoryRouter>
      </AppLocaleOverrideProvider>,
    );

    expect(screen.getByText("设置")).toBeTruthy();
    expect(screen.getByRole("link", { name: "通用" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "机器" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "返回应用" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "目前尚未支持的bb功能" }),
    ).toBeTruthy();
  });
});

describe("SettingsSidebarContent search", () => {
  it("replaces the nav with persistent results and jumps to a setting", () => {
    renderSidebar();
    const search = screen.getByLabelText("Search settings");
    fireEvent.change(search, { target: { value: "font" } });

    expect(screen.queryByRole("link", { name: "Keyboard" })).toBeNull();
    const fontLink = screen.getByRole("link", { name: /Interface font/ });
    expect(fontLink.getAttribute("href")).toBe(
      "/settings/appearance#appearance.ui-font",
    );

    fireEvent.change(search, { target: { value: "PingFang" } });
    expect(search).toHaveProperty("value", "PingFang");
    expect(
      screen
        .getByRole("link", { name: /Chinese fallback/ })
        .getAttribute("href"),
    ).toBe("/settings/appearance#appearance.cjk-fallback");
  });

  it("keeps the query after remount until it is cleared", () => {
    const { unmount } = renderSidebar();
    fireEvent.change(screen.getByLabelText("Search settings"), {
      target: { value: "字体" },
    });
    unmount();
    renderSidebar();

    const search = screen.getByLabelText("Search settings");
    expect(search).toHaveProperty("value", "字体");
    expect(screen.getByRole("link", { name: /Interface font/ })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(search).toHaveProperty("value", "");
    expect(screen.getByRole("link", { name: "Keyboard" })).toBeTruthy();
  });

  it("clears search with Escape and marks unsupported results", () => {
    renderSidebar();
    const search = screen.getByLabelText("Search settings");
    fireEvent.change(search, { target: { value: "Linear" } });
    expect(
      screen.getByRole("link", { name: /Linear/ }).getAttribute("href"),
    ).toBe("/settings/plugins/linear?bb=1");
    expect(screen.getByText(/Unsupported bb features/)).toBeTruthy();

    fireEvent.keyDown(search, { key: "Escape" });
    expect(search).toHaveProperty("value", "");
    expect(screen.getByRole("link", { name: "Keyboard" })).toBeTruthy();
  });
});
