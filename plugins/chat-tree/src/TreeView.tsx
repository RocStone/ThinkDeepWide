import type { NativeExportProvider } from "./native-export-contract.js";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  experimental_useLocalFolderPicker,
  experimental_useAppLocale,
  useBbNavigate,
  useComposer,
  useRealtime,
  useRpc,
  useSettings,
  type PluginThreadSecondaryPanelProps,
} from "@get-bb/plugin-sdk/app";
import { Icon } from "@bb/shared-ui/icon";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@bb/shared-ui/alert-dialog";

import { TooltipProvider } from "@bb/shared-ui/tooltip";
import { TreeNodeCard } from "./TreeNodeCard.js";
import { SelectedNodeUsageBanner } from "./SelectedNodeUsageBanner.js";
import {
  clampTreeWheelZoomSpeed,
  TreeCanvas,
  TREE_WHEEL_ZOOM_SPEED_DEFAULT,
  type TreeCanvasItem,
  type TreeCanvasReference,
  type TreeCanvasViewport,
} from "./TreeCanvas.js";
import { treeMessage, type TreeLocale } from "./i18n.js";
import type {
  chatTreeRpcContract,
  TreeContextReference,
  TreeNodeDeleteOperation,
  TreeForkOperation,
  TreeNodeMetadata,
  TreeThreadProjection,
  TreeTurnUsageProjection,
  TreeViewport,
  TreeRewindOperation,
} from "./rpc.js";
import { CHAT_TREE_PLUGIN_ID } from "./rpc.js";
import {
  readStoredTreeSelectedNode,
  writeStoredTreeSelectedNode,
} from "./selected-node-storage.js";
import {
  PLAYBACK_SPEEDS,
  playbackClockIsArmed,
  playbackFilmElapsedMs,
  playbackPlainCardText,
  snapshotPlayback,
  treePlaybackFrameFromSnapshot,
  type PlaybackNodeInput,
  type PlaybackSnapshot,
} from "./playback.js";
import {
  installFilmDirector,
  isChatTreeFilmMode,
  type FilmContextMenuRequest,
} from "./film-director.js";
import { buildLogicalTree, type TreeNode } from "./tree-model.js";

interface TreeDataState {
  diagnosticsAvailable: boolean;
  nativeExportProvider: NativeExportProvider | null;
  contextReferences: TreeContextReference[];
  deleteOperations: TreeNodeDeleteOperation[];
  rewindOperations: TreeRewindOperation[];
  error: Error | null;
  forkOperations: TreeForkOperation[];
  identity: string | null;
  logicalTreeId: string | null;
  loading: boolean;
  nodes: TreeNodeMetadata[];
  projections: TreeThreadProjection[];
  sealedThreadIds: string[];
  turnUsages: TreeTurnUsageProjection[];
  truncated: boolean;
  treeTitle: string | null;
  viewport: TreeViewport | null;
}

interface TreeSelectionFailure {
  error: Error;
  nodeId: string;
  nodeLabel: string;
}

interface SwitchingSelection {
  nodeId: string;
  requestId: number;
}

interface PendingViewportSave {
  identity: string;
  viewport: TreeCanvasViewport;
}

interface ViewportSaveFailure {
  error: Error;
  pending: PendingViewportSave;
}

type MarkdownFeedbackState =
  | "copying"
  | "copy-failed"
  | "copy-succeeded"
  | "exporting"
  | "export-failed"
  | "export-succeeded"
  | "native-exporting"
  | "native-export-failed"
  | "native-export-succeeded";

interface MarkdownFeedback {
  directoryPath: string | null;
  error: Error | null;
  fileCount: number | null;
  nativeProviderId?: NativeExportProvider;
  nodeId: string;
  nodeLabel: string;
  state: MarkdownFeedbackState;
}

interface AncestorFold {
  identity: string;
  nodeId: string;
}

function buildConversationSelection(
  node: TreeNodeMetadata,
  nodes: readonly TreeNodeMetadata[],
  sealedThreadIds: readonly string[],
) {
  const nodesById = new Map(nodes.map((entry) => [entry.nodeId, entry]));
  const ancestors: TreeNodeMetadata[] = [];
  const visited = new Set<string>();
  let current: TreeNodeMetadata | undefined = node;
  while (current !== undefined && !visited.has(current.nodeId)) {
    ancestors.push(current);
    visited.add(current.nodeId);
    current =
      current.parentNodeId === null
        ? undefined
        : nodesById.get(current.parentNodeId);
  }
  ancestors.reverse();

  const latestInOwningThread = nodes
    .filter((candidate) => candidate.owningThreadId === node.owningThreadId)
    .reduce<TreeNodeMetadata | null>(
      (latest, candidate) =>
        latest === null || candidate.localNodeOrder > latest.localNodeOrder
          ? candidate
          : latest,
      null,
    );
  const isLiveTip =
    latestInOwningThread?.nodeId === node.nodeId &&
    !sealedThreadIds.includes(node.owningThreadId);
  const segments: Array<{ threadId: string; throughSequence: number | null }> =
    [];
  for (const ancestor of ancestors) {
    const throughSequence =
      isLiveTip && ancestor.nodeId === node.nodeId
        ? ancestor.completedEventSeq
        : (ancestor.completedEventSeq ?? ancestor.acceptedEventSeq);
    const previous = segments.at(-1);
    if (previous?.threadId === ancestor.timelineThreadId) {
      previous.throughSequence = throughSequence;
    } else {
      segments.push({
        threadId: ancestor.timelineThreadId,
        throughSequence,
      });
    }
  }
  const sourceSeqEnd = node.completedEventSeq ?? node.acceptedEventSeq;
  return {
    rootThreadId: node.treeRootThreadId,
    selectedNodeId: node.nodeId,
    activeThreadId: node.owningThreadId,
    segments,
    ...(isLiveTip
      ? {}
      : {
          experimental_branchOnSend: {
            pluginId: CHAT_TREE_PLUGIN_ID,
            method: "forkNode",
            parentNodeId: node.nodeId,
            sourceSeqEnd,
          },
        }),
  };
}

const INITIAL_DATA: TreeDataState = {
  diagnosticsAvailable: false,
  nativeExportProvider: null,
  contextReferences: [],
  deleteOperations: [],
  rewindOperations: [],
  error: null,
  forkOperations: [],
  identity: null,
  logicalTreeId: null,
  loading: true,
  nodes: [],
  projections: [],
  sealedThreadIds: [],
  turnUsages: [],
  truncated: false,
  treeTitle: null,
  viewport: null,
};

const HELPER_REFRESH_INTERVAL_MS = 1_000;
const PLAYBACK_TICK_MS = 50;
const PLAYBACK_DEFAULT_SPEED = 2;

type PlaybackSession = {
  durationMs: number;
  elapsedMs: number;
  incomingReferenceCount: number;
  mode: "paused" | "playing";
  snapshot: PlaybackSnapshot;
  speed: number;
  tape: PlaybackNodeInput[];
  treeRootThreadId: string;
};

type PlaybackClock = {
  originElapsedMs: number;
  originWallMs: number;
  speed: number;
};

const playbackKeepAlive: { session: PlaybackSession | null } = {
  session: null,
};
const playbackClockKeepAlive: PlaybackClock = {
  originElapsedMs: 0,
  originWallMs: 0,
  speed: PLAYBACK_DEFAULT_SPEED,
};
const treeDataKeepAlive: { data: TreeDataState | null } = { data: null };

export function resetTreeViewPlaybackKeepAliveForTests(): void {
  playbackKeepAlive.session = null;
  treeDataKeepAlive.data = null;
  playbackClockKeepAlive.originElapsedMs = 0;
  playbackClockKeepAlive.originWallMs = 0;
  playbackClockKeepAlive.speed = PLAYBACK_DEFAULT_SPEED;
}

const EMPTY_HELPER_USAGE = {
  cachedInputTokens: null,
  inputTokens: null,
  outputTokens: null,
  totalTokens: null,
} as const;

function countTreeNodes(nodes: readonly TreeNode[]): number {
  let count = 0;
  const stack = [...nodes];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === undefined) break;
    count += 1;
    for (const child of node.children) stack.push(child);
  }
  return count;
}

function playbackGeneratingCardText(
  snapshot: PlaybackSnapshot,
  nodeId: string,
): string | null {
  const streamed = snapshot.streamedTextByNodeId[nodeId]?.trim() ?? "";
  const prompt = snapshot.userPromptByNodeId[nodeId]?.trim() ?? "";
  const text = playbackPlainCardText(streamed || prompt);
  if (text === "") return null;
  return Array.from(text).slice(0, 500).join("");
}

const NODE_READ_DWELL_MS = 750;
const NODE_SWITCHING_FEEDBACK_DELAY_MS = 500;
const VIEWPORT_PERSIST_DELAY_MS = 400;
const UNAVAILABLE_FOCUS_VIEW = {
  available: false,
  isActive: false,
  setActive: () => undefined,
};

function hasRunningHelper(nodes: readonly TreeNodeMetadata[]): boolean {
  return nodes.some(
    (node) =>
      node.quickSummaryState === "pending" ||
      node.quickSummaryState === "running" ||
      node.finalEnrichmentState === "pending" ||
      node.finalEnrichmentState === "running",
  );
}

/**
 * The host only mounts this panel for a selected visible Thread. listNodes
 * idempotently ensures its root before returning compact Tree projections;
 * neither the native sidebar list nor another Thread's timeline is read here.
 */
