import type { NativeExportProvider } from "./native-export-contract.js";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@bb/shared-ui/alert-dialog";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@bb/shared-ui/context-menu";
import { Icon } from "@bb/shared-ui/icon";
import { cn } from "@bb/shared-ui/lib/utils";
import { Popover, PopoverAnchor } from "@bb/shared-ui/popover";
import { TokenValue } from "@bb/shared-ui/token-value";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@bb/shared-ui/tooltip";
import { TreeNodeMetadataEditor } from "./TreeNodeMetadataEditor.js";
import { TreeNodeDiagnostics } from "./TreeNodeDiagnostics.js";
import { treeMessage, type TreeLocale } from "./i18n.js";
import type { TreeForkOperation, TreeNodeMetadata } from "./rpc.js";
import {
  effectiveNodeSummary,
  runtimeStateOf,
  runtimeStartedAtOf,
  usageForNode,
  type TreeNode,
  type TreeUsage,
} from "./tree-model.js";
import {
  buildTreeNodeDiagnostic,
  compactNodeHelperTokenTotal,
} from "./tree-diagnostics.js";
import {
  isChatTreeFilmMode,
  type FilmContextMenuRequest,
} from "./film-director.js";

/**
 * The canvas measures this component directly. Keep its visual hierarchy
 * fixed: changing selected, hover, focus, diagnostics, editing, or branching
 * must never add rows to the measured card.
 */
