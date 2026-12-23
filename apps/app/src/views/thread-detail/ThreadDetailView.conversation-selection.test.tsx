// @vitest-environment jsdom

import type { ReactNode } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const thread = {
    id: "thread-active",
    projectId: "project-1",
    title: "Active branch",
    visibility: "hidden",
    environmentId: null,
    providerId: "provider-1",
    parentThreadId: null,
    sourceThreadId: null as string | null,
    originKind: null as string | null,
    originPluginId: null as string | null,
    archivedAt: null,
    deletedAt: null,
    activeBackgroundAgentCount: 0,
    queuedMessageCount: 0,
    canSpawnChild: false,
    status: "idle",
    updatedAt: 1,
    runtime: { displayStatus: "idle" },
  };
  const rootSelection = {
    rootThreadId: "thread-root",
    selectedNodeId: "node-historical",
    activeThreadId: "thread-active",
    segments: [{ threadId: "thread-root", throughSequence: 42 }],
    experimental_branchOnSend: {
      pluginId: "chat-tree",
      method: "forkNode",
      parentNodeId: "node-historical",
      sourceSeqEnd: 42,
    },
  };
  return {
    thread,
    rootSelection,
    location: {
      key: "location-1",
      pathname: "/projects/project-1/threads/thread-root",
      state: { pluginThreadConversationSelection: rootSelection },
    },
    navigate: vi.fn(),
    bootstrapIds: [] as string[],
    threadIds: [] as string[],
    historicalArgs: [] as unknown[],
    timelineArgs: [] as unknown[][],
    promptProps: [] as Array<Record<string, unknown>>,
    secondaryProps: [] as Array<Record<string, unknown>>,
  };
});

vi.mock("react-router-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router-dom")>()),
  useLocation: () => mocks.location,
  useNavigate: () => mocks.navigate,
}));

vi.mock("@/lib/app-locale", () => ({ useAppLocale: () => "en" }));
vi.mock("./PaneContext", async () => {
  return {
    DefaultPaneContextProvider: ({ children }: { children: ReactNode }) =>
      children,
    usePaneContext: () => ({
      isBoundedPane: false,
      isFocused: true,
      navigateInPane: vi.fn(),
      onRequestClose: null,
    }),
  };
});
vi.mock("./useHistoricalBranchSend", () => ({
  useHistoricalBranchSend: (...args: unknown[]) => {
    mocks.historicalArgs.push(args);
    return vi.fn();
  },
}));
vi.mock("@/components/plugin/PluginThreadSecondaryPanel", () => ({
  PluginThreadSecondaryPanelContent: () => null,
}));
vi.mock("@/lib/plugin-thread-secondary-panel", () => ({
  pluginThreadSecondaryPanelIsSelected: () => true,
  usePluginThreadSecondaryPanelSelection: () => ({
    activePanel: null,
    close: vi.fn(),
    select: vi.fn(),
  }),
}));
vi.mock("@/components/thread/timeline", () => ({
  isRunningThreadRuntimeDisplayStatus: () => false,
  useThreadTimelineController: (...args: unknown[]) => {
    mocks.timelineArgs.push(args);
    return {
      activePromptMode: null,
      activeThinking: null,
      activeWorkflows: [],
      activeBackgroundCommands: [],
      contextBoundarySeq: null,
      contextWindowUsage: null,
      goal: null,
      hasOlderTimelineRows: false,
      isLoadingOlderTimelineRows: false,
      loadOlderTimelineRows: vi.fn(),
      modelFallback: null,
      pendingTodos: [],
      timelineError: null,
      timelineLoading: false,
      timelineRows: [],
    };
  },
}));
vi.mock("@/components/thread/thread-provider-context", async () => {
  const React = await import("react");
  return { ThreadProviderContext: React.createContext(null) };
});
vi.mock("@/components/ui/app-toast", () => ({
  appToast: {
    error: vi.fn(),
    loading: vi.fn(() => "toast"),
    success: vi.fn(),
    warning: vi.fn(),
  },
}));
vi.mock("@/lib/clipboard", () => ({ copyToClipboardWithToast: vi.fn() }));