export function TreeView({
  experimental_threadTitle,
  experimental_activeConversationThreadId,
  experimental_focusView,
  experimental_selectedConversationNodeId,
  isCompactViewport,
  threadId,
  projectId,
}: PluginThreadSecondaryPanelProps) {
  const locale = experimental_useAppLocale();
  const localFolderPicker = experimental_useLocalFolderPicker();
  const navigate = useBbNavigate();
  const composer = useComposer();
  const rpc = useRpc<typeof chatTreeRpcContract>();
  const focusView = experimental_focusView ?? UNAVAILABLE_FOCUS_VIEW;
  const settings = useSettings();
  const focusShortcut =
    typeof settings.values?.treeFocusShortcut === "string" &&
    settings.values.treeFocusShortcut.trim().length > 0
      ? settings.values.treeFocusShortcut
      : "Mod+Shift+Y";
  const treeWheelZoomSpeed =
    typeof settings.values?.treeWheelZoomSpeed === "string"
      ? clampTreeWheelZoomSpeed(
          Number.parseFloat(settings.values.treeWheelZoomSpeed),
        )
      : TREE_WHEEL_ZOOM_SPEED_DEFAULT;
  const settingsFollowSelectedNode =
    settings.values?.followSelectedNode === true;
  const [followSelectedNodeOverride, setFollowSelectedNodeOverride] = useState<
    boolean | null
  >(null);
  const followSelectedNode =
    followSelectedNodeOverride ?? settingsFollowSelectedNode;
  const [data, setDataState] = useState<TreeDataState>(() => {
    const session = playbackKeepAlive.session;
    const kept = treeDataKeepAlive.data;
    if (
      session !== null &&
      kept !== null &&
      kept.identity === `${projectId}\u0000${threadId}` &&
      kept.logicalTreeId === session.treeRootThreadId
    ) {
      return kept;
    }
    return INITIAL_DATA;
  });
  const setData = useCallback(
    (next: TreeDataState | ((current: TreeDataState) => TreeDataState)) => {
      setDataState((current) => {
        const resolved = typeof next === "function" ? next(current) : next;
        if (resolved.nodes.length > 0) {
          treeDataKeepAlive.data = resolved;
        }
        return resolved;
      });
    },
    [],
  );
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [ancestorFold, setAncestorFold] = useState<AncestorFold | null>(null);
  const [switchingSelection, setSwitchingSelection] =
    useState<SwitchingSelection | null>(null);
  const [visibleSwitchingRequestId, setVisibleSwitchingRequestId] = useState<
    number | null
  >(null);
  const [selectionFailure, setSelectionFailure] =
    useState<TreeSelectionFailure | null>(null);
  const [pendingViewportSave, setPendingViewportSave] =
    useState<PendingViewportSave | null>(null);
  const [viewportSaveFailure, setViewportSaveFailure] =
    useState<ViewportSaveFailure | null>(null);
  const [markdownOperation, setMarkdownOperation] = useState<
    "copy" | "export" | null
  >(null);
  const [markdownFeedback, setMarkdownFeedback] =
    useState<MarkdownFeedback | null>(null);
  const [filmContextMenu, setFilmContextMenu] =
    useState<FilmContextMenuRequest | null>(null);
  const [filmUsageHost, setFilmUsageHost] = useState<HTMLElement | null>(null);
  const [filmUsagePanel, setFilmUsagePanel] = useState(false);
  const [playbackAvailable, setPlaybackAvailable] = useState(false);
  const [playback, setPlaybackState] = useState<PlaybackSession | null>(
    () => playbackKeepAlive.session,
  );
  const setPlayback = useCallback(
    (
      next:
        | PlaybackSession
        | null
        | ((current: PlaybackSession | null) => PlaybackSession | null),
    ) => {
      setPlaybackState((current) => {
        const resolved = typeof next === "function" ? next(current) : next;
        playbackKeepAlive.session = resolved;
        return resolved;
      });
    },
    [],
  );
  const [playbackSpeed, setPlaybackSpeedValue] = useState(
    PLAYBACK_DEFAULT_SPEED,
  );
  const livePlayback =
    playback !== null &&
    (data.logicalTreeId === null ||
      playback.treeRootThreadId === data.logicalTreeId)
      ? playback
      : null;
  const filmMode = isChatTreeFilmMode();

  useEffect(() => {
    if (!filmMode) {
      setFilmUsageHost(null);
      return;
    }
    const findHost = () => {
      const next = document.querySelector<HTMLElement>(
        "[data-follow-up-composer]",
      );
      setFilmUsageHost((current) => (current === next ? current : next));
    };
    findHost();
    const observer = new MutationObserver(findHost);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [filmMode]);

  useEffect(() => {
    if (!filmMode) return;
    const receive = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (
        detail === null ||
        (typeof detail === "object" &&
          detail !== null &&
          typeof (detail as { nodeId?: unknown }).nodeId === "string" &&
          ((detail as { item?: unknown }).item === null ||
            (detail as { item?: unknown }).item === "path-file" ||
            (detail as { item?: unknown }).item === "path-codex" ||
            (detail as { item?: unknown }).item === "tree-file"))
      ) {
        setFilmContextMenu(detail as FilmContextMenuRequest | null);
      }
    };
    window.addEventListener("thinkdeepwide-film-context-menu", receive);
    return () =>
      window.removeEventListener("thinkdeepwide-film-context-menu", receive);
  }, [filmMode]);
  useEffect(() => {
    if (!filmMode) {
      setFilmUsagePanel(false);
      return;
    }
    const receive = (event: Event) => {
      setFilmUsagePanel((event as CustomEvent<unknown>).detail === true);
    };
    window.addEventListener("thinkdeepwide-film-usage-panel", receive);
    return () =>
      window.removeEventListener("thinkdeepwide-film-usage-panel", receive);
  }, [filmMode]);
  const playbackClockRef = useRef(playbackClockKeepAlive);
  const playbackSelectedRef = useRef<string | null | undefined>(undefined);
  const playbackComposerRef = useRef<string | null>(null);
  const requestIdRef = useRef(0);
  const selectionRequestIdRef = useRef(0);
  const initialSelectionAttemptRef = useRef<string | null>(null);
  const readRequestKeysRef = useRef(new Set<string>());
  const readOpportunityRef = useRef<{
    key: string;
    visibleSince: number;
  } | null>(null);
  const readTargetKeyRef = useRef<string | null>(null);
  const [foregroundRevision, setForegroundRevision] = useState(0);
  const nodeSnapshotRef = useRef<{
    identity: string | null;
    nodeIds: ReadonlySet<string>;
  }>({ identity: null, nodeIds: new Set() });
  const autoAdvanceAttemptRef = useRef<string | null>(null);
  const markdownOperationRef = useRef<number | null>(null);
  const markdownOperationSequenceRef = useRef(0);
  const identity = `${projectId}\u0000${threadId}`;
  const switchingNodeId = switchingSelection?.nodeId ?? null;
  const switchingFeedbackVisible =
    switchingSelection !== null &&
    visibleSwitchingRequestId === switchingSelection.requestId;
  const selectedNodeId =
    experimental_selectedConversationNodeId !== undefined &&
    data.nodes.some(
      (node) => node.nodeId === experimental_selectedConversationNodeId,
    )
      ? experimental_selectedConversationNodeId
      : null;
  const selectedNode =
    selectedNodeId === null
      ? undefined
      : data.nodes.find((node) => node.nodeId === selectedNodeId);
  const readTargetKey =
    data.identity === identity &&
    !data.loading &&
    switchingSelection === null &&
    !focusView.isActive &&
    !isCompactViewport &&
    selectedNode !== undefined &&
    experimental_activeConversationThreadId === selectedNode.owningThreadId
      ? `${identity}\u0000${selectedNode.nodeId}`
      : null;

  useLayoutEffect(() => {
    readTargetKeyRef.current = readTargetKey;
  }, [readTargetKey]);

  useEffect(() => {
    setVisibleSwitchingRequestId(null);
    if (switchingSelection === null) return;
    const timer = globalThis.setTimeout(() => {
      setVisibleSwitchingRequestId(switchingSelection.requestId);
    }, NODE_SWITCHING_FEEDBACK_DELAY_MS);
    return () => globalThis.clearTimeout(timer);
  }, [switchingSelection]);

  useEffect(() => {
    markdownOperationRef.current = null;
    setMarkdownOperation(null);
    setMarkdownFeedback(null);
    // Do not clear playback here. The panel remounts when the visible root
    // Thread changes (`PluginSlotMount` key includes threadId). Clearing on
    // identity would abort in-place replay as soon as a Node is selected.
  }, [identity]);

  useEffect(() => {
    let cancelled = false;
    void rpc
      .call("playbackAvailability", { activeThreadId: threadId })
      .then((result) => {
        if (!cancelled) setPlaybackAvailable(result.available);
      })
      .catch(() => {
        if (!cancelled) setPlaybackAvailable(false);
      });
    return () => {
      cancelled = true;
    };
  }, [rpc, threadId]);

  useEffect(() => {
    if (livePlayback?.mode !== "playing") return;
    const timer = globalThis.setInterval(() => {
      setPlayback((current) => {
        if (current === null || current.mode !== "playing") return current;
        const clock = playbackClockRef.current;
        if (!playbackClockIsArmed(clock.originWallMs)) {
          clock.originElapsedMs = current.elapsedMs;
          clock.originWallMs = Date.now();
          clock.speed = current.speed;
        }
        const nextElapsed = playbackFilmElapsedMs({
          durationMs: current.durationMs,
          originElapsedMs: clock.originElapsedMs,
          originWallMs: clock.originWallMs,
          speed: clock.speed,
          wallMs: Date.now(),
        });
        if (nextElapsed === current.elapsedMs) return current;
        const snapshot = snapshotPlayback(current.tape, nextElapsed, {
          incomingReferenceCount: current.incomingReferenceCount,
        });
        return {
          ...current,
          elapsedMs: snapshot.elapsedMs,
          mode: snapshot.elapsedMs >= current.durationMs ? "paused" : "playing",
          snapshot,
        };
      });
    }, PLAYBACK_TICK_MS);
    return () => globalThis.clearInterval(timer);
  }, [livePlayback?.mode]);

  const queueViewportSave = useCallback(
    (viewport: TreeCanvasViewport) => {
      setViewportSaveFailure(null);
      setPendingViewportSave({ identity, viewport });
    },
    [identity],
  );

  useEffect(() => {
    if (
      pendingViewportSave === null ||
      pendingViewportSave.identity !== identity
    ) {
      return;
    }
    const timer = globalThis.setTimeout(() => {
      setPendingViewportSave(null);
      void rpc
        .call("saveViewport", {
          activeThreadId: threadId,
          viewport: pendingViewportSave.viewport,
        })
        .then(() => undefined)
        .catch((reason: unknown) => {
          const error =
            reason instanceof Error && reason.message.trim() !== ""
              ? reason
              : new Error(treeMessage(locale, "viewportSaveFailed"));
          setViewportSaveFailure({
            error,
            pending: pendingViewportSave,
          });
        });
    }, VIEWPORT_PERSIST_DELAY_MS);
    return () => globalThis.clearTimeout(timer);
  }, [identity, locale, pendingViewportSave, rpc, threadId]);

  const retryViewportSave = useCallback(() => {
    if (viewportSaveFailure === null) return;
    setViewportSaveFailure(null);
    setPendingViewportSave(viewportSaveFailure.pending);
  }, [viewportSaveFailure]);

  const copyPathMarkdown = useCallback(
    async (node: TreeNodeMetadata) => {
      if (markdownOperationRef.current !== null) return;
      const operationId = ++markdownOperationSequenceRef.current;
      const nodeLabel = node.label ?? node.nodeId;
      markdownOperationRef.current = operationId;
      setMarkdownOperation("copy");
      setMarkdownFeedback({
        directoryPath: null,
        error: null,
        fileCount: null,
        nodeId: node.nodeId,
        nodeLabel,
        state: "copying",
      });
      try {
        const result = await rpc.call("conversationMarkdown", {
          activeThreadId: threadId,
          mode: "path",
          nodeId: node.nodeId,
        });
        const content = result.files[0]?.content;
        if (result.files.length !== 1 || content === undefined) {
          throw new Error("The conversation Markdown export is incomplete.");
        }
        await navigator.clipboard.writeText(content);
        if (markdownOperationRef.current !== operationId) return;
        setMarkdownFeedback({
          directoryPath: null,
          error: null,
          fileCount: null,
          nodeId: node.nodeId,
          nodeLabel,
          state: "copy-succeeded",
        });
      } catch (reason: unknown) {
        if (markdownOperationRef.current !== operationId) return;
        setMarkdownFeedback({
          directoryPath: null,
          error:
            reason instanceof Error && reason.message.trim() !== ""
              ? reason
              : new Error(treeMessage(locale, "markdownCopyFailed")),
          fileCount: null,
          nodeId: node.nodeId,
          nodeLabel,
          state: "copy-failed",
        });
      } finally {
        if (markdownOperationRef.current === operationId) {
          markdownOperationRef.current = null;
          setMarkdownOperation(null);
        }
      }
    },
    [locale, rpc, threadId],
  );

  const exportNativeConversation = useCallback(
    async (node: TreeNodeMetadata) => {
      if (markdownOperationRef.current !== null) return;
      const operationId = ++markdownOperationSequenceRef.current;
      const nodeLabel = node.label ?? node.nodeId;
      markdownOperationRef.current = operationId;
      setMarkdownOperation("export");
      try {
        const directory = await localFolderPicker.pick();
        if (directory === null) return;
        if (markdownOperationRef.current !== operationId) return;
        setMarkdownFeedback({
          directoryPath: null,
          error: null,
          fileCount: null,
          nodeId: node.nodeId,
          nodeLabel,
          state: "native-exporting",
        });
        const result = await rpc.call("exportNativeConversation", {
          activeThreadId: threadId,
          directoryPath: directory.path,
          hostId: directory.hostId,
          nodeId: node.nodeId,
        });
        if (markdownOperationRef.current !== operationId) return;
        setMarkdownFeedback({
          directoryPath: directory.path,
          error: null,
          fileCount: null,
          nativeProviderId: result.providerId,
          nodeId: node.nodeId,
          nodeLabel,
          state: "native-export-succeeded",
        });
      } catch (reason: unknown) {
        if (markdownOperationRef.current !== operationId) return;
        setMarkdownFeedback({
          directoryPath: null,
          error:
            reason instanceof Error && reason.message.trim() !== ""
              ? reason
              : new Error(treeMessage(locale, "nativeExportFailed")),
          fileCount: null,
          nodeId: node.nodeId,
          nodeLabel,
          state: "native-export-failed",
        });
      } finally {
        if (markdownOperationRef.current === operationId) {
          markdownOperationRef.current = null;
          setMarkdownOperation(null);
        }
      }
    },
    [localFolderPicker, locale, rpc, threadId],
  );

  const exportTreeMarkdown = useCallback(
    async (node: TreeNodeMetadata) => {
      if (markdownOperationRef.current !== null) return;
      const operationId = ++markdownOperationSequenceRef.current;
      const nodeLabel = node.label ?? node.nodeId;
      markdownOperationRef.current = operationId;
      setMarkdownOperation("export");
      try {
        const directory = await localFolderPicker.pick();
        if (directory === null) return;
        if (markdownOperationRef.current !== operationId) return;
        setMarkdownFeedback({
          directoryPath: null,
          error: null,
          fileCount: null,
          nodeId: node.nodeId,
          nodeLabel,
          state: "exporting",
        });
        const result = await rpc.call("writeMarkdownExport", {
          activeThreadId: threadId,
          directoryPath: directory.path,
          hostId: directory.hostId,
          mode: "tree",
          nodeId: node.nodeId,
        });
        if (markdownOperationRef.current !== operationId) return;
        setMarkdownFeedback({
          directoryPath: result.directoryPath,
          error: null,
          fileCount: result.fileCount,
          nodeId: node.nodeId,
          nodeLabel,
          state: "export-succeeded",
        });
      } catch (reason: unknown) {
        if (markdownOperationRef.current !== operationId) return;
        setMarkdownFeedback({
          directoryPath: null,
          error:
            reason instanceof Error && reason.message.trim() !== ""
              ? reason
              : new Error(treeMessage(locale, "markdownExportFailed")),
          fileCount: null,
          nodeId: node.nodeId,
          nodeLabel,
          state: "export-failed",
        });
      } finally {
        if (markdownOperationRef.current === operationId) {
          markdownOperationRef.current = null;
          setMarkdownOperation(null);
        }
      }
    },
    [localFolderPicker, locale, rpc, threadId],
  );

  const exportPathMarkdown = useCallback(
    async (node: TreeNodeMetadata) => {
      if (markdownOperationRef.current !== null) return;
      const operationId = ++markdownOperationSequenceRef.current;
      const nodeLabel = node.label ?? node.nodeId;
      markdownOperationRef.current = operationId;
      setMarkdownOperation("export");
      try {
        const directory = await localFolderPicker.pick();
        if (directory === null) return;
        if (markdownOperationRef.current !== operationId) return;
        setMarkdownFeedback({
          directoryPath: null,
          error: null,
          fileCount: null,
          nodeId: node.nodeId,
          nodeLabel,
          state: "exporting",
        });
        const result = await rpc.call("writeMarkdownExport", {
          activeThreadId: threadId,
          directoryPath: directory.path,
          hostId: directory.hostId,
          mode: "path",
          nodeId: node.nodeId,
        });
        if (markdownOperationRef.current !== operationId) return;
        setMarkdownFeedback({
          directoryPath: result.directoryPath,
          error: null,
          fileCount: result.fileCount,
          nodeId: node.nodeId,
          nodeLabel,
          state: "export-succeeded",
        });
      } catch (reason: unknown) {
        if (markdownOperationRef.current !== operationId) return;
        setMarkdownFeedback({
          directoryPath: null,
          error:
            reason instanceof Error && reason.message.trim() !== ""
              ? reason
              : new Error(treeMessage(locale, "markdownExportFailed")),
          fileCount: null,
          nodeId: node.nodeId,
          nodeLabel,
          state: "export-failed",
        });
      } finally {
        if (markdownOperationRef.current === operationId) {
          markdownOperationRef.current = null;
          setMarkdownOperation(null);
        }
      }
    },
    [localFolderPicker, locale, rpc, threadId],
  );

  const load = useCallback(() => {
    const requestId = ++requestIdRef.current;
    setData((current) => ({
      ...current,
      error: null,
      identity,
      loading: current.identity !== identity || current.nodes.length === 0,
      ...(current.identity === identity
        ? {}
        : {
            deleteOperations: [],
            rewindOperations: [],
            contextReferences: [],
            forkOperations: [],
            logicalTreeId: null,
            diagnosticsAvailable: false,
            nativeExportProvider: null,
            nodes: [],
            projections: [],
            sealedThreadIds: [],
            treeTitle: null,
            turnUsages: [],
            truncated: false,
            viewport: null,
          }),
    }));
    rpc.call("listNodes", { activeThreadId: threadId }).then(
      (result) => {
        if (requestId !== requestIdRef.current) return;
        setData({
          diagnosticsAvailable: result.diagnosticsAvailable === true,
          nativeExportProvider: result.nativeExportProvider ?? null,
          contextReferences: result.contextReferences,
          deleteOperations: result.deleteOperations ?? [],
          rewindOperations: result.rewindOperations ?? [],
          error: null,
          forkOperations: result.forkOperations,
          identity,
          logicalTreeId: result.logicalTreeId,
          loading: false,
          nodes: result.nodes,
          projections: result.projections,
          sealedThreadIds: result.sealedThreadIds ?? [],
          treeTitle: result.treeTitle,
          turnUsages: result.turnUsages,
          truncated: result.truncated,
          viewport: result.viewport,
        });
        const live = playbackKeepAlive.session;
        if (
          live !== null &&
          result.logicalTreeId !== null &&
          live.treeRootThreadId !== result.logicalTreeId
        ) {
          setPlayback(null);
        }
      },
      (reason: unknown) => {
        if (requestId !== requestIdRef.current) return;
        setData((current) => ({
          ...current,
          error:
            reason instanceof Error && reason.message.trim() !== ""
              ? reason
              : new Error(treeMessage(locale, "unavailableTree")),
          identity,
          loading: false,
        }));
      },
    );
  }, [identity, locale, rpc, threadId]);

  useEffect(() => {
    load();
    return () => {
      requestIdRef.current += 1;
    };
  }, [load]);

  useRealtime("tree-changed", () => load());

  // Helper completions are Server-owned and intentionally do not create a
  // provider event. Refresh only while a projected helper is unfinished so a
  // completed result becomes visible without permanent panel polling.
  useEffect(() => {
    if (data.identity !== identity || !hasRunningHelper(data.nodes)) {
      return;
    }
    const interval = globalThis.setInterval(load, HELPER_REFRESH_INTERVAL_MS);
    return () => globalThis.clearInterval(interval);
  }, [data.identity, data.nodes, identity, load]);

  useEffect(() => {
    const handleForegroundChange = () => {
      setForegroundRevision((current) => current + 1);
    };
    document.addEventListener("visibilitychange", handleForegroundChange);
    globalThis.addEventListener("focus", handleForegroundChange);
    globalThis.addEventListener("blur", handleForegroundChange);
    return () => {
      document.removeEventListener("visibilitychange", handleForegroundChange);
      globalThis.removeEventListener("focus", handleForegroundChange);
      globalThis.removeEventListener("blur", handleForegroundChange);
    };
  }, []);

  useEffect(() => {
    if (
      readTargetKey === null ||
      document.visibilityState !== "visible" ||
      !document.hasFocus()
    ) {
      readOpportunityRef.current = null;
      return;
    }

    const opportunity = readOpportunityRef.current;
    if (opportunity?.key !== readTargetKey) {
      readOpportunityRef.current = {
        key: readTargetKey,
        visibleSince: globalThis.performance.now(),
      };
    }
    if (
      selectedNode === undefined ||
      selectedNode.completedEventSeq === null ||
      selectedNode.readAt !== null
    ) {
      return;
    }

    const completedEventSeq = selectedNode.completedEventSeq;
    const operationKey = `${selectedNode.nodeId}\u0000${completedEventSeq}`;
    const remaining = Math.max(
      0,
      NODE_READ_DWELL_MS -
        (globalThis.performance.now() -
          (readOpportunityRef.current?.visibleSince ??
            globalThis.performance.now())),
    );
    const timer = globalThis.setTimeout(() => {
      if (
        readTargetKeyRef.current !== readTargetKey ||
        document.visibilityState !== "visible" ||
        !document.hasFocus() ||
        readRequestKeysRef.current.has(operationKey)
      ) {
        return;
      }
      readRequestKeysRef.current.add(operationKey);
      void rpc
        .call("markNodeRead", {
          activeThreadId: threadId,
          completedEventSeq,
          nodeId: selectedNode.nodeId,
        })
        .then((result) => {
          setData((current) => ({
            ...current,
            nodes: current.nodes.map((node) =>
              node.nodeId === result.node.nodeId ? result.node : node,
            ),
          }));
        })
        .catch(() => {
          readRequestKeysRef.current.delete(operationKey);
        });
    }, remaining);
    return () => globalThis.clearTimeout(timer);
  }, [foregroundRevision, readTargetKey, rpc, selectedNode, threadId]);

  const tree = useMemo(
    () => buildLogicalTree(data.nodes, [], data.projections, data.turnUsages),
    [data.nodes, data.projections, data.turnUsages],
  );
  const ancestorFoldNodeId =
    ancestorFold?.identity === identity ? ancestorFold.nodeId : null;
  const visibleTree = useMemo(() => {
    const folded = (() => {
      if (ancestorFoldNodeId === null) return tree;
      const pending = [...tree].reverse();
      while (pending.length > 0) {
        const candidate = pending.pop();
        if (candidate === undefined) break;
        if (candidate.metadata.nodeId === ancestorFoldNodeId)
          return [candidate];
        for (
          let index = candidate.children.length - 1;
          index >= 0;
          index -= 1
        ) {
          const child = candidate.children[index];
          if (child !== undefined) pending.push(child);
        }
      }
      return tree;
    })();
    if (livePlayback === null) return folded;
    const allowed = new Set(livePlayback.snapshot.visibleNodeIds);
    const generatingIds = new Set(livePlayback.snapshot.generatingNodeIds);
    const filterVisible = (nodes: readonly TreeNode[]): TreeNode[] =>
      nodes.flatMap((node) => {
        if (!allowed.has(node.metadata.nodeId)) return [];
        const generating = generatingIds.has(node.metadata.nodeId);
        return [
          {
            ...node,
            metadata: generating
              ? {
                  ...node.metadata,
                  completedEventSeq: null,
                  finalEnrichmentUsage: { ...EMPTY_HELPER_USAGE },
                  finalSummary: null,
                  label: null,
                  quickSummary: null,
                  quickSummaryUsage: { ...EMPTY_HELPER_USAGE },
                  summaryFallback: playbackGeneratingCardText(
                    livePlayback.snapshot,
                    node.metadata.nodeId,
                  ),
                  summaryOverride: null,
                  terminalStatus: null,
                }
              : isChatTreeFilmMode() &&
                  livePlayback.tape.find(
                    (entry) => entry.nodeId === node.metadata.nodeId,
                  )?.summaryText
                ? {
                    ...node.metadata,
                    label: null,
                    humanLabels: [],
                    summaryOverride: null,
                    finalSummary: livePlayback.tape.find(
                      (entry) => entry.nodeId === node.metadata.nodeId,
                    )!.summaryText!,
                  }
                : node.metadata,
            playbackElapsedMs: generating
              ? (livePlayback.snapshot.displayElapsedByNodeId[
                  node.metadata.nodeId
                ] ?? 0)
              : null,
            projection:
              generating && node.projection !== null
                ? {
                    ...node.projection,
                    runtimeDisplayStatus: "working",
                    activeTurn: {
                      turnId: node.metadata.acceptedTurnId,
                      acceptedAt: node.metadata.acceptedAt ?? 0,
                    },
                  }
                : node.projection,
            turnUsage: generating ? null : node.turnUsage,
            children: filterVisible(node.children),
          },
        ];
      });
    return filterVisible(folded);
  }, [ancestorFoldNodeId, livePlayback, tree]);
  const hasTree =
    tree.length > 0 && (data.identity === identity || livePlayback !== null);
  const requestFailed = data.error !== null;
  const isInitialLoading = !hasTree && data.loading && !requestFailed;
  const isStale = hasTree && requestFailed;
  const disconnectedThreadCount = data.projections.filter(
    (projection) =>
      projection.runtimeDisplayStatus === "host-reconnecting" ||
      projection.runtimeDisplayStatus === "waiting-for-host",
  ).length;
  const runningNodeCount = data.projections.filter(
    (projection) =>
      projection.runtimeDisplayStatus === "active" ||
      projection.runtimeDisplayStatus === "working",
  ).length;
  const visibleNodeCount = countTreeNodes(visibleTree);
  const headerSubtitle =
    livePlayback !== null
      ? treeMessage(
          locale,
          visibleNodeCount === 1 ? "treeNodeCountOne" : "treeNodeCount",
        ).replace("{count}", String(visibleNodeCount))
      : runningNodeCount > 0
        ? treeMessage(locale, "treeRunningNodes").replace(
            "{count}",
            String(runningNodeCount),
          )
        : disconnectedThreadCount > 0
          ? treeMessage(locale, "treeWaitingForHost")
          : treeMessage(
              locale,
              data.nodes.length === 1 ? "treeNodeCountOne" : "treeNodeCount",
            ).replace("{count}", String(data.nodes.length));

  const moveFocus = useCallback(
    (nodeId: string, direction: "next" | "previous") => {
      const cards = Array.from(
        document.querySelectorAll<HTMLElement>("[data-chat-tree-node]"),
      );
      const index = cards.findIndex(
        (element) => element.dataset.chatTreeNodeId === nodeId,
      );
      const targetCard = cards[index + (direction === "next" ? 1 : -1)];
      targetCard
        ?.querySelector<HTMLAnchorElement>('a[role="treeitem"]')
        ?.focus();
    },
    [],
  );

  const saveMetadata = useCallback(
    async (
      node: Pick<
        TreeNodeMetadata,
        "nodeId" | "label" | "humanLabels" | "conclusion" | "summaryOverride"
      >,
    ) => {
      const result = await rpc.call("saveNodeMetadata", {
        ...node,
        activeThreadId: threadId,
      });
      setData((current) => ({
        ...current,
        nodes: current.nodes.map((currentNode) =>
          currentNode.nodeId === result.node.nodeId ? result.node : currentNode,
        ),
      }));
    },
    [rpc, threadId],
  );

  const acceptSuggestedLabel = useCallback(
    async (input: Pick<TreeNodeMetadata, "nodeId"> & { label: string }) => {
      const result = await rpc.call("acceptSuggestedLabel", {
        ...input,
        activeThreadId: threadId,
      });
      setData((current) => ({
        ...current,
        nodes: current.nodes.map((currentNode) =>
          currentNode.nodeId === result.node.nodeId ? result.node : currentNode,
        ),
      }));
    },
    [rpc, threadId],
  );

  const forkNode = useCallback(
    async (input: {
      operationId: string;
      parentNodeId: string;
      prompt: string;
      sourceSeqEnd: number | null;
      title: string | null;
    }) => {
      await rpc.call("forkNode", {
        ...input,
        activeThreadId: threadId,
      });
      load();
    },
    [load, rpc, threadId],
  );

  const deleteNode = useCallback(
    async (nodeId: string) => {
      try {
        const result = await rpc.call("deleteNode", {
          activeThreadId: threadId,
          nodeId,
        });
        await navigate.experimental_selectThreadConversation(result.selection, {
          experimental_removedMentionItemIds: (result.deletedNodeIds ?? []).map(
            (id) => `tree-nodes:${id}`,
          ),
        });
      } finally {
        // The request can fail after the Server tombstones a Thread. Reloading
        // exposes its durable cleanup operation instead of leaving the removed
        // card as a false retry target.
        load();
      }
    },
    [load, navigate, rpc, threadId],
  );

  const retryDeleteCleanup = useCallback(
    async (operationId: string) => {
      await rpc.call("retryDeleteNode", {
        activeThreadId: threadId,
        operationId,
      });
      load();
    },
    [load, rpc, threadId],
  );

  const armPlaybackClock = useCallback((elapsedMs: number, speed: number) => {
    playbackClockKeepAlive.originElapsedMs = elapsedMs;
    playbackClockKeepAlive.originWallMs = Date.now();
    playbackClockKeepAlive.speed = speed;
    playbackClockRef.current = playbackClockKeepAlive;
  }, []);

  useEffect(() => {
    const session = playbackKeepAlive.session;
    if (session === null || session.mode !== "playing") return;
    armPlaybackClock(session.elapsedMs, session.speed);
  }, [armPlaybackClock]);

  const startPlayback = useCallback(async () => {
    try {
      const tape = await rpc.call("playbackTape", {
        activeThreadId: threadId,
      });
      if (!tape.available) {
        setPlaybackAvailable(false);
        return;
      }
      const incomingReferenceCount = data.contextReferences.length;
      const snapshot = snapshotPlayback(tape.nodes, 0, {
        incomingReferenceCount,
      });
      armPlaybackClock(snapshot.elapsedMs, playbackSpeed);
      setPlayback({
        durationMs: snapshot.durationMs,
        elapsedMs: snapshot.elapsedMs,
        incomingReferenceCount,
        mode: snapshot.durationMs === 0 ? "paused" : "playing",
        snapshot,
        speed: playbackSpeed,
        tape: tape.nodes,
        treeRootThreadId: data.logicalTreeId ?? threadId,
      });
    } catch {
      setPlaybackAvailable(false);
    }
  }, [
    armPlaybackClock,
    data.contextReferences.length,
    data.logicalTreeId,
    playbackSpeed,
    rpc,
    threadId,
  ]);

  const togglePlayback = useCallback(() => {
    if (playback === null) {
      void startPlayback();
      return;
    }
    if (playback.elapsedMs >= playback.durationMs) {
      const snapshot = snapshotPlayback(playback.tape, 0, {
        incomingReferenceCount: playback.incomingReferenceCount,
      });
      armPlaybackClock(snapshot.elapsedMs, playback.speed);
      setPlayback({
        ...playback,
        elapsedMs: snapshot.elapsedMs,
        mode: "playing",
        snapshot,
      });
      return;
    }
    if (playback.mode !== "playing") {
      armPlaybackClock(playback.elapsedMs, playback.speed);
    }
    setPlayback({
      ...playback,
      mode: playback.mode === "playing" ? "paused" : "playing",
    });
  }, [armPlaybackClock, playback, startPlayback]);

  const stopPlayback = useCallback(() => {
    armPlaybackClock(0, playbackSpeed);
    setPlayback(null);
  }, [armPlaybackClock, playbackSpeed, setPlayback]);

  const setPlaybackSpeed = useCallback(
    (speed: number) => {
      setPlaybackSpeedValue(speed);
      setPlayback((current) => {
        if (current === null) {
          armPlaybackClock(0, speed);
          return current;
        }
        const clock = playbackClockRef.current;
        const elapsed = playbackClockIsArmed(clock.originWallMs)
          ? playbackFilmElapsedMs({
              durationMs: current.durationMs,
              originElapsedMs: clock.originElapsedMs,
              originWallMs: clock.originWallMs,
              speed: clock.speed,
              wallMs: Date.now(),
            })
          : current.elapsedMs;
        armPlaybackClock(elapsed, speed);
        const snapshot = snapshotPlayback(current.tape, elapsed, {
          incomingReferenceCount: current.incomingReferenceCount,
        });
        return {
          ...current,
          elapsedMs: snapshot.elapsedMs,
          snapshot,
          speed,
        };
      });
    },
    [armPlaybackClock, setPlayback],
  );

  const openNode = useCallback(
    async (node: TreeNodeMetadata) => {
      const selectionRequestId = ++selectionRequestIdRef.current;
      setSelectionFailure(null);
      if (playbackKeepAlive.session === null) {
        setSwitchingSelection({
          nodeId: node.nodeId,
          requestId: selectionRequestId,
        });
      }
      try {
        await navigate.experimental_selectThreadConversation(
          buildConversationSelection(node, data.nodes, data.sealedThreadIds),
        );
        if (selectionRequestId !== selectionRequestIdRef.current) return;
        writeStoredTreeSelectedNode(projectId, threadId, node.nodeId);
      } catch (reason: unknown) {
        if (selectionRequestId !== selectionRequestIdRef.current) return;
        if (reason instanceof DOMException && reason.name === "AbortError") {
          return;
        }
        setSelectionFailure({
          error:
            reason instanceof Error && reason.message.trim() !== ""
              ? reason
              : new Error(treeMessage(locale, "nodeSelectionFailed")),
          nodeId: node.nodeId,
          nodeLabel: node.label ?? node.nodeId,
        });
      } finally {
        setSwitchingSelection((current) =>
          current?.requestId === selectionRequestId ? null : current,
        );
      }
    },
    [data.nodes, data.sealedThreadIds, locale, navigate, projectId, threadId],
  );

  useEffect(() => {
    if (livePlayback === null) {
      if (playbackSelectedRef.current !== undefined) {
        navigate.experimental_setTreePlayback(null);
        composer.setInputLock(false);
        composer.setText("");
      }
      playbackSelectedRef.current = undefined;
      playbackComposerRef.current = null;
      return;
    }
    composer.setInputLock(true);
    navigate.experimental_setTreePlayback(
      treePlaybackFrameFromSnapshot(
        livePlayback.snapshot,
        isChatTreeFilmMode() ? livePlayback.tape : undefined,
      ),
    );
    playbackComposerRef.current = livePlayback.snapshot.composerText;
    composer.setText(livePlayback.snapshot.composerText);
    const target = livePlayback.snapshot.selectedNodeId;
    if (target === playbackSelectedRef.current) return;
    playbackSelectedRef.current = target;
    if (target === null) return;
    const node = data.nodes.find((candidate) => candidate.nodeId === target);
    if (node === undefined) return;
    void openNode(node).then(() => {
      const live = playbackKeepAlive.session;
      if (live === null) return;
      composer.setText(live.snapshot.composerText);
    });
  }, [composer, data.nodes, livePlayback, navigate, openNode]);

  useEffect(() => {
    if (data.loading || data.nodes.length === 0) return;
    return installFilmDirector(async (snapshot, tape) => {
      const changed = playbackSelectedRef.current !== snapshot.selectedNodeId;
      playbackSelectedRef.current = snapshot.selectedNodeId;
      setPlayback({
        durationMs: snapshot.durationMs,
        elapsedMs: snapshot.elapsedMs,
        incomingReferenceCount: 0,
        mode: "paused",
        snapshot,
        speed: 1,
        tape,
        treeRootThreadId: data.logicalTreeId ?? threadId,
      });
      if (changed) {
        const node = data.nodes.find(
          (candidate) => candidate.nodeId === snapshot.selectedNodeId,
        );
        if (node) await openNode(node);
      }
    });
  }, [
    data.loading,
    data.nodes,
    data.logicalTreeId,
    setPlayback,
    threadId,
    openNode,
  ]);

  const retrySelection = useCallback(() => {
    if (selectionFailure === null) return;
    const node = data.nodes.find(
      (candidate) => candidate.nodeId === selectionFailure.nodeId,
    );
    if (node !== undefined) void openNode(node);
  }, [data.nodes, openNode, selectionFailure]);

  useEffect(() => {
    if (selectedNodeId !== null) {
      writeStoredTreeSelectedNode(projectId, threadId, selectedNodeId);
    }
  }, [projectId, selectedNodeId, threadId]);

  useEffect(() => {
    if (livePlayback !== null) return;
    if (experimental_selectedConversationNodeId !== undefined) {
      initialSelectionAttemptRef.current = null;
      return;
    }
    if (data.identity !== identity || data.loading || data.nodes.length === 0) {
      return;
    }
    const activeThreadId = experimental_activeConversationThreadId ?? threadId;
    const rememberedNodeId = readStoredTreeSelectedNode(projectId, threadId);
    const rememberedNode =
      rememberedNodeId === null
        ? undefined
        : data.nodes.find((node) => node.nodeId === rememberedNodeId);
    const latestOnActiveThread = data.nodes.reduce<
      TreeNodeMetadata | undefined
    >(
      (latest, node) =>
        node.owningThreadId === activeThreadId &&
        (latest === undefined ||
          node.acceptedEventSeq > latest.acceptedEventSeq)
          ? node
          : latest,
      undefined,
    );
    const initialNode = rememberedNode ?? latestOnActiveThread;
    if (initialNode === undefined) return;
    const attemptKey = `${identity}\u0000${activeThreadId}\u0000${initialNode.nodeId}`;
    if (initialSelectionAttemptRef.current === attemptKey) return;
    initialSelectionAttemptRef.current = attemptKey;
    void openNode(initialNode);
  }, [
    data.identity,
    data.loading,
    data.nodes,
    experimental_activeConversationThreadId,
    experimental_selectedConversationNodeId,
    identity,
    openNode,
    livePlayback,
    threadId,
  ]);

  useEffect(() => {
    autoAdvanceAttemptRef.current = null;
  }, [experimental_selectedConversationNodeId, identity]);

  useEffect(() => {
    if (livePlayback !== null) return;
    if (data.identity !== identity || data.loading) return;

    const previous = nodeSnapshotRef.current;
    const nodeIds = new Set(data.nodes.map((node) => node.nodeId));
    nodeSnapshotRef.current = { identity, nodeIds };

    if (
      experimental_activeConversationThreadId === undefined ||
      experimental_selectedConversationNodeId === undefined
    ) {
      return;
    }
    const selected = data.nodes.find(
      (node) => node.nodeId === experimental_selectedConversationNodeId,
    );
    if (selected === undefined) return;

    const isInitialSnapshot = previous.identity !== identity;
    const newlyAcceptedChild = isInitialSnapshot
      ? undefined
      : data.nodes.find(
          (node) =>
            !previous.nodeIds.has(node.nodeId) &&
            node.nodeKind === "accepted" &&
            node.parentNodeId === selected.nodeId &&
            node.owningThreadId === experimental_activeConversationThreadId,
        );
    const recoveredBranchChild =
      selected.owningThreadId === experimental_activeConversationThreadId
        ? undefined
        : data.nodes.find(
            (node) =>
              node.nodeKind === "accepted" &&
              node.parentNodeId === selected.nodeId &&
              node.owningThreadId === experimental_activeConversationThreadId,
          );
    const acceptedChild = newlyAcceptedChild ?? recoveredBranchChild;
    if (acceptedChild === undefined) return;

    const attemptKey = `${identity}\u0000${selected.nodeId}\u0000${acceptedChild.nodeId}`;
    if (autoAdvanceAttemptRef.current === attemptKey) return;
    autoAdvanceAttemptRef.current = attemptKey;
    void openNode(acceptedChild);
  }, [
    data.identity,
    data.loading,
    data.nodes,
    experimental_activeConversationThreadId,
    experimental_selectedConversationNodeId,
    identity,
    openNode,
    livePlayback,
  ]);

  const canvasItems = visibleTree.map((node) =>
    toTreeCanvasItem({
      activeNodeId: selectedNodeId,
      ancestorFoldNodeId,
      collapsedIds,
      forkOperations: data.forkOperations,
      locale,
      node,
      onAcceptSuggestedLabel: acceptSuggestedLabel,
      onCopyMarkdown: copyPathMarkdown,
      onDelete: deleteNode,
      onExportPathMarkdown:
        localFolderPicker.available || filmMode
          ? exportPathMarkdown
          : undefined,
      onExportMarkdown:
        localFolderPicker.available || filmMode
          ? exportTreeMarkdown
          : undefined,
      onExportNativeConversation:
        localFolderPicker.available || filmMode
          ? exportNativeConversation
          : undefined,
      diagnosticsAvailable: data.diagnosticsAvailable,
      nativeExportProvider: data.nativeExportProvider,
      onFork: forkNode,
      onMoveFocus: moveFocus,
      onOpen: openNode,
      onSaveMetadata: saveMetadata,
      markdownBusy: markdownOperation !== null,
      filmContextMenu,
      switchingNodeId,
      onToggleAncestors: (nodeId) => {
        setAncestorFold((current) =>
          current?.identity === identity && current.nodeId === nodeId
            ? null
            : { identity, nodeId },
        );
      },
      onToggle: (nodeId) => {
        setCollapsedIds((current) => {
          const next = new Set(current);
          if (next.has(nodeId)) next.delete(nodeId);
          else next.add(nodeId);
          return next;
        });
      },
    }),
  );
  const canvasReferences = useMemo<readonly TreeCanvasReference[]>(
    () =>
      data.contextReferences.map((reference) => ({
        disclosureLevel: reference.disclosureLevel,
        id: reference.referenceId,
        origin: reference.origin,
        sourceNodeId: reference.sourceNodeId,
        state: reference.state,
        targetNodeId: reference.consumingNodeId,
      })),
    [data.contextReferences],
  );
  const openReferenceEndpoint = useCallback(
    (nodeId: string) => {
      const node = data.nodes.find((candidate) => candidate.nodeId === nodeId);
      if (node !== undefined) void openNode(node);
    },
    [data.nodes, openNode],
  );

  if (isInitialLoading) {
    return (
      <p
        role="status"
        data-chat-tree-state="loading"
        className="px-2 py-4 text-xs text-muted-foreground"
      >
        {treeMessage(locale, "loadingTree")}
      </p>
    );
  }
  if (!hasTree && requestFailed) {
    return (
      <TreeFailure
        error={data.error}
        locale={locale}
        onRefresh={load}
        state="failed"
      />
    );
  }
  if (!hasTree) {
    return (
      <div className="flex flex-col gap-2 px-2 py-4">
        <p
          role="status"
          data-chat-tree-state="empty"
          className="text-xs text-muted-foreground"
        >
          {treeMessage(locale, "emptyTree")}
        </p>
        {data.truncated ? <TreeTruncation locale={locale} /> : null}
      </div>
    );
  }

  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-2 px-2 py-2"
      data-chat-tree-playback={
        playbackAvailable ? (livePlayback?.mode ?? "idle") : undefined
      }
      data-chat-tree-playback-elapsed={
        livePlayback === null ? undefined : String(livePlayback.elapsedMs)
      }
      data-chat-tree-playback-generating={
        livePlayback?.snapshot.generatingNodeId ?? undefined
      }
      data-chat-tree-playback-stream-len={
        livePlayback === null
          ? undefined
          : String(livePlayback.snapshot.streamedAssistantText.length)
      }
    >
      {filmUsagePanel && filmUsageHost !== null
        ? createPortal(
            <div data-thinkdeepwide-film-footer="">
              <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
                <Icon name="Folder" />
                your_project
                <Icon name="ChevronDown" />
              </span>
              <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
                <Icon name="Laptop" />
                Local
                <Icon name="ChevronDown" />
              </span>
              <SelectedNodeUsageBanner
                locale={locale}
                selectedNodeId={selectedNodeId}
                filmSnapshot={livePlayback?.snapshot}
              />
              <span
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                  marginLeft: "auto",
                }}
              >
                <Icon name="SecurityCheck" />
                Approve for me
                <Icon name="ChevronDown" />
              </span>
            </div>,
            filmUsageHost,
          )
        : null}
      <TreeNotices
        deleteOperations={data.deleteOperations}
        disconnectedThreadCount={disconnectedThreadCount}
        error={data.error}
        locale={locale}
        onRefresh={load}
        onRetryDeleteCleanup={retryDeleteCleanup}
        stale={isStale}
        truncated={data.truncated}
      />
      {data.rewindOperations.map((operation) => (
        <div
          key={operation.operationId}
          role="status"
          className="flex items-center justify-between gap-2 rounded border px-2 py-1.5 text-xs"
        >
          <span>{treeMessage(locale, "pendingRewind")}</span>
          <button
            type="button"
            className="font-medium underline"
            onClick={() => {
              navigate.openThreadPanel({
                actionId: "rewind-response-node",
                params: {
                  action: "rewind",
                  operationId: operation.operationId,
                  recover: true,
                },
              });
            }}
          >
            {treeMessage(locale, "recoverRewind")}
          </button>
        </div>
      ))}
      {viewportSaveFailure !== null ? (
        <div
          role="alert"
          data-chat-tree-viewport-save-error=""
          className="flex items-center justify-between gap-2 rounded border border-destructive/30 bg-destructive/5 px-2 py-1.5 text-xs text-foreground"
        >
          <span>{treeMessage(locale, "viewportSaveFailed")}</span>
          <button
            type="button"
            className="shrink-0 rounded px-1.5 py-0.5 font-medium text-destructive outline-none ring-ring focus-visible:ring-2"
            onClick={retryViewportSave}
          >
            {treeMessage(locale, "retryViewportSave")}
          </button>
        </div>
      ) : null}
      {markdownFeedback !== null ? (
        <MarkdownFeedbackNotice
          feedback={markdownFeedback}
          locale={locale}
          onDismiss={() => setMarkdownFeedback(null)}
        />
      ) : null}
      {selectionFailure !== null ? (
        <TreeSelectionFailureNotice
          error={selectionFailure.error}
          locale={locale}
          nodeId={selectionFailure.nodeId}
          nodeLabel={selectionFailure.nodeLabel}
          onRetry={retrySelection}
        />
      ) : null}
      <TooltipProvider delayDuration={300}>
        <div className="relative flex min-h-0 flex-1">
          <TreeCanvas
            key={data.logicalTreeId ?? threadId}
            referenceVisibilityKey={`${projectId}:${data.logicalTreeId ?? threadId}`}
            ariaLabel={treeMessage(locale, "tree")}
            focusShortcut={focusShortcut}
            focusView={focusView}
            header={{
              onRefresh: load,
              refreshing: data.loading,
              status: playbackAvailable ? (
                <TreePlaybackControls
                  locale={locale}
                  onSetSpeed={setPlaybackSpeed}
                  onStop={stopPlayback}
                  onToggle={togglePlayback}
                  playback={playback}
                  speed={playback?.speed ?? playbackSpeed}
                />
              ) : undefined,
              subtitle: headerSubtitle,
              title:
                experimental_threadTitle ??
                data.treeTitle ??
                treeMessage(locale, "tree"),
            }}
            items={appendPendingBranches(
              canvasItems,
              data.forkOperations,
              data.projections,
              locale,
            )}
            messages={{
              allReferences: treeMessage(locale, "allContextReferences"),
              automaticReference: treeMessage(
                locale,
                "automaticContextReference",
              ),
              disclosureDetail: treeMessage(locale, "contextReferenceDetail"),
              disclosureMetadata: treeMessage(
                locale,
                "contextReferenceMetadata",
              ),
              disclosureResponse: treeMessage(
                locale,
                "contextReferenceResponse",
              ),
              exitFocus: treeMessage(locale, "exitFocus"),
              explicitReference: treeMessage(
                locale,
                "explicitContextReference",
              ),
              fitTree: treeMessage(locale, "fitTree"),
              focusTree: treeMessage(locale, "focusTree"),
              hideReferences: treeMessage(locale, "hideAllContextReferences"),
              hideReferenceLines: treeMessage(locale, "hideReferenceLines"),
              showReferenceLines: treeMessage(locale, "showReferenceLines"),
              refreshTree: treeMessage(locale, "refreshTree"),
              requestedReference: treeMessage(
                locale,
                "contextReferenceRequested",
              ),
              referenceCount: treeMessage(locale, "contextReferences"),
              referenceDetails: treeMessage(locale, "contextReferences"),
              suppliedReference: treeMessage(
                locale,
                "contextReferenceSupplied",
              ),
              resetViewport: treeMessage(locale, "resetViewport"),
              zoomIn: treeMessage(locale, "zoomIn"),
              zoomInput: treeMessage(locale, "zoomInput"),
              zoomOut: treeMessage(locale, "zoomOut"),
              zoomSlider: treeMessage(locale, "zoomSlider"),
              followSelectedNode: treeMessage(locale, "followSelectedNode"),
              keepCurrentView: treeMessage(locale, "keepCurrentView"),
            }}
            followSelectedNode={livePlayback !== null || followSelectedNode}
            initialViewport={data.viewport}
            lockCenterSelected={livePlayback !== null}
            onFollowSelectedNodeChange={(enabled) => {
              setFollowSelectedNodeOverride(enabled);
              void rpc.call("saveFollowSelectedNode", { enabled });
            }}
            onReferenceEndpointNavigate={openReferenceEndpoint}
            onViewportChange={queueViewportSave}
            references={canvasReferences}
            selectedItemId={selectedNodeId}
            visibleReferenceCount={
              livePlayback === null
                ? null
                : livePlayback.snapshot.revealedReferenceCount
            }
            wheelZoomSpeed={treeWheelZoomSpeed}
          />
          {switchingFeedbackVisible ? (
            <div
              role="status"
              aria-live="polite"
              data-chat-tree-state="switching"
              data-chat-tree-node-id={switchingNodeId ?? undefined}
              className="pointer-events-none absolute left-3 top-12 z-40 inline-flex items-center gap-1.5 rounded-md border border-sidebar-border bg-sidebar/90 px-2 py-1 text-2xs font-medium text-sidebar-foreground shadow-sm"
            >
              <Icon
                name="Spinner"
                aria-hidden
                className="size-3 animate-spin motion-reduce:animate-none"
              />
              <span>{treeMessage(locale, "switchingNode")}</span>
            </div>
          ) : null}
        </div>
      </TooltipProvider>
    </div>
  );
}

