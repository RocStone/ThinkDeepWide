// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  makeHost,
  makeProviderInfo,
  makeThreadListEntry,
} from "@bb/test-helpers/domain-fixtures";
import type {
  ProviderMcpListResult,
  ProviderMcpLoginResult,
  ProviderMcpOperation,
  ProviderMcpOperationResult,
  ProviderMcpReloadResult,
  ProviderMcpServer,
} from "@bb/server-contract";
import { AppLocaleOverrideProvider } from "@/lib/app-locale";
import { createQueryClientTestHarness } from "@/test/queryClientTestHarness";
import { McpSettingsSection } from "./McpSettingsSection";

const mocks = vi.hoisted(() => ({
  cancel: vi.fn(),
  list: vi.fn(),
  login: vi.fn(),
  reload: vi.fn(),
  openExternal: vi.fn(),
}));

const hosts = [
  makeHost({ id: "host-a", name: "MacBook", status: "connected" }),
  makeHost({ id: "host-b", name: "Build host", status: "connected" }),
];
let providers = [makeProviderInfo({ id: "codex", displayName: "Codex" })];
const threadA = makeThreadListEntry({
  id: "thread-a",
  title: "Current task",
  providerId: "codex",
  environmentHostId: "host-a",
  updatedAt: 10,
});

const navigation = {
  data: {
    projects: [
      {
        id: "project-a",
        kind: "standard" as const,
        name: "Project",
        gitRemoteUrl: null,
        sources: [],
        threads: [threadA],
        defaultExecutionOptions: null,
        createdAt: 0,
        updatedAt: 0,
      },
    ],
    personalProject: {
      id: "proj_personal",
      kind: "personal" as const,
      name: "Personal",
      gitRemoteUrl: null,
      sources: [],
      threads: [],
      defaultExecutionOptions: null,
      createdAt: 0,
      updatedAt: 0,
    },
    sections: [],
  },
  isLoading: false,
};

let listResponse: ProviderMcpListResult;

vi.mock("@/lib/sdk", () => ({
  sdk: {
    mcp: {
      cancel: mocks.cancel,
      list: mocks.list,
      login: mocks.login,
      reload: mocks.reload,
    },
  },
}));

vi.mock("@/lib/url-open-routing", () => ({
  openUrlInExternalBrowser: mocks.openExternal,
}));

vi.mock("@/hooks/queries/host-queries", () => ({
  selectPrimaryHost: (items: typeof hosts) => items[0] ?? null,
  useHosts: () => ({ data: hosts, isLoading: false }),
}));

vi.mock("@/hooks/queries/system-queries", () => ({
  useSystemConfig: () => ({
    data: {
      primaryHostId: "host-a",
      generalSettings: { defaultProviderId: "codex" },
    },
  }),
  useSystemProviders: () => ({ data: providers, isLoading: false }),
}));

vi.mock("@/hooks/queries/sidebar-navigation-query", () => ({
  useSidebarNavigation: () => navigation,
}));

function renderSection() {
  const { wrapper } = createQueryClientTestHarness();
  return render(<McpSettingsSection />, { wrapper });
}

function server(overrides: Partial<ProviderMcpServer> = {}): ProviderMcpServer {
  return {
    name: "github",
    pluginId: "github-plugin",
    runtimeStatus: null,
    authStatus: "notLoggedIn" as const,
    toolNames: ["search"],
    resourceCount: 1,
    resourceTemplateCount: 0,
    ...overrides,
  };
}

function operation(
  overrides: Partial<ProviderMcpOperation> = {},
): ProviderMcpOperation {
  return {
    id: "operation-1",
    serverName: "github",
    threadId: null,
    state: "pending" as const,
    error: null,
    startedAt: 1,
    completedAt: null,
    ...overrides,
  };
}

beforeEach(() => {
  providers = [makeProviderInfo({ id: "codex", displayName: "Codex" })];
  listResponse = {
    supported: true,
    servers: [server()],
    operations: [],
    nextCursor: null,
  };
  mocks.list.mockImplementation(async (args: { cursor?: string }) => {
    if (args.cursor === "next") {
      return {
        supported: true,
        servers: [server({ name: "linear", pluginId: null })],
        operations: [],
        nextCursor: null,
      } satisfies ProviderMcpListResult;
    }
    return listResponse;
  });
  mocks.login.mockReset();
  mocks.cancel.mockReset();
  mocks.reload.mockReset();
  mocks.openExternal.mockReset();
});

afterEach(cleanup);