vi.mock("@/hooks/queries/system-queries", () => ({
  useSystemConfig: () => ({
    data: {
      generalSettings: {
        language: "system",
        steerActiveThreadOnEnter: true,
      },
      experiments: { editMessages: false },
    },
  }),
  useSystemProviderInfo: () => ({ capabilities: {} }),
}));
vi.mock("@/hooks/queries/thread-queries", () => ({
  didThreadDetailBootstrapRefreshAfterMount: () => false,
  getLatestPendingInteraction: () => null,
  isPendingInteractionStateUnknown: () => false,
  useChildThreads: () => ({ data: [] }),
  useProjectThreadSubset: () => ({
    data: [],
    isLoading: false,
    isError: false,
    retry: vi.fn(),
  }),
  useThread: (threadId: string) => {
    mocks.threadIds.push(threadId);
    return {
      data:
        threadId === "thread-active"
          ? mocks.thread
          : threadId === "thread-root"
            ? { ...mocks.thread, id: "thread-root", title: "Root session" }
            : undefined,
      error: null,
      isFetching: false,
      isLoadingError: false,
    };
  },
  useThreadDetailBootstrap: (threadId: string) => {
    mocks.bootstrapIds.push(threadId);
    return { isError: false, isFetching: false, isSuccess: true };
  },
  useThreadPendingInteractions: () => ({ data: [], isFetching: false }),
  useThreadQueuedMessages: () => ({ data: [] }),
}));
vi.mock("@/hooks/queries/query-helpers", () => ({
  isTransientReadError: () => false,
}));
vi.mock("@/hooks/queries/environment-queries", () => ({
  getEnvironmentPullRequestFromResponse: () => null,
  useEnvironment: () => ({ data: undefined, isError: false, isLoading: false }),
  useEnvironmentPullRequest: () => ({ data: null, isLoading: false }),
  useEnvironmentWorkStatus: () => ({
    data: null,
    isError: false,
    isLoading: false,
  }),
}));
vi.mock("@/hooks/queries/host-queries", () => ({
  useHosts: () => ({ data: [] }),
}));
vi.mock("@/hooks/queries/connection-aware-query-state", () => ({
  useConnectionAwareQueryState: () => ({ status: "ready" }),
}));
vi.mock("@/hooks/queries/thread-terminal-queries", () => ({
  useCloseThreadTerminal: () => ({ mutate: vi.fn() }),
  useCreateThreadTerminal: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useThreadTerminals: () => ({ data: { sessions: [] } }),
}));
vi.mock("@/hooks/useForkThreadFromMessage", () => ({
  useForkThreadFromMessage: () => vi.fn(),
}));
vi.mock("@/hooks/useCreateThreadInWorktree", () => ({
  useCreateThreadInWorktree: () => vi.fn(),
}));
vi.mock("@/hooks/useHostDaemon", () => ({
  useHostDaemon: () => ({ isLocalDaemonHost: () => false }),
}));
vi.mock("@/hooks/useLocalOpenTargets", () => ({
  useLocalOpenTargets: () => ({
    canOpenPreferredDirectoryTarget: false,
    canOpenPreferredFileTarget: false,
    directoryOpenTargets: [],
    fileOpenTargets: [],
    openPathInDirectoryTarget: vi.fn(),
    openPathInFileTarget: vi.fn(),
    openPathInPreferredDirectoryTarget: vi.fn(),
    openPathInPreferredFileTarget: vi.fn(),
    preferredDirectoryTarget: null,
  }),
}));
vi.mock("@/hooks/useThreadReadTracking", () => ({
  useThreadReadTracking: vi.fn(),
}));
vi.mock("@/hooks/mutations/environment-mutations", () => ({
  useRequestEnvironmentAction: () => ({
    isPending: false,
    mutateAsync: vi.fn(),
  }),
  useUpdateEnvironment: () => ({ isPending: false, mutate: vi.fn() }),
}));
vi.mock("@/hooks/mutations/thread-state-mutations", () => ({
  useMarkThreadRead: () => vi.fn(),
  useUpdateThread: () => ({ isPending: false, mutate: vi.fn() }),
}));
vi.mock("@/hooks/mutations/thread-runtime-mutations", () => ({
  useCreateThreadQueuedMessage: () => ({ isPending: false, mutate: vi.fn() }),
  useEditThreadMessage: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useSendThreadMessage: () => ({
    isPending: false,
    mutate: vi.fn(),
    mutateAsync: vi.fn(),
  }),
}));
vi.mock("@/hooks/usePromptDraftStorage", () => ({
  getPromptDraftAccessor: () => ({
    addQuote: vi.fn(),
    getCurrent: vi.fn(),
    setDraft: vi.fn(),
    storageKey: "draft",
    subscribe: vi.fn(() => vi.fn()),
  }),
}));
vi.mock("@/lib/composer-focus-requests", () => ({
  subscribeComposerFocusRequests: () => vi.fn(),
}));

