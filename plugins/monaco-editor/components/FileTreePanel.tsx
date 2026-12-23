import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ancestorsOf,
  buildTree,
  filterTree,
  type FlatEntry,
  type TreeNode,
} from "../lib/file-tree.js";
import { toast } from "sonner";
import {
  clampTreeWidth,
  readStoredTreeWidth,
  storeTreeWidth,
} from "../lib/file-tree-width.js";
import { ContextMenu, type ContextMenuState } from "./ContextMenu.js";
import { cn } from "@bb/shared-ui/lib/utils";

export interface FileTreePanelProps {
  entries: readonly FlatEntry[];
  root: string;
  isLoading: boolean;
  error: string | null;
  truncated: boolean;
  activePath: string;
  background: string | null;
  onOpenFile: (path: string) => void;
  onClose: () => void;
  onRefresh: () => void;
  onCreate: (path: string, kind: "file" | "directory") => Promise<void>;
}

const INDENT_PER_LEVEL_PX = 12;

interface CreatingState {
  kind: "file" | "directory";
  parent: string;
}

export function FileTreePanel({
  background,
  entries,
  root,
  isLoading,
  error,
  truncated,
  activePath,
  onOpenFile,
  onClose,
  onRefresh,
  onCreate,
}: FileTreePanelProps) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const [creating, setCreating] = useState<CreatingState | null>(null);
  const activeRowRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(readStoredTreeWidth);
  const widthRef = useRef(width);
  widthRef.current = width;
  const requestedWidthRef = useRef(width);
  const dragStartWidthRef = useRef<number | null>(null);

  const availableWidth = (): number =>
    panelRef.current?.parentElement?.clientWidth ?? window.innerWidth;

  const applyWidth = (requested: number) => {
    requestedWidthRef.current = requested;
    setWidth(clampTreeWidth(requested, availableWidth()));
  };

  const startResize = () => {
    dragStartWidthRef.current = widthRef.current;
  };

  const resizeBy = (deltaX: number) => {
    applyWidth((dragStartWidthRef.current ?? widthRef.current) - deltaX);
  };

  const commitWidth = () => {
    dragStartWidthRef.current = null;
    storeTreeWidth(widthRef.current);
  };

  useLayoutEffect(() => {
    const parent = panelRef.current?.parentElement;
    if (parent === null || parent === undefined) return;
    const fit = () => {
      const next = clampTreeWidth(
        requestedWidthRef.current,
        parent.clientWidth,
      );
      if (next !== widthRef.current) setWidth(next);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(parent);
    return () => observer.disconnect();
  }, []);

  const startCreate = (parent: string, kind: "file" | "directory") => {
    setCreating({ parent, kind });
    if (parent !== "") {
      setExpanded((current) => new Set([...current, parent]));
    }
  };

  const copyItems = (node: TreeNode) => [
    {
      label: "Copy absolute path",
      onSelect: () =>
        copy(
          root === ""
            ? node.path
            : root.includes("\\")
              ? `${root}\\${node.path.replace(/\//g, "\\")}`
              : `${root}/${node.path}`,
          "Absolute path copied",
        ),
    },
    {
      label: "Copy relative path",
      onSelect: () => copy(node.path, "Relative path copied"),
    },
    {
      label: "Copy filename",
      onSelect: () => copy(node.name, "Filename copied"),
    },
  ];

  const openMenu = (event: React.MouseEvent, node: TreeNode) => {
    event.preventDefault();
    const parent = node.kind === "directory" ? node.path : parentPath(node.path);
    setMenu({
      x: event.clientX,
      y: event.clientY,
      items: [
        {
          label: "New file",
          onSelect: () => startCreate(parent, "file"),
        },
        {
          label: "New folder",
          onSelect: () => startCreate(parent, "directory"),
        },
        ...copyItems(node),
      ],
    });
  };

  const tree = useMemo(() => buildTree(entries), [entries]);
  const filtered = useMemo(() => filterTree(tree, query), [tree, query]);

  useEffect(() => {
    setExpanded((current) => {
      const next = new Set(current);
      for (const ancestor of ancestorsOf(activePath)) next.add(ancestor);
      return next;
    });
  }, [activePath]);

  useEffect(() => {
    activeRowRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [activePath, entries.length]);

  const effectiveExpanded = useMemo(() => {
    if (filtered.expand.size === 0) return expanded;
    return new Set([...expanded, ...filtered.expand]);
  }, [expanded, filtered.expand]);

  const toggle = (path: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  return (
    <div
      ref={panelRef}
      style={{
        width,
        ...(background === null ? {} : { backgroundColor: background }),
      }}
      className={cn(
        "flex h-full min-h-0 shrink-0",
        background === null && "bg-surface-recessed",
      )}
    >
      <ResizeHandle
        onResize={resizeBy}
        onResizeEnd={commitWidth}
        onResizeStart={startResize}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col border-l border-border">
        <div className="flex h-9 shrink-0 items-center gap-0.5 bg-surface-raised px-2">
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.stopPropagation();
              if (query !== "") setQuery("");
              else onClose();
            }}
            placeholder="Filter files…"
            aria-label="Filter files"
            spellCheck={false}
            className={cn(
              "h-6 min-w-0 flex-1 rounded-sm bg-state-hover px-2 text-sm text-foreground",
              "placeholder:text-muted-foreground",
              "focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none",
            )}
          />
          <HeaderButton label="Refresh files" onClick={onRefresh}>
            <RotateIcon />
          </HeaderButton>
          <HeaderButton
            label="New file"
            onClick={() => startCreate("", "file")}
          >
            <NewFileIcon />
          </HeaderButton>
          <HeaderButton
            label="New folder"
            onClick={() => startCreate("", "directory")}
          >
            <NewFolderIcon />
          </HeaderButton>
          <HeaderButton label="Hide files" onClick={onClose}>
            <CloseIcon />
          </HeaderButton>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto pb-1">
          {error !== null ? (
            <Message tone="error">{error}</Message>
          ) : isLoading ? (
            <Message>Loading files…</Message>
          ) : filtered.nodes.length === 0 && creating === null ? (
            <Message>
              {query.trim() === "" ? "No files" : `No files match “${query}”`}
            </Message>
          ) : (
            <>
              {creating?.parent === "" ? (
                <CreateNameRow
                  kind={creating.kind}
                  level={0}
                  onCancel={() => setCreating(null)}
                  onCommit={async (name) => {
                    await onCreate(name, creating.kind);
                    setCreating(null);
                  }}
                />
              ) : null}
              <Rows
                activePath={activePath}
                activeRowRef={activeRowRef}
                creating={creating}
                expanded={effectiveExpanded}
                level={0}
                nodes={filtered.nodes}
                onCancelCreate={() => setCreating(null)}
                onContextMenu={openMenu}
                onCreate={async (path, kind) => {
                  await onCreate(path, kind);
                  setCreating(null);
                }}
                onOpenFile={onOpenFile}
                onStartCreate={startCreate}
                onToggle={toggle}
              />
            </>
          )}
          {truncated && error === null ? (
            <Message>
              Showing the first {entries.length.toLocaleString()} entries; this
              project is larger.
            </Message>
          ) : null}
        </div>
        <ContextMenu state={menu} onClose={() => setMenu(null)} />
      </div>
    </div>
  );
}