describe("McpSettingsSection", () => {
  it("uses the provider roster for the MCP scope", async () => {
    providers = [
      makeProviderInfo({ id: "custom-agent", displayName: "Custom Agent" }),
    ];
    renderSection();

    expect(await screen.findByText("github")).toBeTruthy();
    expect(
      (
        screen.getByRole("combobox", {
          name: "Select a provider",
        }) as HTMLSelectElement
      ).value,
    ).toBe("custom-agent");
    expect(mocks.list).toHaveBeenCalledWith(
      expect.objectContaining({
        hostId: "host-a",
        providerId: "custom-agent",
      }),
    );
  });

  it("keeps null runtime status as Not observed and shows the thread scope", async () => {
    renderSection();

    expect(await screen.findByText("github")).toBeTruthy();
    expect(screen.getByText(/Not observed/)).toBeTruthy();
    expect(
      screen.getByRole("option", { name: "Host configuration" }),
    ).toBeTruthy();
    expect(screen.getByRole("option", { name: "Current task" })).toBeTruthy();
    expect(mocks.list).toHaveBeenCalledWith(
      expect.objectContaining({
        hostId: "host-a",
        providerId: "codex",
        limit: 50,
      }),
    );
  });

  it("translates MCP controls and feedback into Simplified Chinese", async () => {
    const { wrapper } = createQueryClientTestHarness();
    render(
      <AppLocaleOverrideProvider locale="zh-Hans">
        <McpSettingsSection />
      </AppLocaleOverrideProvider>,
      { wrapper },
    );

    expect(await screen.findByText("MCP 服务")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "选择 Host" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "重新加载 MCP 配置" }),
    ).toBeTruthy();
    expect(await screen.findByText("github")).toBeTruthy();
    expect(document.body.textContent).toContain("身份验证: 未登录");
  });

  it("loads another page without replacing the first server", async () => {
    listResponse = {
      supported: true,
      servers: [server()],
      operations: [],
      nextCursor: "next",
    };
    renderSection();

    expect(await screen.findByText("github")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("linear")).toBeTruthy();
    expect(screen.getByText("github")).toBeTruthy();
    expect(mocks.list).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: "next" }),
    );
  });

  it("keeps the authorization URL in memory, opens it externally, and retries with a new operation", async () => {
    let loginCount = 0;
    mocks.login.mockImplementation(async () => {
      loginCount += 1;
      const nextOperation = operation({ id: `operation-${loginCount}` });
      listResponse = {
        supported: true,
        servers: [server({ authStatus: "notLoggedIn" })],
        operations: [nextOperation],
        nextCursor: null,
      };
      return {
        supported: true,
        authorizationUrl: `https://oauth.example.test/${loginCount}`,
        operation: nextOperation,
      };
    });
    renderSection();

    fireEvent.click(await screen.findByRole("button", { name: "Log in" }));
    const openButtons = await screen.findAllByRole("button", {
      name: "Open authorization page",
    });
    fireEvent.click(openButtons[0]!);
    expect(mocks.openExternal).toHaveBeenCalledWith(
      "https://oauth.example.test/1",
    );

    const cancelButtons = await screen.findAllByRole("button", {
      name: "Cancel login",
    });
    mocks.cancel.mockImplementation(async () => {
      listResponse = {
        supported: true,
        servers: [server({ authStatus: "notLoggedIn" })],
        operations: [
          operation({
            state: "cancelled",
            completedAt: 2,
            error: "OAuth login cancelled",
          }),
        ],
        nextCursor: null,
      };
      return {
        supported: true,
        operation: operation({
          state: "cancelled",
          completedAt: 2,
          error: "OAuth login cancelled",
        }),
      };
    });
    fireEvent.click(cancelButtons[0]!);
    await waitFor(() =>
      expect(mocks.cancel).toHaveBeenCalledWith(
        expect.objectContaining({ operationId: "operation-1" }),
      ),
    );

    const retry = await screen.findByRole("button", { name: "Retry login" });
    expect(
      screen.queryByText("Operation failed: OAuth login cancelled"),
    ).toBeNull();
    fireEvent.click(retry);
    await waitFor(() => expect(loginCount).toBe(2));
    expect(mocks.login).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: "github" }),
    );
  });

  it("shows mutation results before a slow refresh and ignores stale pending data", async () => {
    const initialResult: ProviderMcpListResult = {
      supported: true,
      servers: [server()],
      operations: [],
      nextCursor: null,
    };
    const stalePending = operation();
    let initialServed = false;
    let refreshReleased = false;
    const refreshResolvers: Array<(result: ProviderMcpListResult) => void> = [];
    mocks.list.mockImplementation(async () => {
      if (!initialServed) {
        initialServed = true;
        return initialResult;
      }
      if (refreshReleased) {
        return {
          supported: true,
          servers: [server()],
          operations: [stalePending],
          nextCursor: null,
        } satisfies ProviderMcpListResult;
      }
      return new Promise<ProviderMcpListResult>((resolve) => {
        refreshResolvers.push(resolve);
      });
    });
    mocks.login.mockResolvedValue({
      supported: true,
      authorizationUrl: "https://oauth.example.test/1",
      operation: stalePending,
    });
    const cancelled = operation({
      state: "cancelled",
      completedAt: 2,
      error: "OAuth login cancelled",
    });
    mocks.cancel.mockResolvedValue({
      supported: true,
      operation: cancelled,
    } satisfies ProviderMcpOperationResult);
    renderSection();

    fireEvent.click(await screen.findByRole("button", { name: "Log in" }));
    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: "Open authorization page" }),
      ).not.toHaveLength(0),
    );
    expect(
      screen.getAllByRole("button", { name: "Cancel login" }),
    ).not.toHaveLength(0);

    fireEvent.click(
      screen.getAllByRole("button", { name: "Cancel login" })[0]!,
    );
    await waitFor(() => expect(mocks.cancel).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: "Log in" })).toBeTruthy();
    expect(screen.getByText("Cancelled")).toBeTruthy();

    refreshReleased = true;
    for (const resolveRefresh of refreshResolvers) {
      resolveRefresh({
        supported: true,
        servers: [server()],
        operations: [stalePending],
        nextCursor: null,
      });
    }
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Log in" })).toBeTruthy(),
    );
    expect(screen.queryByRole("button", { name: "Cancel login" })).toBeNull();
  });

  it("marks a newly started operation interrupted when its fresh list has already lost it", async () => {
    mocks.list.mockResolvedValue({
      supported: true,
      servers: [server()],
      operations: [],
      nextCursor: null,
    });
    mocks.login.mockResolvedValue({
      supported: true,
      authorizationUrl: "https://oauth.example.test/restarted",
      operation: operation(),
    });
    renderSection();
    fireEvent.click(await screen.findByRole("button", { name: "Log in" }));
    await waitFor(() =>
      expect(
        screen.getByText("Operation interrupted. Try again."),
      ).toBeTruthy(),
    );
    expect(screen.queryByRole("button", { name: "Cancel login" })).toBeNull();
  });

  it("marks a confirmed pending operation interrupted after it disappears", async () => {
    const pendingOperation = operation();
    const initialResult: ProviderMcpListResult = {
      supported: true,
      servers: [server()],
      operations: [],
      nextCursor: null,
    };
    const pendingResult: ProviderMcpListResult = {
      supported: true,
      servers: [server()],
      operations: [pendingOperation],
      nextCursor: null,
    };
    const emptyResult: ProviderMcpListResult = {
      supported: true,
      servers: [server()],
      operations: [],
      nextCursor: null,
    };
    let listPhase: "initial" | "pending" | "empty" = "initial";
    mocks.list.mockImplementation(async () => {
      if (listPhase === "initial") {
        listPhase = "pending";
        return initialResult;
      }
      return listPhase === "pending" ? pendingResult : emptyResult;
    });
    mocks.login.mockResolvedValue({
      supported: true,
      authorizationUrl: "https://oauth.example.test/confirmed",
      operation: pendingOperation,
    });
    mocks.reload.mockResolvedValue({
      supported: true,
      reloadedThreadCount: 0,
    } satisfies ProviderMcpReloadResult);
    renderSection();

    fireEvent.click(await screen.findByRole("button", { name: "Log in" }));
    await waitFor(() =>
      expect(mocks.list.mock.calls.length).toBeGreaterThan(1),
    );
    listPhase = "empty";
    fireEvent.click(
      screen.getByRole("button", { name: "Reload MCP configuration" }),
    );

    expect(
      await screen.findByText("Operation interrupted. Try again."),
    ).toBeTruthy();
  });

  it("shows interrupted operations from the Engine and keeps other rows visible", async () => {
    listResponse = {
      supported: true,
      servers: [server(), server({ name: "linear", authStatus: "oAuth" })],
      operations: [operation()],
      nextCursor: null,
    };
    renderSection();
    expect((await screen.findAllByText("github")).length).toBeGreaterThan(0);

    listResponse = {
      supported: true,
      servers: [server(), server({ name: "linear", authStatus: "oAuth" })],
      operations: [],
      nextCursor: null,
    };
    fireEvent.click(
      screen.getByRole("button", { name: "Reload MCP configuration" }),
    );
    await waitFor(() =>
      expect(
        screen.getByText("Operation interrupted. Try again."),
      ).toBeTruthy(),
    );
    expect(screen.getByText("linear")).toBeTruthy();
  });

  it("does not reuse host state after switching hosts", async () => {
    renderSection();
    await screen.findByText("github");
    fireEvent.change(screen.getByRole("combobox", { name: "Select a Host" }), {
      target: { value: "host-b" },
    });
    await waitFor(() =>
      expect(mocks.list).toHaveBeenCalledWith(
        expect.objectContaining({ hostId: "host-b" }),
      ),
    );
  });

  it("does not apply a delayed login result to the next Host scope", async () => {
    let resolveLogin!: (result: ProviderMcpLoginResult) => void;
    mocks.login.mockImplementation(
      () =>
        new Promise<ProviderMcpLoginResult>((resolve) => {
          resolveLogin = resolve;
        }),
    );
    renderSection();

    fireEvent.click(await screen.findByRole("button", { name: "Log in" }));
    await waitFor(() => expect(mocks.login).toHaveBeenCalled());
    fireEvent.change(screen.getByRole("combobox", { name: "Select a Host" }), {
      target: { value: "host-b" },
    });
    resolveLogin({
      supported: true,
      authorizationUrl: "https://oauth.example.test/stale",
      operation: operation(),
    });

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Log in" })).toBeTruthy(),
    );
    expect(
      screen.queryByRole("button", { name: "Open authorization page" }),
    ).toBeNull();
  });

  it("does not apply a delayed reload result to the next Host scope", async () => {
    let resolveReload!: (result: ProviderMcpReloadResult) => void;
    mocks.reload.mockImplementation(
      () =>
        new Promise<ProviderMcpReloadResult>((resolve) => {
          resolveReload = resolve;
        }),
    );
    renderSection();

    fireEvent.click(
      await screen.findByRole("button", { name: "Reload MCP configuration" }),
    );
    await waitFor(() => expect(mocks.reload).toHaveBeenCalled());
    fireEvent.change(screen.getByRole("combobox", { name: "Select a Host" }), {
      target: { value: "host-b" },
    });
    resolveReload({ supported: true, reloadedThreadCount: 3 });

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Reload MCP configuration" }),
      ).toBeTruthy(),
    );
    expect(
      screen.queryByText("MCP configuration reloaded for 3 threads."),
    ).toBeNull();
  });

  it("keeps a terminal operation from becoming interrupted when a later list is stale", async () => {
    mocks.reload.mockResolvedValue({
      supported: true,
      reloadedThreadCount: 0,
    } satisfies ProviderMcpReloadResult);
    listResponse = {
      supported: true,
      servers: [server()],
      operations: [operation()],
      nextCursor: null,
    };
    renderSection();
    expect((await screen.findAllByText("github")).length).toBeGreaterThan(0);

    listResponse = {
      supported: true,
      servers: [server({ authStatus: "oAuth" })],
      operations: [operation({ state: "succeeded", completedAt: 2 })],
      nextCursor: null,
    };
    fireEvent.click(
      screen.getByRole("button", { name: "Reload MCP configuration" }),
    );
    await waitFor(() => expect(screen.getByText("Succeeded")).toBeTruthy());

    listResponse = {
      supported: true,
      servers: [server({ authStatus: "oAuth" })],
      operations: [],
      nextCursor: null,
    };
    fireEvent.click(
      screen.getByRole("button", { name: "Reload MCP configuration" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByText("Operation interrupted. Try again."),
      ).toBeNull(),
    );
  });

  it("does not apply a delayed cancel error to the next Host scope", async () => {
    let rejectCancel!: (error: Error) => void;
    mocks.cancel.mockImplementation(
      () =>
        new Promise<ProviderMcpOperationResult>((_resolve, reject) => {
          rejectCancel = reject;
        }),
    );
    const pendingResult: ProviderMcpListResult = {
      supported: true,
      servers: [server()],
      operations: [operation()],
      nextCursor: null,
    };
    const emptyResult: ProviderMcpListResult = {
      supported: true,
      servers: [server()],
      operations: [],
      nextCursor: null,
    };
    mocks.list.mockImplementation(async (args: { hostId: string }) =>
      args.hostId === "host-a" ? pendingResult : emptyResult,
    );
    renderSection();

    const cancelButtons = await screen.findAllByRole("button", {
      name: "Cancel login",
    });
    fireEvent.click(cancelButtons[0]!);
    await waitFor(() => expect(mocks.cancel).toHaveBeenCalled());
    fireEvent.change(screen.getByRole("combobox", { name: "Select a Host" }), {
      target: { value: "host-b" },
    });
    rejectCancel(new Error("stale cancel failure"));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Log in" })).toBeTruthy(),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