vi.mock("@/components/secondary-panel/useThreadStorageViewer", () => ({
  shouldLoadThreadStorageFileList: () => false,
  useThreadStorageViewer: () => ({
    checkThreadStorageFileExists: vi.fn(),
    isThreadStorageFilesLoading: false,
    refetchThreadStorageFiles: vi.fn(),
    threadStorageFiles: undefined,
    threadStorageFilesError: null,
    threadStorageRootPath: null,
  }),
}));
vi.mock("@/components/secondary-panel/useThreadStorageBrowser", () => ({
  useThreadStorageBrowser: () => ({ selectedPath: null }),
}));
vi.mock("@/components/secondary-panel/useThreadFileTabs", () => ({
  useThreadFileTabs: () => ({
    activeBrowserTab: null,
    activeHostFileLineRange: null,
    activeHostFilePath: null,
    activeStorageFilePath: null,
    activeWorkspaceFilePath: null,
    browserTabs: [],
    clearActiveFileTabs: vi.fn(),
    activateTab: vi.fn(),
    closeTab: vi.fn(),
    openTab: vi.fn(() => null),
    openPluginPanel: vi.fn(),
    orderedSecondaryFileTabs: [],
    reopenClosedTab: vi.fn(() => false),
    reorderTab: vi.fn(),
    selectFileSearchResult: vi.fn(),
    updateBrowserTab: vi.fn(),
  }),
}));
vi.mock("@/components/secondary-panel/useThreadOpenFileSignal", () => ({
  useThreadOpenFileSignal: vi.fn(),
}));
vi.mock("@/components/secondary-panel/threadSecondaryPanelAtoms", async () => {
  const { atom } = await import("jotai");
  const conversationCollapsedAtom = atom(false);
  return {
    getThreadConversationCollapsedAtom: () => conversationCollapsedAtom,
  };
});
vi.mock("@/components/secondary-panel/git-diff/useGitDiffPanel", () => ({
  useGitDiffPanel: () => ({
    clearPendingGitDiffIntent: vi.fn(),
    closeThreadSecondaryPanel: vi.fn(),
    isLoadingMergeBaseBranchOptions: false,
    mergeBaseBranchOptions: [],
    mergeBaseRemoteBranchOptions: [],
    openCommitDiff: vi.fn(),
    openDiffFile: vi.fn(),
    openThreadDiffPanel: vi.fn(),
    pendingGitDiffCommitSha: null,
    pendingGitDiffScrollPath: null,
    requestedMergeBaseBranch: null,
    selectedMergeBaseBranch: null,
    selectedMergeBaseBranchRef: null,
    setMergeBaseBranchSearchQuery: vi.fn(),
    setSelectedMergeBaseBranch: vi.fn(),
  }),
}));
vi.mock(
  "@/components/secondary-panel/git-diff/git-diff-fixed-tab-navigation",
  () => ({
    createGitDiffFixedTabDestination: () => ({}),
    GIT_DIFF_FIXED_TAB_REFERENCE: "git-diff",
  }),
);
vi.mock(
  "@/components/secondary-panel/thread-info-fixed-tab-navigation",
  () => ({
    createThreadInfoFixedTabDestination: () => ({}),
    THREAD_INFO_FIXED_TAB_REFERENCE: "thread-info",
  }),
);
vi.mock(
  "@/components/secondary-panel/workspace-files-fixed-tab-navigation",
  () => ({
    createWorkspaceFilesFixedTabDestination: () => ({}),
    WORKSPACE_FILES_FIXED_TAB_REFERENCE: "workspace-files",
  }),
);
vi.mock("@/lib/fixed-panel-tabs", () => ({
  useFixedPanelTabsStorageMaintenance: vi.fn(),
  useReconciledFixedPanelTabsState: () => ({
    secondary: { isOpen: false, tabs: [] },
  }),
  useRemoveFixedRightTerminalTab: () => vi.fn(),
  useSetFixedRightTerminalActiveTerminal: () => vi.fn(),
  useTouchFixedPanelTabsState: () => vi.fn(),
  useUpdateFixedPanelTabsState: () => vi.fn(),
}));
vi.mock("@/lib/fixed-panel-tabs-state", () => ({
  createGitDiffFixedPanelTab: () => ({ kind: "git-diff", id: "git-diff" }),
  createNewTabFixedPanelTab: () => ({ kind: "new-tab", id: "new-tab" }),
  createThreadInfoFixedPanelTab: () => ({
    kind: "thread-info",
    id: "thread-info",
  }),
  createWorkspaceFilesFixedPanelTab: () => ({
    kind: "workspace-files",
    id: "workspace-files",
  }),
}));
vi.mock("./threadSecondaryPanelSelection", () => ({
  getActiveFixedSecondaryTab: () => null,
  useSetThreadSecondaryPanelSelection: () => vi.fn(),
  useToggleThreadSecondaryPanelSelection: () => vi.fn(),
}));
vi.mock("./useThreadSecondaryPanelVisibility", () => ({
  useThreadSecondaryPanelDrawerVisibility: () => ({
    closeDrawer: vi.fn(),
    isDrawerVisible: false,
  }),
  useThreadSecondaryPanelVisibility: () => ({
    closePanel: vi.fn(),
    openCommitDiff: vi.fn(),
    openCompactDrawer: vi.fn(),
    openDiffFile: vi.fn(),
    openDiffPanel: vi.fn(),
    openHostFile: vi.fn(),
    openPanel: vi.fn(),
    openStorageFile: vi.fn(),
    openWorkspaceFile: vi.fn(),
    togglePanel: vi.fn(),
  }),
}));
vi.mock(
  "@/components/secondary-panel/git-diff/useEnvironmentMergeBase",
  () => ({
    useEnvironmentMergeBase: () => ({
      effectiveMergeBaseBranch: null,
      handleMergeBaseBranchChange: vi.fn(),
      showBranchComparisonUi: false,
      showMergeBase: false,
    }),
  }),
);
vi.mock("./useThreadGitActions", () => ({
  useThreadGitActions: () => ({
    gitStatusDisplay: null,
    handleCommitThread: vi.fn(),
    threadGitActionDialog: { onClose: vi.fn(), onOpen: vi.fn(), target: null },
    threadHeaderGitActions: [],
  }),
}));
vi.mock("./useThreadUnreadDividerState", () => ({
  useThreadUnreadDividerState: () => ({ autoScroll: false, placement: null }),
}));
vi.mock("@/hooks/useThreadUnreadDividerState", () => ({
  useThreadUnreadDividerState: () => ({ autoScroll: false, placement: null }),
}));

