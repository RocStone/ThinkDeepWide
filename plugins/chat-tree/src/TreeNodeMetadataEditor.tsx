import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CompositionEvent,
  type KeyboardEvent,
  type PointerEvent,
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
import { PopoverContent } from "@bb/shared-ui/popover";
import { Icon } from "@bb/shared-ui/icon";
import { useIsCompactViewport } from "@bb/shared-ui/hooks/use-compact-viewport";
import { treeMessage, type TreeLocale } from "./i18n.js";
import type { TreeNodeMetadata } from "./rpc.js";

type MetadataDraft = {
  label: string;
  labelsText: string;
  conclusion: string;
  /**
   * The textarea value. A generated value is shown in the editor, but it is
   * only persisted when the user changes it into an override.
   */
  summaryOverride: string;
  summarySource: "generated" | "user";
};

type SaveMetadataInput = Pick<
  TreeNodeMetadata,
  "nodeId" | "label" | "humanLabels" | "conclusion" | "summaryOverride"
>;

type EditorPosition = { x: number; y: number };

const EDITOR_MARGIN = 16;
const EDITOR_TOP_MARGIN = 58;
const EDITOR_WIDTH = 390;
const EDITOR_FALLBACK_HEIGHT = 560;

function clampEditorPosition(
  position: EditorPosition,
  size: { width: number; height: number },
): EditorPosition {
  const maxX = Math.max(
    EDITOR_MARGIN,
    window.innerWidth - size.width - EDITOR_MARGIN,
  );
  const maxY = Math.max(
    EDITOR_TOP_MARGIN,
    window.innerHeight - size.height - EDITOR_MARGIN,
  );
  return {
    x: Math.min(Math.max(position.x, EDITOR_MARGIN), maxX),
    y: Math.min(Math.max(position.y, EDITOR_TOP_MARGIN), maxY),
  };
}

function editorSize(element: HTMLElement | null) {
  return {
    width:
      element?.offsetWidth || Math.min(EDITOR_WIDTH, window.innerWidth - 32),
    height:
      element?.offsetHeight ||
      Math.min(
        EDITOR_FALLBACK_HEIGHT,
        window.innerHeight - EDITOR_TOP_MARGIN - 16,
      ),
  };
}

function initialEditorPosition(
  trigger: HTMLElement | null,
  editor: HTMLElement | null = null,
): EditorPosition {
  const rect = trigger?.getBoundingClientRect();
  const size = editorSize(editor);
  return clampEditorPosition(
    {
      x: (rect?.right ?? window.innerWidth / 2) - size.width,
      y: (rect?.bottom ?? 100) + 8,
    },
    size,
  );
}

function generatedSummaryText(generatedSummary: string | null): string {
  return generatedSummary?.trim() ? generatedSummary : "";
}

function draftFrom(
  metadata: TreeNodeMetadata,
  generatedSummary: string | null,
): MetadataDraft {
  const summaryOverride = metadata.summaryOverride?.trim()
    ? metadata.summaryOverride
    : "";
  return {
    label: metadata.label ?? "",
    labelsText: metadata.humanLabels.join(", "),
    conclusion: metadata.conclusion ?? "",
    summaryOverride: summaryOverride || generatedSummaryText(generatedSummary),
    summarySource: summaryOverride ? "user" : "generated",
  };
}

function sameDraft(left: MetadataDraft, right: MetadataDraft) {
  return (
    left.label === right.label &&
    left.labelsText === right.labelsText &&
    left.conclusion === right.conclusion &&
    left.summaryOverride === right.summaryOverride &&
    left.summarySource === right.summarySource
  );
}

/**
 * The persisted contract caps human labels at twenty values. The UI accepts
 * either the ASCII or full-width comma the prototype supported, but leaves
 * per-label validation to the existing RPC boundary.
 */
export function normalizedHumanLabels(labelsText: string): string[] {
  return Array.from(
    new Set(
      labelsText
        .split(/[,，]/u)
        .map((value) => value.trim())
        .filter((value) => value.length > 0),
    ),
  ).slice(0, 20);
}