function TreePlaybackControls({
  locale,
  onSetSpeed,
  onStop,
  onToggle,
  playback,
  speed,
}: {
  locale: TreeLocale;
  onSetSpeed: (speed: number) => void;
  onStop: () => void;
  onToggle: () => void;
  playback: {
    mode: "paused" | "playing";
    speed: number;
  } | null;
  speed: number;
}) {
  const playing = playback?.mode === "playing";
  return (
    <div
      className="flex items-center gap-0.5"
      data-chat-tree-playback-controls=""
    >
      <button
        type="button"
        aria-label={
          playing
            ? treeMessage(locale, "pauseTreePlayback")
            : treeMessage(locale, "playTreePlayback")
        }
        className="inline-flex size-6 shrink-0 items-center justify-center rounded text-sidebar-foreground outline-none ring-sidebar-ring hover:bg-sidebar-accent focus-visible:ring-2"
        onClick={onToggle}
      >
        <Icon
          name={playing ? "Pause" : "Play"}
          aria-hidden
          className="size-3.5"
        />
      </button>
      {playback !== null ? (
        <button
          type="button"
          aria-label={treeMessage(locale, "stopTreePlayback")}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded text-sidebar-foreground outline-none ring-sidebar-ring hover:bg-sidebar-accent focus-visible:ring-2"
          onClick={onStop}
        >
          <Icon name="Square" aria-hidden className="size-3.5" />
        </button>
      ) : null}
      {PLAYBACK_SPEEDS.map((itemSpeed) => (
        <button
          key={itemSpeed}
          type="button"
          aria-label={`${treeMessage(locale, "playbackSpeed")} ${itemSpeed}x`}
          aria-pressed={speed === itemSpeed}
          className={
            speed === itemSpeed
              ? "rounded px-1 py-0.5 text-2xs font-medium text-sidebar-foreground outline-none ring-sidebar-ring hover:bg-sidebar-accent focus-visible:ring-2"
              : "rounded px-1 py-0.5 text-2xs text-muted-foreground outline-none ring-sidebar-ring hover:bg-sidebar-accent focus-visible:ring-2"
          }
          onClick={() => onSetSpeed(itemSpeed)}
        >
          {treeMessage(
            locale,
            itemSpeed === 1
              ? "playbackSpeed1x"
              : itemSpeed === 2
                ? "playbackSpeed2x"
                : itemSpeed === 3
                  ? "playbackSpeed3x"
                  : "playbackSpeed4x",
          )}
        </button>
      ))}
    </div>
  );
}