function parentPath(path: string): string {
  const separator = path.lastIndexOf("/");
  return separator === -1 ? "" : path.slice(0, separator);
}

function joinPath(parent: string, name: string): string {
  return parent === "" ? name : `${parent}/${name}`;
}

function HeaderButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={cn(
        "flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md",
        "text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground",
        "focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none",
      )}
    >
      {children}
    </button>
  );
}

function ResizeHandle({
  onResize,
  onResizeEnd,
  onResizeStart,
}: {
  onResize: (deltaX: number) => void;
  onResizeEnd: () => void;
  onResizeStart: () => void;
}) {
  const dividerRef = useRef<HTMLDivElement | null>(null);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const target = event.currentTarget;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const divider = dividerRef.current;
    if (divider !== null) divider.dataset.dragging = "true";
    onResizeStart();
    target.setPointerCapture(pointerId);

    const move = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      onResize(moveEvent.clientX - startX);
    };
    const finish = (finishEvent: PointerEvent) => {
      if (finishEvent.pointerId !== pointerId) return;
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", finish);
      target.removeEventListener("pointercancel", finish);
      if (target.hasPointerCapture(pointerId)) {
        target.releasePointerCapture(pointerId);
      }
      if (divider !== null) delete divider.dataset.dragging;
      onResizeEnd();
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", finish);
    target.addEventListener("pointercancel", finish);
  };

  return (
    <div
      ref={dividerRef}
      role="separator"
      aria-label="Resize the file tree"
      aria-orientation="vertical"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") onResize(KEYBOARD_RESIZE_STEP_PX);
        else if (event.key === "ArrowRight") onResize(-KEYBOARD_RESIZE_STEP_PX);
        else return;
        event.preventDefault();
        onResizeEnd();
      }}
      className={cn(
        "relative z-10 w-px shrink-0 cursor-col-resize bg-transparent transition-colors",
        "hover:bg-ring/40 data-[dragging]:bg-ring/40",
        "focus-visible:bg-ring focus-visible:outline-none",
      )}
    >
      <div
        aria-hidden
        onPointerDown={handlePointerDown}
        className="absolute inset-y-0 -left-1.5 w-3 cursor-col-resize touch-none bg-transparent"
      />
    </div>
  );
}