/**
 * A non-modal desktop window and compact-viewport drawer. TreeNodeCard keeps
 * the responsive Popover root, but the desktop surface portals independently
 * so canvas transforms and disclosure stacking cannot move or cover it.
 */
export function TreeNodeMetadataEditor({
  generatedSummary,
  locale,
  metadata,
  onAcceptSuggestedLabel,
  onOpenChange,
  onSaveMetadata,
  open,
  returnFocusRef,
  suggestedLabels,
}: {
  generatedSummary: string | null;
  locale: TreeLocale;
  metadata: TreeNodeMetadata;
  onAcceptSuggestedLabel: (input: {
    nodeId: string;
    label: string;
  }) => Promise<void>;
  onOpenChange: (open: boolean) => void;
  onSaveMetadata: (input: SaveMetadataInput) => Promise<void>;
  open: boolean;
  returnFocusRef: RefObject<HTMLElement | null>;
  suggestedLabels: readonly string[];
}) {
  const isCompactViewport = useIsCompactViewport();
  const [draft, setDraft] = useState(() =>
    draftFrom(metadata, generatedSummary),
  );
  const [saveError, setSaveError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [acceptingSuggestedLabel, setAcceptingSuggestedLabel] = useState<
    string | null
  >(null);
  const [abandonConfirmationOpen, setAbandonConfirmationOpen] = useState(false);
  const [editorPosition, setEditorPosition] = useState<EditorPosition | null>(
    null,
  );
  const initialDraftRef = useRef(draftFrom(metadata, generatedSummary));
  const wasOpenRef = useRef(open);
  const isComposingRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    pointerId: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);
  const summaryInputRef = useRef<HTMLTextAreaElement>(null);
  const generatedPreviewId = useId();
  const saveErrorId = useId();
  const dirty = !sameDraft(draft, initialDraftRef.current);

  useLayoutEffect(() => {
    if (!open || isCompactViewport) return;
    setEditorPosition(
      initialEditorPosition(returnFocusRef.current, editorRef.current),
    );
  }, [isCompactViewport, metadata.nodeId, open, returnFocusRef]);

  useEffect(() => {
    if (!open || isCompactViewport) return;
    const keepVisible = () => {
      setEditorPosition((current) =>
        current === null
          ? initialEditorPosition(returnFocusRef.current, editorRef.current)
          : clampEditorPosition(current, editorSize(editorRef.current)),
      );
    };
    window.addEventListener("resize", keepVisible);
    return () => window.removeEventListener("resize", keepVisible);
  }, [isCompactViewport, open, returnFocusRef]);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      const nextDraft = draftFrom(metadata, generatedSummary);
      initialDraftRef.current = nextDraft;
      setDraft(nextDraft);
      setSaveError(false);
      setSaving(false);
      setSaved(false);
      requestAnimationFrame(() => summaryInputRef.current?.focus());
    }
    if (!open && closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (!open && wasOpenRef.current) {
      // Focus immediately for the user-visible transition, then once more
      // after Radix tears down the responsive Popover root's focus guards.
      returnFocusRef.current?.focus();
      window.setTimeout(() => returnFocusRef.current?.focus(), 0);
    }
    wasOpenRef.current = open;
  }, [generatedSummary, metadata, open, returnFocusRef]);

  useEffect(() => {
    if (!open) return;
    const nextGeneratedSummary = generatedSummaryText(generatedSummary);
    setDraft((current) => {
      // Once the user has typed an override, a later enrichment result must
      // not replace that draft. Generated text remains live until then.
      if (current.summarySource !== "generated") return current;
      if (current.summaryOverride === nextGeneratedSummary) return current;

      if (initialDraftRef.current.summarySource === "generated") {
        // Keep unrelated user edits dirty while moving only the generated
        // summary baseline forward with the server result.
        initialDraftRef.current = {
          ...initialDraftRef.current,
          summaryOverride: nextGeneratedSummary,
        };
      }
      return { ...current, summaryOverride: nextGeneratedSummary };
    });
  }, [generatedSummary, open]);

  const requestClose = () => {
    if (saving || saved) return;
    if (dirty) {
      setAbandonConfirmationOpen(true);
      return;
    }
    onOpenChange(false);
  };

  const handleComposition = (event: CompositionEvent<HTMLElement>) => {
    isComposingRef.current = event.type === "compositionstart";
  };

  const handleEditorKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape" || !open) {
      return;
    }
    if (event.nativeEvent.isComposing || isComposingRef.current) {
      event.stopPropagation();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    requestClose();
  };

  const moveEditor = (position: EditorPosition) => {
    setEditorPosition(
      clampEditorPosition(position, editorSize(editorRef.current)),
    );
  };

  const handleDragStart = (event: PointerEvent<HTMLDivElement>) => {
    if (
      event.button !== 0 ||
      editorPosition === null ||
      (event.target instanceof Element &&
        event.target.closest("button, input, textarea, select, a") !== null)
    ) {
      return;
    }
    dragRef.current = {
      pointerId: event.pointerId,
      offsetX: event.clientX - editorPosition.x,
      offsetY: event.clientY - editorPosition.y,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  };

  const handleDragMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    moveEditor({
      x: event.clientX - drag.offsetX,
      y: event.clientY - drag.offsetY,
    });
  };

  const handleDragEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleDragKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const deltas: Partial<Record<string, EditorPosition>> = {
      ArrowDown: { x: 0, y: 1 },
      ArrowLeft: { x: -1, y: 0 },
      ArrowRight: { x: 1, y: 0 },
      ArrowUp: { x: 0, y: -1 },
    };
    const delta = deltas[event.key];
    if (delta === undefined || editorPosition === null) return;
    event.preventDefault();
    event.stopPropagation();
    const step = event.shiftKey ? 20 : 10;
    moveEditor({
      x: editorPosition.x + delta.x * step,
      y: editorPosition.y + delta.y * step,
    });
  };

  const save = async () => {
    if (saving || saved) return;
    setSaving(true);
    setSaveError(false);
    try {
      await onSaveMetadata({
        nodeId: metadata.nodeId,
        label: draft.label.trim() || null,
        humanLabels: normalizedHumanLabels(draft.labelsText),
        conclusion: draft.conclusion.trim() || null,
        summaryOverride:
          draft.summarySource === "user"
            ? draft.summaryOverride.trim() || null
            : null,
      });
      initialDraftRef.current = draft;
      setSaved(true);
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        onOpenChange(false);
      }, 350);
    } catch {
      // The input values are intentionally not reset. The identical draft can
      // be retried after a validation, disconnect, or rejected-save failure.
      setSaveError(true);
      requestAnimationFrame(() => summaryInputRef.current?.focus());
    } finally {
      setSaving(false);
    }
  };

  const saveOnShortcut = (event: KeyboardEvent<HTMLElement>) => {
    if (
      (event.metaKey || event.ctrlKey) &&
      event.key === "Enter" &&
      !event.nativeEvent.isComposing &&
      !isComposingRef.current
    ) {
      event.preventDefault();
      void save();
    }
  };

  const addSuggestedLabelToDraft = (candidate: string) => {
    setDraft((current) => {
      const labels = normalizedHumanLabels(current.labelsText);
      if (labels.includes(candidate)) return current;
      return { ...current, labelsText: [...labels, candidate].join(", ") };
    });
  };

  const acceptSuggestedLabel = async (candidate: string) => {
    if (acceptingSuggestedLabel !== null || saving || saved) return;
    setAcceptingSuggestedLabel(candidate);
    setSaveError(false);
    try {
      await onAcceptSuggestedLabel({
        nodeId: metadata.nodeId,
        label: candidate,
      });
      // TreeView will also receive the accepted server value. Preserve it in
      // this still-open editor draft so a later metadata save cannot erase it.
      addSuggestedLabelToDraft(candidate);
    } catch {
      // Keep the draft and candidate in place so accepting the same label can
      // be retried after a transient host or validation failure.
      setSaveError(true);
    } finally {
      setAcceptingSuggestedLabel(null);
    }
  };

  const statusMessage = saveError
    ? treeMessage(locale, "saveFailed")
    : saving
      ? treeMessage(locale, "saving")
      : saved
        ? treeMessage(locale, "saved")
        : dirty
          ? treeMessage(locale, "unsavedChanges")
          : treeMessage(locale, "noChanges");
  const pluginRoot = returnFocusRef.current?.closest<HTMLElement>(
    "[data-bb-plugin-root]",
  );
  const pluginId = pluginRoot?.getAttribute("data-bb-plugin") ?? undefined;
  const editorContents = (
    <>
      <div
        aria-label={
          isCompactViewport ? undefined : treeMessage(locale, "moveNodeEditor")
        }
        className={
          isCompactViewport
            ? "flex shrink-0 items-start justify-between gap-3 px-[15px] pt-[15px] pb-3"
            : "flex shrink-0 cursor-move touch-none items-start justify-between gap-3 px-[15px] pt-[15px] pb-3 outline-none ring-inset ring-sidebar-ring focus-visible:ring-2"
        }
        data-tree-node-editor-drag-handle={isCompactViewport ? undefined : ""}
        onKeyDown={isCompactViewport ? undefined : handleDragKeyDown}
        onPointerCancel={isCompactViewport ? undefined : handleDragEnd}
        onPointerDown={isCompactViewport ? undefined : handleDragStart}
        onPointerMove={isCompactViewport ? undefined : handleDragMove}
        onPointerUp={isCompactViewport ? undefined : handleDragEnd}
        role={isCompactViewport ? undefined : "toolbar"}
        tabIndex={isCompactViewport ? undefined : 0}
      >
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {treeMessage(locale, "nodeMetadata")}
          </p>
          <h2 className="mt-1 truncate text-base font-semibold text-foreground">
            {treeMessage(locale, "editNode")}
          </h2>
        </div>
        <button
          aria-label={treeMessage(locale, "cancelEdit")}
          className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground outline-none ring-sidebar-ring hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-2 disabled:opacity-50"
          disabled={saving || saved}
          onClick={requestClose}
          type="button"
        >
          <Icon aria-hidden="true" className="size-4" name="X" />
        </button>
      </div>

      <form
        className="grid min-h-0 gap-[7px] overflow-y-auto px-[15px] pb-[15px]"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <label className="mt-1 grid gap-1 text-xs font-semibold text-muted-foreground">
          <span>{treeMessage(locale, "nodeName")}</span>
          <input
            aria-describedby={saveError ? saveErrorId : undefined}
            maxLength={120}
            onChange={(event) =>
              setDraft((current) => ({ ...current, label: event.target.value }))
            }
            onCompositionEnd={handleComposition}
            onCompositionStart={handleComposition}
            onKeyDown={saveOnShortcut}
            value={draft.label}
            disabled={saving || saved}
            className="h-9 rounded-lg border border-input bg-background px-2.5 text-sm font-normal text-foreground outline-none ring-sidebar-ring focus-visible:ring-2"
          />
        </label>
        <p className="-mt-0.5 text-2xs leading-4 text-muted-foreground">
          {treeMessage(locale, "nodeNameHint")}
        </p>
        <label className="mt-1 grid gap-1 text-xs font-semibold text-muted-foreground">
          <span>{treeMessage(locale, "humanLabels")}</span>
          <input
            aria-describedby={saveError ? saveErrorId : undefined}
            maxLength={1_600}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                labelsText: event.target.value,
              }))
            }
            onCompositionEnd={handleComposition}
            onCompositionStart={handleComposition}
            onKeyDown={saveOnShortcut}
            value={draft.labelsText}
            disabled={saving || saved}
            className="h-9 rounded-lg border border-input bg-background px-2.5 text-sm font-normal text-foreground outline-none ring-sidebar-ring focus-visible:ring-2"
          />
        </label>
        <p className="-mt-0.5 text-2xs leading-4 text-muted-foreground">
          {treeMessage(locale, "labels")}
        </p>

        {suggestedLabels.length > 0 ? (
          <div
            aria-label={treeMessage(locale, "suggestedLabels")}
            className="grid gap-1.5 rounded-lg border border-border bg-surface-recessed px-2.5 py-2"
          >
            <span className="text-2xs font-medium text-muted-foreground">
              {treeMessage(locale, "suggestedLabels")}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {suggestedLabels.map((candidate) => {
                const accepting = acceptingSuggestedLabel === candidate;
                return (
                  <button
                    key={candidate}
                    aria-label={`${treeMessage(locale, "acceptSuggestedLabel")} ${candidate}`}
                    className="inline-flex min-h-7 max-w-full items-center gap-1 rounded-full border border-border bg-background px-2 text-xs text-muted-foreground outline-none ring-sidebar-ring hover:border-primary/40 hover:bg-state-hover hover:text-foreground focus-visible:ring-2 disabled:opacity-60"
                    onClick={() => void acceptSuggestedLabel(candidate)}
                    disabled={
                      saving || saved || acceptingSuggestedLabel !== null
                    }
                    type="button"
                  >
                    <Icon
                      aria-hidden="true"
                      className={
                        accepting
                          ? "size-3 animate-spin motion-reduce:animate-none"
                          : "size-3"
                      }
                      name={accepting ? "Spinner" : "Plus"}
                    />
                    <span className="truncate">{candidate}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        <div className="mt-1 flex items-baseline justify-between gap-3">
          <label
            className="text-xs font-semibold text-muted-foreground"
            htmlFor={generatedPreviewId}
          >
            {treeMessage(locale, "summary")}
          </label>
          {generatedSummaryText(generatedSummary) !== "" ? (
            <span className="group/restore relative inline-flex">
              <button
                aria-describedby={`${generatedPreviewId}-tooltip`}
                className="rounded px-0.5 text-xs text-primary outline-none ring-sidebar-ring hover:underline focus-visible:ring-2"
                onClick={() =>
                  setDraft((current) => ({
                    ...current,
                    summaryOverride: generatedSummaryText(generatedSummary),
                    summarySource: "generated",
                  }))
                }
                disabled={saving || saved}
                type="button"
              >
                {treeMessage(locale, "restoreGeneratedSummary")}
              </button>
              <span
                className="pointer-events-none absolute right-0 bottom-[calc(100%+7px)] z-20 w-[280px] translate-y-1 rounded-lg border border-border bg-popover px-2.5 py-2 text-xs font-normal leading-5 text-muted-foreground opacity-0 shadow-lg transition-[opacity,transform] duration-150 group-hover/restore:translate-y-0 group-hover/restore:opacity-100 group-focus-within/restore:translate-y-0 group-focus-within/restore:opacity-100 motion-reduce:transition-none"
                id={`${generatedPreviewId}-tooltip`}
                role="tooltip"
              >
                {generatedSummaryText(generatedSummary)}
              </span>
            </span>
          ) : null}
        </div>
        <textarea
          ref={summaryInputRef}
          aria-describedby={saveError ? saveErrorId : undefined}
          id={generatedPreviewId}
          maxLength={4_000}
          onChange={(event) =>
            setDraft((current) => {
              const value = event.target.value;
              return {
                ...current,
                summaryOverride: value,
                summarySource:
                  value === generatedSummaryText(generatedSummary)
                    ? "generated"
                    : "user",
              };
            })
          }
          onCompositionEnd={handleComposition}
          onCompositionStart={handleComposition}
          onKeyDown={saveOnShortcut}
          rows={3}
          value={draft.summaryOverride}
          disabled={saving || saved}
          className="min-h-[4.5rem] resize-y rounded-lg border border-input bg-background px-2.5 py-2 text-sm font-normal leading-6 text-foreground outline-none ring-sidebar-ring focus-visible:ring-2"
        />

        <label className="mt-1 grid gap-1 text-xs font-semibold text-muted-foreground">
          <span>{treeMessage(locale, "conclusion")}</span>
          <textarea
            aria-describedby={saveError ? saveErrorId : undefined}
            maxLength={4_000}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                conclusion: event.target.value,
              }))
            }
            onCompositionEnd={handleComposition}
            onCompositionStart={handleComposition}
            onKeyDown={saveOnShortcut}
            rows={4}
            value={draft.conclusion}
            disabled={saving || saved}
            className="min-h-24 resize-y rounded-lg border border-input bg-background px-2.5 py-2 text-sm font-normal leading-6 text-foreground outline-none ring-sidebar-ring focus-visible:ring-2"
          />
        </label>

        <p
          aria-live="polite"
          className={
            saveError
              ? "min-h-5 text-xs text-destructive-text"
              : saved
                ? "min-h-5 text-xs text-success-text"
                : dirty
                  ? "min-h-5 text-xs text-warning-text"
                  : "min-h-5 text-xs text-muted-foreground"
          }
          data-state={
            saveError
              ? "error"
              : saving
                ? "saving"
                : saved
                  ? "saved"
                  : dirty
                    ? "dirty"
                    : "clean"
          }
          id={saveError ? saveErrorId : undefined}
          role={saveError ? "alert" : "status"}
        >
          {statusMessage}
        </p>

        <div className="flex justify-end gap-2 pt-1">
          <button
            className="min-h-8 rounded-lg border border-input px-2.5 text-xs text-muted-foreground outline-none ring-sidebar-ring hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-2 disabled:opacity-50"
            disabled={saving || saved}
            onClick={requestClose}
            type="button"
          >
            {treeMessage(locale, "cancelEdit")}
          </button>
          <button
            className="min-h-8 rounded-lg border border-primary bg-primary px-2.5 text-xs font-medium text-primary-foreground outline-none ring-sidebar-ring hover:bg-primary/90 focus-visible:ring-2 disabled:opacity-50"
            disabled={saving || saved}
            type="submit"
          >
            {treeMessage(locale, saving ? "saving" : "saveNode")}
          </button>
        </div>
      </form>
    </>
  );

  const desktopEditor =
    open && !isCompactViewport && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={editorRef}
            aria-describedby={saveError ? saveErrorId : undefined}
            aria-label={treeMessage(locale, "editNode")}
            aria-modal="false"
            className="fixed flex max-h-[calc(100dvh-74px)] flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-[0_16px_44px_color-mix(in_oklab,var(--ink)_18%,transparent)]"
            data-bb-plugin={pluginId}
            data-bb-plugin-root=""
            data-bb-portaled-overlay=""
            data-state="open"
            data-tree-node-editor=""
            onKeyDownCapture={handleEditorKeyDown}
            role="dialog"
            style={{
              left: editorPosition?.x ?? EDITOR_MARGIN,
              top: editorPosition?.y ?? EDITOR_TOP_MARGIN,
              visibility: editorPosition === null ? "hidden" : "visible",
              width: "min(390px, calc(100vw - 2rem))",
              zIndex: abandonConfirmationOpen ? 40 : 150,
            }}
          >
            {editorContents}
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      {isCompactViewport && open ? (
        <PopoverContent
          aria-describedby={saveError ? saveErrorId : undefined}
          aria-label={treeMessage(locale, "editNode")}
          className="flex max-h-[85dvh] flex-col overflow-hidden bg-popover !p-0"
          data-tree-node-editor=""
          mobileTitle={treeMessage(locale, "editNode")}
          onEscapeKeyDown={(event) => {
            event.preventDefault();
            if (!isComposingRef.current) requestClose();
          }}
          onInteractOutside={(event) => {
            if (!dirty && !saving && !saved) return;
            event.preventDefault();
            if (dirty) setAbandonConfirmationOpen(true);
          }}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            requestAnimationFrame(() => summaryInputRef.current?.focus());
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            returnFocusRef.current?.focus();
          }}
          onKeyDownCapture={handleEditorKeyDown}
        >
          {editorContents}
        </PopoverContent>
      ) : null}
      {desktopEditor}

      {open ? (
        <AlertDialog
          open={abandonConfirmationOpen}
          onOpenChange={setAbandonConfirmationOpen}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {treeMessage(locale, "discardChangesTitle")}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {treeMessage(locale, "discardChangesDescription")}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>
                {treeMessage(locale, "keepEditing")}
              </AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  setAbandonConfirmationOpen(false);
                  onOpenChange(false);
                }}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              >
                {treeMessage(locale, "discardChanges")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
    </>
  );
}