vi.mock("@/components/commands/AppCommandProvider", () => ({
  useAppCommandHandler: vi.fn(),
}));
vi.mock("@/components/secondary-panel/BrowserTabDeck", () => ({
  BrowserTabLifecycleObserver: () => null,
}));
vi.mock("@/components/secondary-panel/lazySecondaryPanelComponents", () => ({
  LazyBrowserTabDeck: () => null,
  LazyHostFilePreviewTabContent: () => null,
  LazyNewTabPage: () => null,
  LazyThreadStorageFilePreviewTabContent: () => null,
  LazyThreadTerminalPanel: () => null,
  LazyWorkspaceFilePreviewTabContent: () => null,
}));
vi.mock("@/components/secondary-panel/WorkspaceFilesExplorer", () => ({
  WorkspaceFilesExplorer: () => null,
}));
vi.mock("@/components/plugin/PluginPanelActions", () => ({
  PluginPanelTabContent: () => null,
  usePluginPanelActions: () => ({
    fileOpeners: [],
    threadPanelActions: [],
    threadSecondaryPanels: [],
  }),
}));
vi.mock("@/components/plugin/file-opener-tabs", () => ({
  createFileOpenerOriginalTab: () => null,
}));
vi.mock("@/components/plugin/plugin-thread-panel-navigation", async () => {
  return {
    PluginThreadPanelNavigationProvider: ({
      children,
    }: {
      children: ReactNode;
    }) => children,
    usePublishThreadPanelOpener: vi.fn(),
  };
});
vi.mock(
  "@/components/thread/timeline/ThreadTimelineNavigationContext",
  async () => {
    return {
      ThreadTimelineNavigationProvider: ({
        children,
      }: {
        children: ReactNode;
      }) => children,
    };
  },
);
vi.mock("@/lib/plugin-slots", () => ({
  usePluginSlots: () => ({
    fileOpeners: [],
    threadPanelActions: [],
    threadSecondaryPanels: [],
  }),
}));
vi.mock("@/lib/plugin-slot-resolvers", () => ({
  getFileExtension: () => null,
}));
vi.mock("@/lib/bb-desktop", () => ({
  getBbDesktopInfo: () => null,
  getDesktopBrowserApi: () => null,
  isDesktopBrowserAvailable: () => false,
}));
vi.mock("@/lib/in-app-browser-link-preference", () => ({
  openUrlByPreference: vi.fn(),
  useOpenLinksInAppBrowserPreference: () => [false],
}));
vi.mock("@/lib/url-open-routing", async () => {
  return {
    openUrlInExternalBrowser: vi.fn(),
    UrlOpenRoutingProvider: ({ children }: { children: ReactNode }) => children,
  };
});
vi.mock("@/lib/app-navigation-host", async () => {
  return {
    AppNavigationHostProvider: ({ children }: { children: ReactNode }) =>
      children,
  };
});
vi.mock("@/lib/app-fixed-tab-navigation", () => ({
  openAppFixedTabFromDestinations: () => true,
}));
vi.mock("@/lib/live-file-navigation", () => ({
  getFileBasename: (path: string) => path,
  normalizeExperimentalFileOpenOptions: (value: unknown) => value,
  toFilePreviewLineRange: () => null,
}));
vi.mock("@/lib/browser-url", () => ({
  getBrowserUrlHost: () => "example.test",
}));
vi.mock("@/lib/absolute-file-path", () => ({
  getAbsoluteDirname: () => "/",
  isAbsoluteFilePathWithinRoot: () => false,
  resolveAbsoluteFilePath: ({ path }: { path: string }) => path,
}));
vi.mock("@/lib/thread-local-file-links", () => ({
  resolveThreadLocalFileLink: () => ({ kind: "app-route" }),
}));
vi.mock("@/lib/route-paths", async (importOriginal) => importOriginal());
vi.mock("@/lib/thread-title", () => ({
  getThreadDisplayTitle: (thread: { title: string }) => thread.title,
}));
vi.mock("@/components/ui/markdown-link-routing", async () => {
  const React = await import("react");
  return { MarkdownLocalFileContextMenuContext: React.createContext(() => []) };
});
vi.mock("@/components/ui/page-shell.js", () => ({
  PageShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/ui/route-loading-skeleton", () => ({
  RouteLoadingSkeleton: () => <div>loading</div>,
}));
vi.mock("@/components/layout/AppPageHeader", () => ({
  HEADER_ICON_BUTTON_CLASS: "",
}));
vi.mock("@/components/dialogs/ThreadGitActionDialog", () => ({
  ThreadGitActionDialog: () => null,
}));
vi.mock("@/components/thread/ThreadActionsMenu", () => ({
  ThreadActionsMenu: ({ thread }: { thread: { id: string } }) => (
    <span data-testid="session-actions" data-thread-id={thread.id} />
  ),
}));
vi.mock("@/components/plugin/PluginThreadHeaderActions", () => ({
  PluginThreadHeaderActions: () => null,
}));
vi.mock("@/components/thread/ThreadWorkspaceOpenButton", () => ({
  ThreadWorkspaceOpenButton: () => null,
}));
vi.mock("./ThreadDetailHeader", () => ({
  ThreadDetailHeader: (props: {
    threadId: string;
    threadTitle: string;
    actionsMenu: (responsive: boolean) => ReactNode;
  }) => (
    <div data-testid="session-header" data-thread-id={props.threadId}>
      {props.threadTitle}
      {props.actionsMenu(false)}
    </div>
  ),
}));
vi.mock("./ThreadDetailPromptArea", () => ({
  ThreadDetailPromptArea: (props: Record<string, unknown>) => {
    mocks.promptProps.push(props);
    const thread = props.thread as { id: string };
    return <div data-testid="prompt-thread" data-thread-id={thread.id} />;
  },
}));
vi.mock("./ThreadDetailSecondaryContent", () => ({
  ThreadDetailSecondaryContent: (props: Record<string, unknown>) => {
    mocks.secondaryProps.push(props);
    return (
      <div data-testid="secondary-content">
        {props.header as ReactNode}
        {props.footer as ReactNode}
      </div>
    );
  },
}));
vi.mock("@/components/plugin/PluginIcon", () => ({ PluginIcon: () => null }));
vi.mock("@bb/shared-ui/icon", () => ({ Icon: () => null }));
vi.mock("@bb/shared-ui/coarse-pointer-sizing", () => ({
  COARSE_POINTER_COMPACT_ICON_SIZE_CLASS: "",
}));
vi.mock("@bb/shared-ui/hooks/use-compact-viewport", () => ({
  useIsCompactViewport: () => false,
}));
vi.mock("./ThreadArchiveCommandHandler", () => ({
  ThreadArchiveCommandHandler: ({ thread }: { thread: { id: string } }) => (
    <span data-testid="archive-command" data-thread-id={thread.id} />
  ),
}));
vi.mock("./ThreadRenameCommandHandler", () => ({
  ThreadRenameCommandHandler: () => null,
}));
vi.mock("@bb/core-ui", () => ({
  formatEnvironmentDisplay: () => null,
}));
vi.mock("@bb/client-core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bb/client-core")>()),
  isThreadForkable: () => false,
}));