const KEYBOARD_RESIZE_STEP_PX = 24;

function copy(text: string, successMessage: string): void {
  void navigator.clipboard
    .writeText(text)
    .then(() => toast.success(successMessage))
    .catch(() => toast.error("Failed to copy"));
}

function Rows({
  activePath,
  activeRowRef,
  creating,
  expanded,
  level,
  nodes,
  onCancelCreate,
  onContextMenu,
  onCreate,
  onOpenFile,
  onStartCreate,
  onToggle,
}: {
  activePath: string;
  activeRowRef: React.RefObject<HTMLButtonElement | null>;
  creating: CreatingState | null;
  expanded: ReadonlySet<string>;
  level: number;
  nodes: readonly TreeNode[];
  onCancelCreate: () => void;
  onContextMenu: (event: React.MouseEvent, node: TreeNode) => void;
  onCreate: (path: string, kind: "file" | "directory") => Promise<void>;
  onOpenFile: (path: string) => void;
  onStartCreate: (parent: string, kind: "file" | "directory") => void;
  onToggle: (path: string) => void;
}) {
  return (
    <>
      {nodes.map((node) => {
        const isDirectory = node.kind === "directory";
        const isOpen = isDirectory && expanded.has(node.path);
        const isActive = !isDirectory && node.path === activePath;
        return (
          <div key={node.path}>
            <div
              className={cn(
                "group flex h-6 w-full items-center gap-1 pr-1 text-sm",
                "hover:bg-state-hover",
                isActive
                  ? "bg-state-hover font-medium text-file-accent"
                  : "text-foreground",
              )}
              style={{ paddingLeft: 8 + level * INDENT_PER_LEVEL_PX }}
            >
              <button
                type="button"
                ref={isActive ? activeRowRef : undefined}
                onClick={() =>
                  isDirectory ? onToggle(node.path) : onOpenFile(node.path)
                }
                onContextMenu={(event) => onContextMenu(event, node)}
                title={node.path}
                aria-expanded={isDirectory ? isOpen : undefined}
                aria-current={isActive ? "true" : undefined}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 text-left"
              >
                <span className="flex size-3 shrink-0 items-center justify-center text-subtle-foreground">
                  {isDirectory ? <Chevron isOpen={isOpen} /> : null}
                </span>
                <span className="truncate">{node.name}</span>
              </button>
              {isDirectory ? (
                <span className="hidden shrink-0 items-center group-hover:flex group-focus-within:flex">
                  <RowAction
                    label={`New file in ${node.name}`}
                    onClick={() => onStartCreate(node.path, "file")}
                  >
                    <NewFileIcon />
                  </RowAction>
                  <RowAction
                    label={`New folder in ${node.name}`}
                    onClick={() => onStartCreate(node.path, "directory")}
                  >
                    <NewFolderIcon />
                  </RowAction>
                </span>
              ) : null}
            </div>
            {isDirectory && isOpen ? (
              <>
                {creating?.parent === node.path ? (
                  <CreateNameRow
                    kind={creating.kind}
                    level={level + 1}
                    onCancel={onCancelCreate}
                    onCommit={async (name) => {
                      await onCreate(joinPath(node.path, name), creating.kind);
                    }}
                  />
                ) : null}
                <Rows
                  activePath={activePath}
                  activeRowRef={activeRowRef}
                  creating={creating}
                  expanded={expanded}
                  level={level + 1}
                  nodes={node.children}
                  onCancelCreate={onCancelCreate}
                  onContextMenu={onContextMenu}
                  onCreate={onCreate}
                  onOpenFile={onOpenFile}
                  onStartCreate={onStartCreate}
                  onToggle={onToggle}
                />
              </>
            ) : null}
          </div>
        );
      })}
    </>
  );
}