function MarkdownFeedbackNotice({
  feedback,
  locale,
  onDismiss,
}: {
  feedback: MarkdownFeedback;
  locale: TreeLocale;
  onDismiss: () => void;
}) {
  const failed =
    feedback.state === "copy-failed" ||
    feedback.state === "export-failed" ||
    feedback.state === "native-export-failed";
  const message =
    feedback.state === "copying"
      ? treeMessage(locale, "copyingMarkdown")
      : feedback.state === "copy-succeeded"
        ? treeMessage(locale, "markdownCopied").replace(
            "{node}",
            feedback.nodeLabel,
          )
        : feedback.state === "copy-failed"
          ? treeMessage(locale, "markdownCopyFailed")
          : feedback.state === "exporting"
            ? treeMessage(locale, "exportingMarkdown")
            : feedback.state === "export-succeeded"
              ? treeMessage(locale, "markdownExported")
                  .replace("{count}", String(feedback.fileCount))
                  .replace("{path}", feedback.directoryPath ?? "")
              : feedback.state === "native-exporting"
                ? treeMessage(locale, "exportingNativeConversation")
                : feedback.state === "native-export-succeeded"
                  ? treeMessage(
                      locale,
                      feedback.nativeProviderId === "grok"
                        ? "nativeGrokExported"
                        : "nativeCodexExported",
                    ).replace("{path}", feedback.directoryPath ?? "")
                  : treeMessage(locale, "nativeExportFailed");
  if (
    feedback.state === "export-succeeded" ||
    feedback.state === "native-export-succeeded"
  ) {
    return (
      <AlertDialog
        open
        onOpenChange={(open) => {
          if (!open) onDismiss();
        }}
      >
        <AlertDialogContent data-chat-tree-export-result="">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {treeMessage(locale, "exportCompleted")}
            </AlertDialogTitle>
            <AlertDialogDescription className="break-words">
              {message}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction onClick={onDismiss}>
              {treeMessage(locale, "confirmExport")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    );
  }
  return (
    <div
      role={failed ? "alert" : "status"}
      aria-live="polite"
      data-chat-tree-markdown-state={feedback.state}
      data-chat-tree-node-id={feedback.nodeId}
      className={
        failed
          ? "flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-destructive-text"
          : "flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground"
      }
    >
      <span>{message}</span>
      {feedback.error !== null ? <span>{feedback.error.message}</span> : null}
    </div>
  );
}

function TreeSelectionFailureNotice({
  error,
  locale,
  nodeId,
  nodeLabel,
  onRetry,
}: {
  error: Error;
  locale: TreeLocale;
  nodeId: string;
  nodeLabel: string;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      data-chat-tree-state="selection-failed"
      data-chat-tree-node-id={nodeId}
      className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-destructive-text"
    >
      <span>{treeMessage(locale, "nodeSelectionFailed")}</span>
      <span>{nodeLabel}</span>
      <span>{error.message}</span>
      <button
        type="button"
        onClick={onRetry}
        className="rounded px-1.5 py-0.5 text-xs text-foreground outline-none ring-sidebar-ring hover:bg-sidebar-accent focus-visible:ring-2"
      >
        {treeMessage(locale, "retryTree")}
      </button>
    </div>
  );
}

function TreeNotices({
  deleteOperations,
  disconnectedThreadCount,
  error,
  locale,
  onRefresh,
  onRetryDeleteCleanup,
  stale,
  truncated,
}: {
  deleteOperations: readonly TreeNodeDeleteOperation[];
  disconnectedThreadCount: number;
  locale: TreeLocale;
  onRefresh: () => void;
  onRetryDeleteCleanup: (operationId: string) => Promise<void>;
  error: Error | null;
  stale: boolean;
  truncated: boolean;
}) {
  if (
    disconnectedThreadCount === 0 &&
    deleteOperations.length === 0 &&
    !stale &&
    !truncated
  ) {
    return null;
  }
  return (
    <div className="mb-2 flex flex-col gap-1">
      {disconnectedThreadCount > 0 ? (
        <p
          role="status"
          data-chat-tree-state="disconnected"
          className="text-xs text-warning-text"
        >
          {treeMessage(locale, "treeDisconnected")}
        </p>
      ) : null}
      {stale ? (
        <TreeFailure
          error={error}
          locale={locale}
          onRefresh={onRefresh}
          state="stale"
        />
      ) : null}
      {truncated ? <TreeTruncation locale={locale} /> : null}
      {deleteOperations.map((operation) => (
        <DeleteCleanupNotice
          key={operation.operationId}
          locale={locale}
          operation={operation}
          onRetry={onRetryDeleteCleanup}
        />
      ))}
    </div>
  );
}

function DeleteCleanupNotice({
  locale,
  onRetry,
  operation,
}: {
  locale: TreeLocale;
  onRetry: (operationId: string) => Promise<void>;
  operation: TreeNodeDeleteOperation;
}) {
  const [retrying, setRetrying] = useState(false);
  const [failed, setFailed] = useState(false);
  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    setFailed(false);
    try {
      await onRetry(operation.operationId);
    } catch {
      setFailed(true);
    } finally {
      setRetrying(false);
    }
  };
  return (
    <div
      role="alert"
      data-chat-tree-state="delete-cleanup-failed"
      className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-destructive-text"
    >
      <span>{treeMessage(locale, "deleteCleanupFailed")}</span>
      {failed ? <span>{treeMessage(locale, "deleteNodeFailed")}</span> : null}
      <button
        type="button"
        disabled={retrying}
        onClick={() => void retry()}
        className="rounded px-1.5 py-0.5 text-xs text-foreground outline-none ring-sidebar-ring hover:bg-sidebar-accent focus-visible:ring-2 disabled:opacity-50"
      >
        {treeMessage(locale, retrying ? "deletingNode" : "retryDeleteCleanup")}
      </button>
    </div>
  );
}