export function TreeNodeCard({
  ancestorsExpanded,
  expanded,
  locale,
  diagnosticsAvailable = false,
  nativeExportProvider = null,
  node,
  onDelete,
  onCopyMarkdown,
  onExportPathMarkdown,
  onExportMarkdown,
  onExportNativeConversation,
  onMoveFocus,
  onOpen,
  onFork,
  onAcceptSuggestedLabel,
  onSaveMetadata,
  onToggleAncestors,
  onToggleExpanded,
  recoverableFork,
  selected,
  markdownBusy = false,
  switching = false,
  filmContextMenu = null,
}: {
  ancestorsExpanded: boolean;
  expanded: boolean;
  locale: TreeLocale;
  diagnosticsAvailable?: boolean;
  nativeExportProvider?: NativeExportProvider | null;
  node: TreeNode;
  onCopyMarkdown?: () => Promise<void>;
  onExportPathMarkdown?: () => Promise<void>;
  onDelete: () => Promise<void>;
  onExportMarkdown?: () => Promise<void>;
  onExportNativeConversation?: () => Promise<void>;
  onMoveFocus: (direction: "next" | "previous") => void;
  onOpen: () => void;
  onFork: (input: {
    operationId: string;
    parentNodeId: string;
    prompt: string;
    sourceSeqEnd: number | null;
    title: string | null;
  }) => Promise<void>;
  onAcceptSuggestedLabel: (
    input: Pick<TreeNodeMetadata, "nodeId"> & { label: string },
  ) => Promise<void>;
  onSaveMetadata: (
    input: Pick<
      TreeNodeMetadata,
      "nodeId" | "label" | "humanLabels" | "conclusion" | "summaryOverride"
    >,
  ) => Promise<void>;
  onToggleAncestors: () => void;
  onToggleExpanded: () => void;
  recoverableFork: TreeForkOperation | undefined;
  selected: boolean;
  markdownBusy?: boolean;
  switching?: boolean;
  filmContextMenu?: FilmContextMenuRequest | null;
}) {
  const [editing, setEditing] = useState(false);
  const [forking, setForking] = useState(false);
  const [forkError, setForkError] = useState(false);
  const [dismissedRecoveryId, setDismissedRecoveryId] = useState<string | null>(
    null,
  );
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [contextMenuOpen, setContextMenuOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(false);
  const [usageDetailsOpen, setUsageDetailsOpen] = useState(false);
  const [disclosureHovered, setDisclosureHovered] = useState(false);
  const [disclosureFocused, setDisclosureFocused] = useState(false);
  const disclosureId = useId();
  const cardRef = useRef<HTMLDivElement>(null);
  const treeItemRef = useRef<HTMLAnchorElement>(null);
  const pointerFocusRef = useRef(false);
  const contextMenuActionRef = useRef(false);
  const filmContextMenuKeyRef = useRef<string | null>(null);
  const film = isChatTreeFilmMode();

  useEffect(() => {
    if (!film) return;
    if (filmContextMenu?.nodeId !== node.metadata.nodeId) {
      filmContextMenuKeyRef.current = null;
      setContextMenuOpen(false);
      return;
    }
    const key = `${filmContextMenu.nodeId}:${filmContextMenu.item ?? ""}`;
    if (filmContextMenuKeyRef.current === key) return;
    filmContextMenuKeyRef.current = key;
    const target = treeItemRef.current ?? cardRef.current;
    if (target === null) return;
    const bounds = target.getBoundingClientRect();
    target.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: bounds.left + bounds.width / 2,
        clientY: bounds.top + bounds.height / 2,
      }),
    );
    setContextMenuOpen(true);
    if (filmContextMenu.item !== null) {
      requestAnimationFrame(() => {
        document
          .querySelector<HTMLElement>(
            `[data-film-menu-item="${filmContextMenu.item}"]`,
          )
          ?.focus({ preventScroll: true });
      });
    }
  }, [film, filmContextMenu, node.metadata.nodeId]);

  const effectiveSummary = effectiveNodeSummary(node.metadata);
  const generatedSummary =
    node.metadata.finalSummary ??
    node.metadata.quickSummary ??
    node.metadata.summaryFallback;
  const summary =
    effectiveSummary.value ??
    node.metadata.label ??
    `${treeMessage(locale, "turn")} ${node.metadata.acceptedEventSeq}`;
  const runtime = runtimeStateOf(node);
  const runtimeStartedAt = runtimeStartedAtOf(node);
  const usage = usageForNode(node);
  const diagnostic = buildTreeNodeDiagnostic({
    node: node.metadata,
    projection: node.projection,
    turnUsage: node.turnUsage,
  });
  const hasChildren = node.children.length > 0;
  const hasParent = node.metadata.parentNodeId !== null;
  const canDelete = node.metadata.parentNodeId !== null;
  const disclosureVisible = disclosureHovered || disclosureFocused;
  const metadataLane = useMemo(() => {
    const legacyLabel = node.metadata.label?.trim();
    return {
      hasNote: Boolean(node.metadata.conclusion?.trim()),
      labels:
        node.metadata.humanLabels.length > 0
          ? node.metadata.humanLabels
          : legacyLabel
            ? [legacyLabel]
            : [],
    };
  }, [
    node.metadata.conclusion,
    node.metadata.humanLabels,
    node.metadata.label,
  ]);
  const hasLabelLane = metadataLane.labels.length > 0;

  const showDisclosure = () => {
    setDisclosureHovered(true);
  };

  const hideDisclosure = () => setDisclosureHovered(false);

  const handleDisclosureBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setDisclosureFocused(false);
    }
  };

  const recoverSend = async () => {
    if (forking || recoverableFork === undefined) return;
    setForking(true);
    setForkError(false);
    try {
      await onFork({
        operationId: recoverableFork.operationId,
        parentNodeId: node.metadata.nodeId,
        prompt: recoverableFork.prompt,
        sourceSeqEnd: recoverableFork.sourceSeqEnd,
        title: recoverableFork.title,
      });
      setDismissedRecoveryId(recoverableFork.operationId);
    } catch {
      setForkError(true);
    } finally {
      setForking(false);
    }
  };

  const deleteNode = async () => {
    if (deleting) return;
    setDeleting(true);
    setDeleteError(false);
    try {
      await onDelete();
      setDeleteDialogOpen(false);
    } catch {
      setDeleteError(true);
    } finally {
      setDeleting(false);
    }
  };

  const handleTreeKeyDown = (event: KeyboardEvent<HTMLAnchorElement>) => {
    switch (event.key) {
      case " ":
        event.preventDefault();
        onOpen();
        break;
      case "Enter":
      case "F2":
        event.preventDefault();
        setEditing(true);
        break;
      case "ContextMenu":
        event.preventDefault();
        setContextMenuOpen(true);
        break;
      case "F10":
        if (event.shiftKey) {
          event.preventDefault();
          setContextMenuOpen(true);
        }
        break;
      case "ArrowDown":
        event.preventDefault();
        onMoveFocus("next");
        break;
      case "ArrowUp":
        event.preventDefault();
        onMoveFocus("previous");
        break;
      case "ArrowRight":
        if (hasChildren && !expanded) {
          event.preventDefault();
          onToggleExpanded();
        }
        break;
      case "ArrowLeft":
        if (hasChildren && expanded) {
          event.preventDefault();
          onToggleExpanded();
        }
        break;
    }
  };

  return (
    <>
      <Popover open={editing} onOpenChange={setEditing}>
        <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
          <ContextMenu
            open={contextMenuOpen}
            onOpenChange={(open) => {
              setContextMenuOpen(open);
              if (open) hideDisclosure();
            }}
          >
            <ContextMenuTrigger asChild>
              <PopoverAnchor asChild>
                <div
                  ref={cardRef}
                  className={cn(
                    "group/tree-node relative flex h-[170px] w-[230px] shrink-0 flex-col overflow-visible rounded-xl border border-border bg-card px-[14px] py-[13px] text-left text-xs shadow-[0_0_0_1px_color-mix(in_oklab,var(--ink)_2%,transparent),0_4px_12px_color-mix(in_oklab,var(--ink)_7%,transparent)] transition-[border-color,background-color] duration-150 motion-reduce:transition-none has-[:focus-visible]:rounded-xl has-[:focus-visible]:[outline-style:solid] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-[7px] has-[:focus-visible]:outline-muted-foreground/70",
                    selected
                      ? "z-10 border-timeline-accent shadow-[inset_0_0_0_1px_var(--timeline-accent),0_8px_24px_color-mix(in_oklab,var(--timeline-accent)_13%,transparent)] ring-2 ring-timeline-accent/70 ring-offset-[3px] ring-offset-sidebar"
                      : switching
                        ? "z-[1] border-timeline-accent/65 bg-timeline-accent/5"
                        : "hover:z-[100] hover:border-timeline-accent/60 hover:bg-[color-mix(in_oklch,var(--timeline-accent)_6%,var(--canvas))] hover:shadow-[0_0_0_1px_color-mix(in_oklab,var(--timeline-accent)_12%,transparent),0_7px_18px_color-mix(in_oklab,var(--ink)_14%,transparent)] focus-within:z-[100]",
                  )}
                  data-chat-tree-node-id={node.metadata.nodeId}
                  data-chat-tree-thread-id={node.metadata.owningThreadId}
                  data-chat-tree-node=""
                  data-summary-source={effectiveSummary.source}
                  data-tree-node-status={runtime}
                  data-tree-node-switching={switching ? "true" : undefined}
                  onBlurCapture={handleDisclosureBlur}
                  onFocusCapture={() => {
                    if (!pointerFocusRef.current) {
                      setDisclosureFocused(true);
                    }
                  }}
                  onMouseEnter={showDisclosure}
                  onMouseLeave={hideDisclosure}
                  onPointerDownCapture={() => {
                    pointerFocusRef.current = true;
                    setDisclosureFocused(false);
                  }}
                  onPointerUpCapture={() => {
                    pointerFocusRef.current = false;
                  }}
                  onPointerCancelCapture={() => {
                    pointerFocusRef.current = false;
                  }}
                >
                  <a
                    ref={treeItemRef}
                    href="#"
                    role="treeitem"
                    tabIndex={0}
                    aria-level={node.depth}
                    aria-selected={selected}
                    aria-busy={switching || undefined}
                    aria-describedby={
                      disclosureVisible ? disclosureId : undefined
                    }
                    {...(hasChildren ? { "aria-expanded": expanded } : {})}
                    aria-label={summary}
                    onClick={(event) => {
                      event.preventDefault();
                      if (event.detail > 1) return;
                      onOpen();
                    }}
                    onKeyDown={handleTreeKeyDown}
                    className={cn(
                      "grid min-h-0 flex-1 gap-1 rounded-lg outline-none",
                      hasLabelLane
                        ? "grid-rows-[16px_22px_minmax(0,1fr)_35px]"
                        : "grid-rows-[16px_minmax(0,1fr)_35px]",
                    )}
                  >
                    <CardHeader
                      hasNote={metadataLane.hasNote}
                      hideStatusLabel={runtime === "idle"}
                      locale={locale}
                      node={node}
                      runtime={runtime}
                      runtimeStartedAt={runtimeStartedAt}
                    />
                    {hasLabelLane ? (
                      <LabelLane labels={metadataLane.labels} locale={locale} />
                    ) : null}
                    <p
                      className={cn(
                        "min-w-0 self-center overflow-hidden text-sm font-semibold leading-5 tracking-[-0.01em] text-foreground [display:-webkit-box] [-webkit-box-orient:vertical]",
                        hasLabelLane
                          ? "[-webkit-line-clamp:2]"
                          : "[-webkit-line-clamp:3]",
                      )}
                      data-tree-node-summary=""
                    >
                      {summary}
                    </p>
                    <MetricRow locale={locale} node={node} usage={usage} />
                  </a>
                  {hasParent ? (
                    <TreeFoldToggle
                      direction="ancestors"
                      expanded={ancestorsExpanded}
                      locale={locale}
                      onToggle={onToggleAncestors}
                    />
                  ) : null}
                  {hasChildren ? (
                    <TreeFoldToggle
                      direction="descendants"
                      expanded={expanded}
                      locale={locale}
                      onToggle={onToggleExpanded}
                    />
                  ) : null}
                  <NodeDisclosurePopover
                    anchorRef={cardRef}
                    id={disclosureId}
                    locale={locale}
                    metadata={node.metadata}
                    summary={summary}
                    visible={disclosureVisible}
                  />
                </div>
              </PopoverAnchor>
            </ContextMenuTrigger>
            <ContextMenuContent
              aria-label={treeMessage(locale, "editNode")}
              disableAnimation
              onCloseAutoFocus={(event) => {
                if (!contextMenuActionRef.current) return;
                event.preventDefault();
                contextMenuActionRef.current = false;
              }}
            >
              <ContextMenuItem
                onSelect={() => {
                  contextMenuActionRef.current = true;
                  setEditing(true);
                }}
              >
                {treeMessage(locale, "editMenuItem")}
              </ContextMenuItem>
              {recoverableFork !== undefined ? (
                <ContextMenuItem
                  onSelect={() => {
                    contextMenuActionRef.current = true;
                    setRecoveryOpen(true);
                  }}
                >
                  {treeMessage(locale, "retryBranch")}
                </ContextMenuItem>
              ) : null}
              {diagnosticsAvailable ? (
                <ContextMenuItem
                  onSelect={() => {
                    contextMenuActionRef.current = true;
                    setUsageDetailsOpen(true);
                  }}
                >
                  {treeMessage(locale, "usageDetails")}
                </ContextMenuItem>
              ) : null}
              {onCopyMarkdown !== undefined ? (
                <ContextMenuItem
                  disabled={markdownBusy}
                  onSelect={() => {
                    contextMenuActionRef.current = true;
                    void onCopyMarkdown();
                  }}
                >
                  {treeMessage(
                    locale,
                    markdownBusy ? "copyingMarkdown" : "copyPathMarkdown",
                  )}
                </ContextMenuItem>
              ) : null}
              {film ? (
                <>
                  {onExportPathMarkdown !== undefined ? (
                    <ContextMenuItem
                      data-film-menu-item="path-file"
                      disabled={markdownBusy}
                      onSelect={() => {
                        contextMenuActionRef.current = true;
                        void onExportPathMarkdown();
                      }}
                    >
                      {treeMessage(locale, "exportPathMarkdown")}
                    </ContextMenuItem>
                  ) : null}
                  {onExportNativeConversation !== undefined ? (
                    <ContextMenuItem
                      data-film-menu-item="path-codex"
                      disabled={markdownBusy}
                      onSelect={() => {
                        contextMenuActionRef.current = true;
                        void onExportNativeConversation();
                      }}
                    >
                      {treeMessage(
                        locale,
                        nativeExportProvider === "grok"
                          ? "exportNativeGrok"
                          : "exportNativeCodex",
                      )}
                    </ContextMenuItem>
                  ) : null}
                  {onExportMarkdown !== undefined ? (
                    <ContextMenuItem
                      data-film-menu-item="tree-file"
                      disabled={markdownBusy}
                      onSelect={() => {
                        contextMenuActionRef.current = true;
                        void onExportMarkdown();
                      }}
                    >
                      {treeMessage(locale, "exportTreeMarkdown")}
                    </ContextMenuItem>
                  ) : null}
                </>
              ) : onExportPathMarkdown !== undefined ||
                onExportMarkdown !== undefined ||
                onExportNativeConversation !== undefined ? (
                <ContextMenuSub>
                  <ContextMenuSubTrigger disabled={markdownBusy}>
                    {treeMessage(locale, "exportConversation")}
                  </ContextMenuSubTrigger>
                  <ContextMenuSubContent className="min-w-52">
                    {onExportPathMarkdown !== undefined ? (
                      <ContextMenuItem
                        disabled={markdownBusy}
                        onSelect={() => {
                          contextMenuActionRef.current = true;
                          void onExportPathMarkdown();
                        }}
                      >
                        {treeMessage(
                          locale,
                          markdownBusy
                            ? "exportingMarkdown"
                            : "exportPathMarkdown",
                        )}
                      </ContextMenuItem>
                    ) : null}
                    {onExportMarkdown !== undefined ? (
                      <ContextMenuItem
                        disabled={markdownBusy}
                        onSelect={() => {
                          contextMenuActionRef.current = true;
                          void onExportMarkdown();
                        }}
                      >
                        {treeMessage(
                          locale,
                          markdownBusy
                            ? "exportingMarkdown"
                            : "exportTreeMarkdown",
                        )}
                      </ContextMenuItem>
                    ) : null}
                    {onExportNativeConversation !== undefined ? (
                      <ContextMenuItem
                        disabled={markdownBusy}
                        onSelect={() => {
                          contextMenuActionRef.current = true;
                          void onExportNativeConversation();
                        }}
                      >
                        {treeMessage(
                          locale,
                          markdownBusy
                            ? "exportingNativeConversation"
                            : nativeExportProvider === "grok"
                              ? "exportNativeGrok"
                              : "exportNativeCodex",
                        )}
                      </ContextMenuItem>
                    ) : null}
                  </ContextMenuSubContent>
                </ContextMenuSub>
              ) : null}
              {canDelete ? (
                <ContextMenuItem
                  className="text-destructive focus:bg-destructive/15 focus:text-destructive data-[last-hovered]:bg-destructive/15 data-[last-hovered]:text-destructive"
                  onSelect={() => {
                    contextMenuActionRef.current = true;
                    setDeleteError(false);
                    setDeleteDialogOpen(true);
                  }}
                >
                  {treeMessage(locale, "deleteMenuItem")}
                </ContextMenuItem>
              ) : null}
            </ContextMenuContent>
          </ContextMenu>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {treeMessage(locale, "confirmDeleteNode")}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {treeMessage(locale, "deleteNodeScope").replace(
                  "{label}",
                  () => node.metadata.label ?? summary,
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {deleteError ? (
              <p role="alert" className="text-sm text-destructive">
                {treeMessage(locale, "deleteNodeFailed")}
              </p>
            ) : null}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleting}>
                {treeMessage(locale, "cancel")}
              </AlertDialogCancel>
              <AlertDialogAction
                disabled={deleting}
                onClick={(event) => {
                  event.preventDefault();
                  void deleteNode();
                }}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              >
                {treeMessage(locale, deleting ? "deletingNode" : "deleteNode")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <TreeNodeMetadataEditor
          generatedSummary={generatedSummary}
          locale={locale}
          metadata={node.metadata}
          onAcceptSuggestedLabel={onAcceptSuggestedLabel}
          onOpenChange={setEditing}
          onSaveMetadata={onSaveMetadata}
          open={editing}
          returnFocusRef={treeItemRef}
          suggestedLabels={node.metadata.suggestedLabels}
        />
        <AlertDialog
          open={
            recoveryOpen &&
            recoverableFork !== undefined &&
            dismissedRecoveryId !== recoverableFork.operationId
          }
          onOpenChange={(open) => {
            setRecoveryOpen(open);
            if (!open && !forking && recoverableFork !== undefined)
              setDismissedRecoveryId(recoverableFork.operationId);
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {treeMessage(locale, "recoverBranchSend")}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {treeMessage(locale, "branchFailed")}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap text-sm">
              {recoverableFork?.prompt}
            </pre>
            {forkError ? (
              <p role="alert" className="text-sm text-destructive-text">
                {treeMessage(locale, "branchFailed")}
              </p>
            ) : null}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={forking}>
                {treeMessage(locale, "cancel")}
              </AlertDialogCancel>
              <AlertDialogAction
                disabled={forking}
                onClick={(event) => {
                  event.preventDefault();
                  void recoverSend();
                }}
              >
                {treeMessage(locale, "retryBranch")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <AlertDialog
          open={diagnosticsAvailable && usageDetailsOpen}
          onOpenChange={setUsageDetailsOpen}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {treeMessage(locale, "usageDetails")}
              </AlertDialogTitle>
            </AlertDialogHeader>
            <TreeNodeDiagnostics diagnostic={diagnostic} locale={locale} />
          </AlertDialogContent>
        </AlertDialog>
      </Popover>
    </>
  );
}

function NodeDisclosurePopover({
  anchorRef,
  id,
  locale,
  metadata,
  summary,
  visible,
}: {
  anchorRef: RefObject<HTMLDivElement | null>;
  id: string;
  locale: TreeLocale;
  metadata: TreeNodeMetadata;
  summary: string;
  visible: boolean;
}) {
  const [position, setPosition] = useState<{
    arrowLeft: number;
    left: number;
    top: number;
  } | null>(null);

  useLayoutEffect(() => {
    if (!visible) {
      setPosition(null);
      return;
    }
    let frameId: number | null = null;
    const update = () => {
      const rect = anchorRef.current?.getBoundingClientRect();
      if (rect === undefined) return;
      const anchorCenter = rect.left + rect.width / 2;
      const halfWidth = 140;
      const viewportMargin = 12;
      const left = Math.min(
        Math.max(anchorCenter, halfWidth + viewportMargin),
        window.innerWidth - halfWidth - viewportMargin,
      );
      const next = {
        arrowLeft: Math.min(Math.max(18, halfWidth + anchorCenter - left), 262),
        left,
        top: rect.top - 12,
      };
      setPosition((current) =>
        current?.arrowLeft === next.arrowLeft &&
        current.left === next.left &&
        current.top === next.top
          ? current
          : next,
      );
      frameId = window.requestAnimationFrame(update);
    };
    update();
    return () => {
      if (frameId !== null) window.cancelAnimationFrame(frameId);
    };
  }, [anchorRef, visible]);

  if (!visible || position === null || typeof document === "undefined") {
    return null;
  }

  const pluginRoot = anchorRef.current?.closest<HTMLElement>(
    "[data-bb-plugin-root]",
  );
  const pluginId = pluginRoot?.getAttribute("data-bb-plugin") ?? undefined;

  return createPortal(
    <div
      data-bb-plugin={pluginId}
      data-bb-plugin-root=""
      data-bb-portaled-overlay=""
      data-tree-node-disclosure-portal=""
      className="pointer-events-none"
      style={{
        left: position.left,
        position: "fixed",
        top: position.top,
        transform: "translate(-50%, -100%)",
        transformOrigin: "bottom center",
        zIndex: 101,
      }}
    >
      <div
        className="relative box-border w-[280px] select-text rounded-[9px] border border-[color:color-mix(in_oklab,var(--timeline-accent)_30%,var(--canvas))] bg-[linear-gradient(145deg,color-mix(in_oklab,var(--timeline-accent)_12%,var(--canvas)),color-mix(in_oklab,var(--timeline-accent)_4%,var(--canvas)))] px-[11px] py-2.5 text-sm leading-[1.5] text-foreground shadow-[0_0_0_1px_color-mix(in_oklab,var(--timeline-accent)_8%,transparent),0_14px_30px_-16px_color-mix(in_oklab,var(--timeline-accent)_42%,transparent),0_7px_18px_-12px_color-mix(in_oklab,var(--ink)_28%,transparent)] before:pointer-events-none before:absolute before:inset-x-[22px] before:top-0 before:h-px before:bg-[linear-gradient(90deg,transparent,color-mix(in_oklab,var(--timeline-accent)_62%,transparent),transparent)] before:opacity-70 before:content-['']"
        data-tree-node-disclosure=""
        id={id}
        role="tooltip"
      >
        <NodeDisclosure locale={locale} metadata={metadata} summary={summary} />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-full size-[9px] -translate-x-1/2 -translate-y-1/2 rotate-45 border-b border-r border-[color:color-mix(in_oklab,var(--timeline-accent)_30%,var(--canvas))] bg-[color:color-mix(in_oklab,var(--timeline-accent)_4%,var(--canvas))]"
          style={{ left: position.arrowLeft }}
        />
      </div>
    </div>,
    document.body,
  );
}

function CardHeader({
  hasNote,
  hideStatusLabel,
  locale,
  node,
  runtime,
  runtimeStartedAt,
}: {
  hasNote: boolean;
  hideStatusLabel: boolean;
  locale: TreeLocale;
  node: TreeNode;
  runtime: ReturnType<typeof runtimeStateOf>;
  runtimeStartedAt: number | null;
}) {
  const statusLabel = treeMessage(locale, runtimeStatusMessageKey(runtime));
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-2xs font-medium text-muted-foreground">
      <RuntimeGlyph locale={locale} state={runtime} />
      {hasNote ? (
        <span
          className="grid size-4 shrink-0 place-items-center rounded bg-warning/15 text-warning-text"
          aria-label={treeMessage(locale, "conclusion")}
        >
          <Icon name="MessageSquare" aria-hidden className="size-3" />
        </span>
      ) : null}
      {hideStatusLabel ? null : <span className="truncate">{statusLabel}</span>}
      {typeof node.playbackElapsedMs === "number" ? (
        <PlaybackElapsed durationMs={node.playbackElapsedMs} locale={locale} />
      ) : runtimeStartedAt !== null ? (
        <LiveElapsed locale={locale} startedAt={runtimeStartedAt} />
      ) : (
        <TerminalElapsed
          acceptedAt={node.metadata.acceptedAt}
          completedAt={node.metadata.completedAt}
          locale={locale}
        />
      )}
    </span>
  );
}

function TreeFoldToggle({
  direction,
  expanded,
  locale,
  onToggle,
}: {
  direction: "ancestors" | "descendants";
  expanded: boolean;
  locale: TreeLocale;
  onToggle: () => void;
}) {
  const ancestors = direction === "ancestors";
  const label = treeMessage(
    locale,
    ancestors
      ? expanded
        ? "collapseAncestors"
        : "expandAncestors"
      : expanded
        ? "collapseDescendants"
        : "expandDescendants",
  );
  return (
    <button
      type="button"
      aria-label={label}
      aria-expanded={expanded}
      data-state={expanded ? "expanded" : "collapsed"}
      data-tree-fold-direction={direction}
      {...(ancestors
        ? { "data-tree-ancestor-toggle": "" }
        : { "data-tree-subtree-toggle": "" })}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onToggle();
      }}
      className={cn(
        "absolute left-1/2 z-20 inline-flex size-5 -translate-x-1/2 items-center justify-center rounded-full border outline-none transition-[color,background-color,border-color] duration-150 motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar",
        ancestors ? "top-0 -translate-y-1/2" : "bottom-0 translate-y-1/2",
        expanded
          ? "border-sidebar-border bg-card text-muted-foreground hover:border-timeline-accent hover:text-timeline-accent"
          : "border-timeline-accent bg-timeline-accent text-primary-foreground shadow-[0_2px_7px_color-mix(in_oklab,var(--timeline-accent)_24%,transparent)] hover:bg-timeline-accent/90",
      )}
    >
      <Icon
        name={
          ancestors
            ? expanded
              ? "ChevronDown"
              : "ChevronUp"
            : expanded
              ? "ChevronUp"
              : "ChevronDown"
        }
        aria-hidden
        className="size-3"
      />
    </button>
  );
}

function LabelLane({
  labels,
  locale,
}: {
  labels: readonly string[];
  locale: TreeLocale;
}) {
  const { labelContainerRef, measureRef, visibleCount } =
    useMeasuredLabelLane(labels);
  const visibleLabels = labels.slice(0, visibleCount);
  const remaining = labels.length - visibleLabels.length;
  return (
    <span className="flex min-w-0 items-center" data-tree-node-metadata-lane="">
      <span
        ref={labelContainerRef}
        className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden"
      >
        {visibleLabels.map((label) => (
          <span
            key={label}
            title={label}
            className="min-w-0 shrink truncate rounded-full bg-muted px-1.5 py-0.5 text-2xs font-medium leading-3 text-foreground"
          >
            {label}
          </span>
        ))}
        {remaining > 0 ? (
          <span
            aria-label={`${treeMessage(locale, "humanLabels")}: +${remaining}`}
            className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-2xs leading-3 text-muted-foreground"
          >
            +{remaining}
          </span>
        ) : null}
      </span>
      <span
        ref={measureRef}
        aria-hidden
        className="pointer-events-none absolute -left-[9999px] top-0 flex invisible gap-1 whitespace-nowrap"
      >
        {labels.map((label, index) => (
          <span
            key={`${label}-${index}`}
            data-label={label}
            data-tree-label-measure-index={index}
            className="rounded-full bg-muted px-1.5 py-0.5 text-2xs font-medium leading-3 text-foreground after:content-[attr(data-label)]"
          />
        ))}
        {labels.slice(1).map((_, index) => {
          const count = index + 1;
          return (
            <span
              key={count}
              data-label={`+${count}`}
              data-tree-label-overflow-measure={count}
              className="rounded-full bg-muted px-1.5 py-0.5 text-2xs leading-3 text-muted-foreground after:content-[attr(data-label)]"
            />
          );
        })}
      </span>
    </span>
  );
}

function useMeasuredLabelLane(labels: readonly string[]) {
  const labelContainerRef = useRef<HTMLSpanElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  const [visibleCount, setVisibleCount] = useState(labels.length);
  useLayoutEffect(() => {
    const update = () => {
      const availableWidth =
        labelContainerRef.current?.getBoundingClientRect().width ?? 0;
      const measurements = measureRef.current;
      if (availableWidth <= 0 || measurements === null) {
        setVisibleCount((current) =>
          current === labels.length ? current : labels.length,
        );
        return;
      }

      const chipWidths = Array.from(
        measurements.querySelectorAll<HTMLElement>(
          "[data-tree-label-measure-index]",
        ),
      ).map((element) => element.getBoundingClientRect().width);
      const overflowWidths = new Map(
        Array.from(
          measurements.querySelectorAll<HTMLElement>(
            "[data-tree-label-overflow-measure]",
          ),
        ).map((element) => [
          Number(element.dataset.treeLabelOverflowMeasure),
          element.getBoundingClientRect().width,
        ]),
      );

      if (chipWidths.some((width) => width <= 0)) {
        setVisibleCount((current) =>
          current === labels.length ? current : labels.length,
        );
        return;
      }

      const nextVisibleCount = visibleLabelCount({
        availableWidth,
        chipWidths,
        overflowWidths,
      });
      setVisibleCount((current) =>
        current === nextVisibleCount ? current : nextVisibleCount,
      );
    };

    let frameId: number | null = null;
    const scheduleUpdate = () => {
      if (frameId !== null) return;
      frameId = window.requestAnimationFrame(() => {
        frameId = null;
        update();
      });
    };

    scheduleUpdate();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(scheduleUpdate);
    if (labelContainerRef.current !== null) {
      observer.observe(labelContainerRef.current);
    }
    return () => {
      observer.disconnect();
      if (frameId !== null) window.cancelAnimationFrame(frameId);
    };
  }, [labels]);

  return { labelContainerRef, measureRef, visibleCount };
}

export function visibleLabelCount({
  availableWidth,
  chipWidths,
  overflowWidths,
}: {
  availableWidth: number;
  chipWidths: readonly number[];
  overflowWidths: ReadonlyMap<number, number>;
}): number {
  if (chipWidths.length === 0) return 0;
  const gap = 4;
  for (let count = chipWidths.length; count >= 1; count -= 1) {
    const labelsWidth = chipWidths
      .slice(0, count)
      .reduce((total, width) => total + width, 0);
    const hiddenCount = chipWidths.length - count;
    const overflowWidth =
      hiddenCount === 0 ? 0 : (overflowWidths.get(hiddenCount) ?? 0) + gap;
    const totalWidth =
      labelsWidth + Math.max(0, count - 1) * gap + overflowWidth;
    if (totalWidth <= availableWidth || count === 1) return count;
  }
  return 1;
}

function MetricRow({
  locale,
  node,
  usage,
}: {
  locale: TreeLocale;
  node: TreeNode;
  usage: TreeUsage;
}) {
  const helper = compactNodeHelperTokenTotal(node.metadata);
  return (
    <dl
      className="grid min-w-0 grid-cols-3 gap-1 border-t border-border/90 pt-1.5"
      data-tree-node-metrics=""
    >
      <Metric
        label={treeMessage(locale, "cachedInput")}
        locale={locale}
        state={usage.state}
        value={usage.cachedInputTokens}
        valueLabel={treeMessage(locale, "cachedInputTokens")}
      />
      <Metric
        label={treeMessage(locale, "uncachedInput")}
        locale={locale}
        state={usage.state}
        value={usage.uncachedInputTokens}
        valueLabel={treeMessage(locale, "uncachedInputTokens")}
      />
      <Metric
        label={treeMessage(locale, "aiHelper")}
        locale={locale}
        state={helper === null ? "unavailable" : "available"}
        value={helper}
        valueLabel={treeMessage(locale, "helperTotalTokens")}
      />
    </dl>
  );
}

function Metric({
  label,
  locale,
  state,
  value,
  valueLabel,
}: {
  label: string;
  locale: TreeLocale;
  state: TreeUsage["state"];
  value: number | null;
  valueLabel: string;
}) {
  const unavailableLabel = treeMessage(
    locale,
    state === "running"
      ? "usageRunning"
      : state === "not-eligible"
        ? "usageNotEligible"
        : "usageUnavailable",
  );
  return (
    <div className="min-w-0 overflow-hidden">
      <dt className="truncate text-2xs font-medium leading-3 text-muted-foreground">
        {label}
      </dt>
      <dd
        className={cn(
          "min-w-0 truncate font-mono text-xs font-semibold leading-4 tabular-nums",
          value === null && "text-muted-foreground",
        )}
        title={value === null ? unavailableLabel : undefined}
      >
        {state === "available" && value !== null ? (
          <TokenValue
            className="text-xs font-semibold"
            label={valueLabel}
            locale={locale}
            unit={treeMessage(locale, "tokens")}
            value={value}
          />
        ) : (
          <span aria-label={unavailableLabel}>—</span>
        )}
      </dd>
    </div>
  );
}

function NodeDisclosure({
  locale,
  metadata,
  summary,
}: {
  locale: TreeLocale;
  metadata: TreeNodeMetadata;
  summary: string;
}) {
  return (
    <span className="grid">
      <span className="text-foreground">{summary}</span>
      <span className="mt-2 grid gap-0.5 border-t border-border pt-2">
        <strong className="text-xs font-bold text-warning-text">
          {treeMessage(locale, "conclusion")}
        </strong>
        <span
          className={cn(
            !metadata.conclusion?.trim() && "text-muted-foreground",
          )}
        >
          {metadata.conclusion?.trim() || treeMessage(locale, "noConclusion")}
        </span>
      </span>
    </span>
  );
}

function runtimeStatusMessageKey(
  state: ReturnType<typeof runtimeStateOf>,
):
  | "pendingInteraction"
  | "runtimeRunning"
  | "runtimeError"
  | "runtimeStopped"
  | "runtimeUnread"
  | "runtimeDisconnected"
  | "runtimeUnavailable"
  | "runtimeCompleted" {
  if (state === "pending") return "pendingInteraction";
  if (state === "running") return "runtimeRunning";
  if (state === "error") return "runtimeError";
  if (state === "stopped") return "runtimeStopped";
  if (state === "unread") return "runtimeUnread";
  if (state === "disconnected") return "runtimeDisconnected";
  if (state === "unavailable") return "runtimeUnavailable";
  return "runtimeCompleted";
}

function RuntimeGlyph({
  locale,
  state,
}: {
  locale: TreeLocale;
  state: ReturnType<typeof runtimeStateOf>;
}) {
  return (
    <span
      aria-label={treeMessage(locale, runtimeStatusMessageKey(state))}
      className={cn(
        "grid size-2.5 shrink-0 place-items-center rounded-full",
        state === "running" &&
          "animate-pulse bg-success ring-2 ring-success/20 motion-reduce:animate-none",
        state === "pending" && "bg-warning-text ring-2 ring-warning/20",
        state === "error" && "bg-destructive ring-2 ring-destructive/20",
        state === "stopped" && "bg-muted-foreground/60",
        state === "unread" && "bg-success ring-2 ring-success/20",
        state === "disconnected" && "bg-warning-text ring-2 ring-warning/20",
        state === "unavailable" && "bg-muted-foreground/60",
        state === "idle" && "bg-muted-foreground/60",
      )}
      role="img"
    />
  );
}

function elapsedValue(durationMs: number): {
  dateTime: string;
  text: string;
} {
  const elapsedSeconds = Math.max(0, Math.floor(durationMs / 1_000));
  const hours = Math.floor(elapsedSeconds / 3_600);
  const minutes = Math.floor((elapsedSeconds % 3_600) / 60);
  const seconds = elapsedSeconds % 60;
  return {
    dateTime: `PT${elapsedSeconds}S`,
    text:
      hours > 0
        ? `${hours}:${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`
        : `${minutes}:${seconds.toString().padStart(2, "0")}`,
  };
}

function PlaybackElapsed({
  durationMs,
  locale,
}: {
  durationMs: number;
  locale: TreeLocale;
}) {
  const elapsed = elapsedValue(durationMs);
  return (
    <time
      aria-label={`${treeMessage(locale, "duration")}: ${elapsed.text}`}
      className="ml-auto shrink-0 font-mono text-2xs tabular-nums"
      data-tree-playback-elapsed-ms={durationMs}
      dateTime={elapsed.dateTime}
    >
      {elapsed.text}
    </time>
  );
}

function LiveElapsed({
  locale,
  startedAt,
}: {
  locale: TreeLocale;
  startedAt: number;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const interval = globalThis.setInterval(() => setNow(Date.now()), 1_000);
    return () => globalThis.clearInterval(interval);
  }, []);
  const elapsed = elapsedValue(now - startedAt);
  return (
    <time
      aria-label={`${treeMessage(locale, "duration")}: ${elapsed.text}`}
      className="ml-auto shrink-0 font-mono text-2xs tabular-nums"
      dateTime={elapsed.dateTime}
    >
      {elapsed.text}
    </time>
  );
}