function RowAction({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      className="flex size-5 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-state-hover hover:text-foreground"
    >
      {children}
    </button>
  );
}

function CreateNameRow({
  kind,
  level,
  onCancel,
  onCommit,
}: {
  kind: "file" | "directory";
  level: number;
  onCancel: () => void;
  onCommit: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const cancelledRef = useRef(false);
  const submit = async () => {
    if (cancelledRef.current) return;
    const trimmed = name.trim();
    if (
      trimmed.length === 0 ||
      trimmed.includes("/") ||
      trimmed === "." ||
      trimmed === ".."
    ) {
      onCancel();
      return;
    }
    cancelledRef.current = true;
    setBusy(true);
    try {
      await onCommit(trimmed);
    } catch (error) {
      cancelledRef.current = false;
      toast.error(error instanceof Error ? error.message : "Could not create");
      setBusy(false);
    }
  };
  return (
    <div
      className="flex h-6 items-center pr-2"
      style={{ paddingLeft: 8 + level * INDENT_PER_LEVEL_PX }}
    >
      <input
        aria-label={kind === "directory" ? "New folder name" : "New file name"}
        autoFocus
        disabled={busy}
        value={name}
        onChange={(event) => setName(event.currentTarget.value)}
        onBlur={() => {
          if (!busy) void submit();
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            cancelledRef.current = true;
            onCancel();
          }
          if (event.key === "Enter") {
            event.preventDefault();
            void submit();
          }
        }}
        placeholder={kind === "directory" ? "Folder name" : "File name"}
        className="h-5 w-full rounded-sm bg-background px-1 text-sm text-foreground outline-none ring-1 ring-ring"
      />
    </div>
  );
}

function Chevron({ isOpen }: { isOpen: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={cn("size-3 transition-transform", isOpen && "rotate-90")}
      aria-hidden
    >
      <path
        d="M9 6l6 6-6 6"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Message({
  children,
  tone,
}: {
  children: React.ReactNode;
  tone?: "error";
}) {
  return (
    <p
      className={cn(
        "px-3 py-2 text-sm",
        tone === "error" ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {children}
    </p>
  );
}

function RotateIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" className="size-3.5" aria-hidden>
      <path
        d="M3 2v6h6M3.51 15a9 9 0 102.13-9.36L3 8"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function NewFileIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" className="size-3.5" aria-hidden>
      <path
        d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8l-6-6z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M14 2v6h6M12 18v-6M9 15h6"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function NewFolderIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" className="size-3.5" aria-hidden>
      <path
        d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M12 11v6M9 14h6"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" className="size-3.5" aria-hidden>
      <path
        d="M18 6L6 18M6 6l12 12"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