function TreeFailure({
  error,
  locale,
  onRefresh,
  state,
}: {
  error: Error | null;
  locale: TreeLocale;
  onRefresh: () => void;
  state: "failed" | "stale";
}) {
  return (
    <div
      role="alert"
      data-chat-tree-state={state}
      className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2 py-2 text-xs text-destructive-text"
    >
      <span>
        {treeMessage(
          locale,
          state === "failed" ? "unavailableTree" : "staleTree",
        )}
      </span>
      {error !== null ? <span>{error.message}</span> : null}
      <button
        type="button"
        onClick={onRefresh}
        className="rounded px-1.5 py-0.5 text-xs text-foreground outline-none ring-sidebar-ring hover:bg-sidebar-accent focus-visible:ring-2"
      >
        {treeMessage(locale, "retryTree")}
      </button>
    </div>
  );
}

function appendPendingBranches(
  items: readonly TreeCanvasItem[],
  operations: readonly TreeForkOperation[],
  projections: readonly TreeThreadProjection[],
  locale: TreeLocale,
): TreeCanvasItem[] {
  return items.map((item) => ({
    ...item,
    children: [
      ...appendPendingBranches(item.children, operations, projections, locale),
      ...operations
        .filter(
          (operation) =>
            operation.parentNodeId === item.id &&
            operation.state !== "uncertain",
        )
        .map((operation) => {
          const failed =
            projections.find(
              (projection) => projection.threadId === operation.childThreadId,
            )?.status === "error";
          return {
            id: `pending-branch:${operation.operationId}`,
            children: [],
            content: (
              <div
                data-tree-pending-branch={operation.operationId}
                role="status"
                className="flex min-h-24 flex-col gap-2 rounded-lg border border-timeline-accent/50 bg-sidebar px-3 py-2 text-sm text-sidebar-foreground"
              >
                <span className="line-clamp-3 break-words">
                  {operation.prompt}
                </span>
                <span
                  className={
                    failed
                      ? "text-xs text-destructive"
                      : "flex items-center gap-1.5 text-xs text-muted-foreground"
                  }
                >
                  {failed ? null : (
                    <Icon
                      name="Spinner"
                      className="size-3 animate-spin"
                      aria-hidden
                    />
                  )}
                  {treeMessage(
                    locale,
                    failed ? "branchFailed" : "creatingBranch",
                  )}
                </span>
              </div>
            ),
          };
        }),
    ],
  }));
}