const { ThreadDetailView } = await import("./ThreadDetailView");

function renderView() {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <ThreadDetailView
        surface="pane"
        projectId="project-1"
        threadId="thread-root"
      />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.thread.sourceThreadId = null;
  mocks.thread.originKind = null;
  mocks.thread.originPluginId = null;
  mocks.bootstrapIds.length = 0;
  mocks.threadIds.length = 0;
  mocks.historicalArgs.length = 0;
  mocks.timelineArgs.length = 0;
  mocks.promptProps.length = 0;
  mocks.secondaryProps.length = 0;
});

describe("ThreadDetailView conversation selection wiring", () => {
  it("targets the visible root for session actions and the archive command", () => {
    renderView();
    expect(
      screen.getByTestId("session-actions").getAttribute("data-thread-id"),
    ).toBe("thread-root");
    expect(
      screen.getByTestId("archive-command").getAttribute("data-thread-id"),
    ).toBe("thread-root");
  });

  it("does not show a Forked from banner for an internal tree branch", () => {
    mocks.thread.sourceThreadId = "thread-root";
    mocks.thread.originKind = "fork";
    mocks.thread.originPluginId = "chat-tree";
    renderView();
    expect(mocks.promptProps.at(-1)?.parentThreadSection).toBeNull();
  });

  it("keeps the visible session title and rename target when viewing a hidden branch", () => {
    renderView();
    const header = screen.getByTestId("session-header");
    expect(header.textContent).toBe("Root session");
    expect(header.getAttribute("data-thread-id")).toBe("thread-root");
  });

  it("uses the active branch for bootstrap, prompt, and timeline while keeping root navigation state", () => {
    renderView();

    expect(mocks.bootstrapIds).toContain("thread-active");
    expect(mocks.bootstrapIds).not.toContain("thread-root");
    expect(mocks.threadIds[0]).toBe("thread-active");
    expect(
      screen.getByTestId("prompt-thread").getAttribute("data-thread-id"),
    ).toBe("thread-active");
    expect(mocks.promptProps[0]?.experimentalSelectedConversationNodeId).toBe(
      "node-historical",
    );
    expect(mocks.promptProps[0]?.promptDraftScope).toEqual({
      kind: "tree-node",
      projectId: "project-1",
      rootThreadId: "thread-root",
      nodeId: "node-historical",
    });
    expect(mocks.historicalArgs[0]).toEqual([
      mocks.rootSelection,
      "thread-root",
    ]);
    expect(mocks.timelineArgs[0]?.[0]).toMatchObject({
      conversationSelection: mocks.rootSelection,
      threadId: "thread-root",
    });
    expect(mocks.secondaryProps[0]).toMatchObject({
      layoutThreadId: "thread-root",
      secondaryPanel: { splitPanelStateId: "thread-root" },
      timeline: { threadId: mocks.thread.id },
    });
  });

  it("ignores selection state whose root does not match the route thread", () => {
    mocks.location.state = {
      pluginThreadConversationSelection: {
        ...mocks.rootSelection,
        rootThreadId: "other-root",
      },
    };

    renderView();

    expect(mocks.bootstrapIds).toContain("thread-root");
    expect(mocks.historicalArgs[0]).toEqual([null, "thread-root"]);
    expect(mocks.promptProps[0]?.experimentalSelectedConversationNodeId).toBe(
      undefined,
    );
  });
});