function TerminalElapsed({
  acceptedAt,
  completedAt,
  locale,
}: {
  acceptedAt: number | null;
  completedAt: number | null;
  locale: TreeLocale;
}) {
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const tooltipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelTooltipTimer = () => {
    if (tooltipTimerRef.current === null) return;
    globalThis.clearTimeout(tooltipTimerRef.current);
    tooltipTimerRef.current = null;
  };
  const scheduleTooltip = () => {
    cancelTooltipTimer();
    tooltipTimerRef.current = globalThis.setTimeout(() => {
      tooltipTimerRef.current = null;
      setTooltipOpen(true);
    }, 1_000);
  };
  const closeTooltip = () => {
    cancelTooltipTimer();
    setTooltipOpen(false);
  };
  useEffect(
    () => () => {
      if (tooltipTimerRef.current !== null) {
        globalThis.clearTimeout(tooltipTimerRef.current);
      }
    },
    [],
  );
  if (acceptedAt === null || completedAt === null || completedAt < acceptedAt) {
    return (
      <span
        aria-label={treeMessage(locale, "durationUnavailable")}
        className="ml-auto shrink-0 font-mono text-2xs tabular-nums text-muted-foreground"
      >
        —
      </span>
    );
  }
  const elapsed = elapsedValue(completedAt - acceptedAt);
  const completedDate = new Date(completedAt);
  const completedLabel = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(completedDate);
  return (
    <TooltipProvider>
      <Tooltip open={tooltipOpen}>
        <TooltipTrigger asChild>
          <time
            aria-label={`${treeMessage(locale, "duration")}: ${elapsed.text}. ${treeMessage(locale, "completedAt")}: ${completedLabel}`}
            className="ml-auto shrink-0 rounded-sm font-mono text-2xs tabular-nums text-muted-foreground outline-none ring-sidebar-ring focus-visible:ring-2"
            dateTime={elapsed.dateTime}
            onBlur={closeTooltip}
            onFocus={scheduleTooltip}
            onMouseEnter={scheduleTooltip}
            onMouseLeave={closeTooltip}
            tabIndex={0}
          >
            {elapsed.text}
          </time>
        </TooltipTrigger>
        <TooltipContent className="border border-border bg-popover text-popover-foreground shadow-md">
          {treeMessage(locale, "completedAt")}: {completedLabel}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
