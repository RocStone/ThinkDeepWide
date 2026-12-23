// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { SidebarProvider } from "@/components/ui/sidebar";
import { AppLocaleOverrideProvider } from "@/lib/app-locale";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@bb/shared-ui/tooltip";
import type { Host } from "@bb/domain";
import { makeHost } from "@bb/test-helpers/domain-fixtures";
import type { ProviderCliKey } from "@bb/host-daemon-contract";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProviderCliIssue } from "@/components/provider-cli/provider-cli-install";
import type {
  UpdateInventory,
  UpdateInventoryMachine,
} from "@/hooks/useUpdateInventory";
import { createQueryClientTestHarness } from "@/test/queryClientTestHarness";
import { SidebarUpdatesBadge } from "./SidebarUpdatesBadge";

const useUpdateInventoryMock = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/useUpdateInventory", () => ({
  useUpdateInventory: useUpdateInventoryMock,
}));

vi.mock("@/lib/sdk", async () => {
  const { makeProviderInfo: provider } =
    await import("@bb/test-helpers/domain-fixtures");
  return {
    sdk: {
      providers: {
        list: vi.fn(async () => [
          provider({ id: "claude-code", displayName: "Claude Code" }),
          provider({ id: "codex", displayName: "Codex" }),
        ]),
      },
    },
  };
});

vi.mock("@/lib/ws", () => ({
  wsManager: { subscribe: vi.fn(), unsubscribe: vi.fn() },
}));

afterEach(() => {
  cleanup();
  useUpdateInventoryMock.mockReset();
});

function providerIssue(
  provider: ProviderCliKey,
  displayName: string,
): ProviderCliIssue {
  return {
    provider,
    status: {
      displayName,
      executableName: provider,
      executablePath: `/usr/local/bin/${provider}`,
      installed: true,
      installSource: "npmGlobal",
      currentVersion: "1.0.0",
      latestVersion: "1.1.0",
      minimumSupportedVersion: "1.0.0",
      npmPackageName: `@example/${provider}`,
      npmGlobalPackageVersion: "1.0.0",
      installAction: null,
      needsUpdate: true,
      versionUnsupported: false,
    },
    action: null,
    title: `${displayName} update available`,
    description: "1.0.0 -> 1.1.0",
    fingerprint: `${provider}:outdated`,
  };
}

function missingInstallIssue(
  provider: ProviderCliKey,
  displayName: string,
): ProviderCliIssue {
  return {
    provider,
    status: {
      displayName,
      executableName: provider,
      executablePath: null,
      installed: false,
      installSource: "notInstalled",
      currentVersion: null,
      latestVersion: "1.1.0",
      minimumSupportedVersion: null,
      npmPackageName: `@example/${provider}`,
      npmGlobalPackageVersion: null,
      installAction: null,
      needsUpdate: false,
      versionUnsupported: false,
    },
    action: null,
    title: `${displayName} CLI not installed`,
    description: `Install ${displayName} so bb can start ${displayName} sessions.`,
    fingerprint: `${provider}:missing:1.1.0`,
  };
}

function host(id: string): Host {
  return makeHost({
    id,
    name: id,
  });
}

function machine(
  overrides: Partial<UpdateInventoryMachine>,
): UpdateInventoryMachine {
  return {
    host: host("host-1"),
    isPrimary: true,
    providerStatus: null,
    statusPending: false,
    statusFetching: false,
    statusError: false,
    issues: [],
    canRetryDaemonUpdate: false,
    ...overrides,
  };
}

function renderBadge(inventory: Partial<UpdateInventory>) {
  useUpdateInventoryMock.mockReturnValue({
    isLoading: false,
    systemVersion: undefined,
    desktopInfo: null,
    appUpdateAvailable: false,
    desktopUpdateReady: false,
    machines: [],
    actionableCount: 0,
    hasAttention: false,
    ...inventory,
  });
  const { wrapper } = createQueryClientTestHarness();
  return render(<BadgeHarness />, { wrapper });
}

function BadgeHarness() {
  return (
    <MemoryRouter>
      <TooltipProvider>
        <SidebarProvider>
          <SidebarUpdatesBadge />
        </SidebarProvider>
      </TooltipProvider>
    </MemoryRouter>
  );
}

describe("SidebarUpdatesBadge", () => {
  it("shows a ready icon only after the native download has completed", () => {
    renderBadge({ desktopUpdateReady: true });
    expect(
      screen
        .getByRole("link", { name: "Update ready. Restart to install." })
        .getAttribute("href"),
    ).toContain("updates");
    cleanup();
    renderBadge({ desktopUpdateReady: false });
    expect(screen.queryByTestId("sidebar-updates-badge-bb")).toBeNull();
  });
  it("provides the ready explanation in Chinese", () => {
    useUpdateInventoryMock.mockReturnValue({ desktopUpdateReady: true });
    render(
      <AppLocaleOverrideProvider locale="zh-Hans">
        <BadgeHarness />
      </AppLocaleOverrideProvider>,
    );
    expect(
      screen.getByRole("link", { name: "更新已就绪，重启即可安装。" }),
    ).toBeTruthy();
  });
  it("renders nothing when no update needs attention", () => {
    renderBadge({});
    expect(screen.queryByTestId("sidebar-updates-badge-bb")).toBeNull();
  });

  it("shows only the bb chip for a bb-only update", () => {
    renderBadge({ appUpdateAvailable: true });

    expect(screen.getByTestId("sidebar-updates-badge-bb")).toBeTruthy();
    expect(screen.queryByTestId("sidebar-updates-badge-providers")).toBeNull();
  });

  it("does not treat a stuck daemon or provider CLI as a product update chip", () => {
    renderBadge({
      machines: [
        machine({
          canRetryDaemonUpdate: true,
          issues: [providerIssue("claude-code", "Claude Code")],
        }),
      ],
    });

    expect(screen.queryByTestId("sidebar-updates-badge-bb")).toBeNull();
    expect(screen.queryByTestId("sidebar-updates-badge-providers")).toBeNull();
  });

  it("hides provider CLI chips even when a CLI update is available", () => {
    renderBadge({
      machines: [
        machine({ issues: [providerIssue("claude-code", "Claude Code")] }),
      ],
    });

    expect(screen.queryByTestId("sidebar-updates-badge-bb")).toBeNull();
    expect(screen.queryByTestId("sidebar-updates-badge-providers")).toBeNull();
  });

  it("still shows the product chip when a CLI is missing", () => {
    renderBadge({
      appUpdateAvailable: true,
      machines: [
        machine({
          issues: [missingInstallIssue("codex", "Codex")],
        }),
      ],
    });

    expect(screen.getByTestId("sidebar-updates-badge-bb")).toBeTruthy();
    expect(screen.queryByTestId("sidebar-updates-badge-providers")).toBeNull();
  });
});