function TreeTruncation({ locale }: { locale: TreeLocale }) {
  return (
    <p
      role="status"
      data-chat-tree-state="truncated"
      className="text-xs text-warning-text"
    >
      {treeMessage(locale, "truncatedTree")}
    </p>
  );
}

function toTreeCanvasItem({
  activeNodeId,
  ancestorFoldNodeId,
  collapsedIds,
  forkOperations,
  locale,
  diagnosticsAvailable,
  nativeExportProvider,
  node,
  onDelete,
  onCopyMarkdown,
  onExportPathMarkdown,
  onExportMarkdown,
  onExportNativeConversation,
  onMoveFocus,
  onOpen,
  onFork,
  onSaveMetadata,
  markdownBusy,
  filmContextMenu,
  onAcceptSuggestedLabel,
  switchingNodeId,
  onToggleAncestors,
  onToggle,
}: {
  activeNodeId: string | null;
  ancestorFoldNodeId: string | null;
  collapsedIds: ReadonlySet<string>;
  forkOperations: readonly TreeForkOperation[];
  locale: TreeLocale;
  diagnosticsAvailable: boolean;
  nativeExportProvider: NativeExportProvider | null;
  node: TreeNode;
  onCopyMarkdown: (node: TreeNodeMetadata) => Promise<void>;
  onDelete: (nodeId: string) => Promise<void>;
  onExportPathMarkdown: ((node: TreeNodeMetadata) => Promise<void>) | undefined;
  onExportMarkdown: ((node: TreeNodeMetadata) => Promise<void>) | undefined;
  onExportNativeConversation:
    | ((node: TreeNodeMetadata) => Promise<void>)
    | undefined;
  onMoveFocus: (nodeId: string, direction: "next" | "previous") => void;
  onOpen: (node: TreeNodeMetadata) => void;
  onFork: (input: {
    operationId: string;
    parentNodeId: string;
    prompt: string;
    sourceSeqEnd: number | null;
    title: string | null;
  }) => Promise<void>;
  onSaveMetadata: (
    node: Pick<
      TreeNodeMetadata,
      "nodeId" | "label" | "humanLabels" | "conclusion" | "summaryOverride"
    >,
  ) => Promise<void>;
  markdownBusy: boolean;
  filmContextMenu: FilmContextMenuRequest | null;
  switchingNodeId: string | null;
  onToggleAncestors: (nodeId: string) => void;
  onAcceptSuggestedLabel: (
    input: Pick<TreeNodeMetadata, "nodeId"> & { label: string },
  ) => Promise<void>;
  onToggle: (nodeId: string) => void;
}): TreeCanvasItem {
  const expanded = !collapsedIds.has(node.metadata.nodeId);
  return {
    children: expanded
      ? node.children.map((child) =>
          toTreeCanvasItem({
            activeNodeId,
            ancestorFoldNodeId,
            collapsedIds,
            forkOperations,
            locale,
            diagnosticsAvailable,
            nativeExportProvider,
            node: child,
            onAcceptSuggestedLabel,
            onCopyMarkdown,
            onDelete,
            onExportPathMarkdown,
            onExportMarkdown,
            onExportNativeConversation,
            onFork,
            onMoveFocus,
            onOpen,
            onSaveMetadata,
            markdownBusy,
            filmContextMenu,
            switchingNodeId,
            onToggleAncestors,
            onToggle,
          }),
        )
      : [],
    content: (
      <TreeNodeCard
        ancestorsExpanded={node.metadata.nodeId !== ancestorFoldNodeId}
        expanded={expanded}
        locale={locale}
        diagnosticsAvailable={diagnosticsAvailable}
        nativeExportProvider={nativeExportProvider}
        node={node}
        recoverableFork={forkOperations.find(
          (operation) =>
            operation.state === "uncertain" &&
            operation.parentNodeId === node.metadata.nodeId,
        )}
        selected={node.metadata.nodeId === activeNodeId}
        markdownBusy={markdownBusy}
        switching={node.metadata.nodeId === switchingNodeId}
        onMoveFocus={(direction) =>
          onMoveFocus(node.metadata.nodeId, direction)
        }
        onOpen={() => onOpen(node.metadata)}
        onCopyMarkdown={() => onCopyMarkdown(node.metadata)}
        onDelete={() => onDelete(node.metadata.nodeId)}
        onExportPathMarkdown={
          onExportPathMarkdown === undefined
            ? undefined
            : () => onExportPathMarkdown(node.metadata)
        }
        onExportMarkdown={
          onExportMarkdown === undefined
            ? undefined
            : () => onExportMarkdown(node.metadata)
        }
        onExportNativeConversation={
          onExportNativeConversation === undefined ||
          node.metadata.terminalStatus !== "completed" ||
          nativeExportProvider === null
            ? undefined
            : () => onExportNativeConversation(node.metadata)
        }
        onFork={onFork}
        onSaveMetadata={onSaveMetadata}
        onAcceptSuggestedLabel={onAcceptSuggestedLabel}
        filmContextMenu={filmContextMenu}
        onToggleAncestors={() => onToggleAncestors(node.metadata.nodeId)}
        onToggleExpanded={() => onToggle(node.metadata.nodeId)}
      />
    ),
    id: node.metadata.nodeId,
  };
}
