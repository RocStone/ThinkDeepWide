import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  definePluginApp,
  experimental_useCodeTheme,
  useRpc,
  type PluginFileOpenerProps,
} from "@get-bb/plugin-sdk/app";
import type * as MonacoNs from "monaco-editor";
import type { rpcContract } from "./server.js";
import {
  CLAIMED_EXTENSIONS,
  isMarkdownPath,
  languageForPath,
} from "./lib/languages.js";
import {
  loadMonaco,
  overflowWidgetsNode,
  setOverflowWidgetsTheme,
} from "./lib/monaco-loader.js";
import { applyCodeTheme, editorBackground } from "./lib/monaco-theme.js";
import { cn } from "@bb/shared-ui/lib/utils";
import {
  FileToolbar,
  type FileViewMode,
  type SaveIndicator,
} from "./components/FileToolbar.js";
import { FileTreePanel } from "./components/FileTreePanel.js";
import type { FlatEntry } from "./lib/file-tree.js";
import { readStoredFilesOpen, storeFilesOpen } from "./lib/file-tree-width.js";
import { MarkdownPreviewPane } from "./lib/markdown-preview.js";
import {
  EDITOR_COMMANDS,
  forgetEditor,
  isCommandAvailable,
  markEditorActive,
  runEditorCommand,
} from "./lib/editor-commands.js";

import {
  fileDraftKey,
  readFileDraftSnapshot,
  subscribeFileDraft,
  updateFileDraft,
  discardFileDraft,
  saveFileDraft,
  waitForFileDraftSave,
  type FileSaveState as SaveState,
} from "./lib/file-draft-store.js";

export function MonacoFileOpener({
  path,
  source,
  Original,
}: PluginFileOpenerProps) {
  const rpc = useRpc<typeof rpcContract>();
  const codeTheme = experimental_useCodeTheme();
  const codeThemeRef = useRef(codeTheme);
  codeThemeRef.current = codeTheme;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const monacoRef = useRef<typeof MonacoNs | null>(null);
  const editorRef = useRef<MonacoNs.editor.IStandaloneCodeEditor | null>(null);

  const [activePath, setActivePath] = useState(path);
  useEffect(() => setActivePath(path), [path]);

  const sha256Ref = useRef<string | null>(null);
  const draftKey = fileDraftKey(source, activePath);
  const subscribe = useCallback(
    (listener: () => void) => subscribeFileDraft(draftKey, listener),
    [draftKey],
  );
  const getSnapshot = useCallback(
    () => readFileDraftSnapshot(draftKey),
    [draftKey],
  );
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const saveState = snapshot.saveState;
  const applyingContent = useRef(false);
  const [reloadError, setReloadError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [pendingDiscard, setPendingDiscard] = useState(false);
  const [isFilesOpen, setIsFilesOpen] = useState(readStoredFilesOpen);
  const [viewMode, setViewMode] = useState<FileViewMode>("source");
  const [previewContent, setPreviewContent] = useState("");
  const [tree, setTree] = useState<{
    entries: readonly FlatEntry[];
    root: string;
    truncated: boolean;
    isLoading: boolean;
    error: string | null;
  }>({
    entries: [],
    root: "",
    truncated: false,
    isLoading: false,
    error: null,
  });
  const [status, setStatus] = useState<
    | { kind: "loading" }
    | { kind: "ready" }
    | { kind: "delegate"; reason: string }
    | { kind: "error"; message: string }
  >({ kind: "loading" });

  const writeDraft = useCallback(
    (overwrite = false) => {
      const editor = editorRef.current;
      return saveFileDraft(
        draftKey,
        async (content, expectedSha256) => {
          const result = await rpc.call("write", {
            path: activePath,
            source,
            content,
            expectedSha256,
          });
          if (result.outcome === "written" && editorRef.current === editor)
            sha256Ref.current = result.sha256;
          return result;
        },
        overwrite,
      );
    },
    [activePath, draftKey, rpc, source],
  );
  const save = useCallback(() => writeDraft(), [writeDraft]);

  const saveRef = useRef(save);
  saveRef.current = save;

  const reloadFromDisk = useCallback(async () => {
    const editor = editorRef.current;
    if (!editor) return;
    const requestedDraft = readFileDraftSnapshot(draftKey).draft;
    setIsRefreshing(true);
    setReloadError(null);
    try {
      await waitForFileDraftSave(draftKey);
      if (editorRef.current !== editor) return;
      const before = readFileDraftSnapshot(draftKey);
      if (
        before.draft !== null &&
        before.draft.content !== requestedDraft?.content
      ) {
        setReloadError(
          "The draft changed while reloading. Your edits have been retained; reload again to discard them.",
        );
        return;
      }
      const file = await rpc.call("read", { path: activePath, source });
      if (editorRef.current !== editor) return;
      if (file.kind !== "text")
        throw new Error("This file can no longer be opened as text.");
      if (readFileDraftSnapshot(draftKey) !== before) {
        setReloadError(
          "The draft changed while reloading. Your edits have been retained; reload again to discard them.",
        );
        return;
      }
      applyingContent.current = true;
      sha256Ref.current = file.sha256;
      editor.setValue(file.content);
      setPreviewContent(file.content);
      applyingContent.current = false;
      discardFileDraft(draftKey);
    } catch (error) {
      if (editorRef.current === editor)
        setReloadError(
          error instanceof Error ? error.message : "Reload failed",
        );
    } finally {
      if (editorRef.current === editor) setIsRefreshing(false);
    }
  }, [activePath, draftKey, rpc, source]);

  const loadTree = useCallback(() => {
    let cancelled = false;
    setTree((current) => ({ ...current, isLoading: true, error: null }));
    void rpc
      .call("tree", { source })
      .then((result) => {
        if (cancelled) return;
        setTree({
          entries: result.entries,
          root: result.root,
          truncated: result.truncated,
          isLoading: false,
          error: null,
        });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setTree({
          entries: [],
          root: "",
          truncated: false,
          isLoading: false,
          error:
            error instanceof Error ? error.message : "Could not list files",
        });
      });
    return () => {
      cancelled = true;
    };
  }, [rpc, source]);

  useEffect(() => {
    if (!isFilesOpen) return;
    return loadTree();
  }, [isFilesOpen, loadTree]);

  const toggleFiles = useCallback(() => {
    setIsFilesOpen((open) => {
      const next = !open;
      storeFilesOpen(next);
      return next;
    });
  }, []);

  const createPath = useCallback(
    async (nextPath: string, kind: "file" | "directory") => {
      const created = await rpc.call("create", {
        path: nextPath,
        source,
        kind,
      });
      loadTree();
      if (kind === "file") {
        setActivePath(created.path);
      }
    },
    [loadTree, rpc, source],
  );

  const openFromTree = useCallback(
    (next: string) => {
      if (next === activePath) return;
      setActivePath(next);
    },
    [activePath],
  );

  const requestRefresh = useCallback(() => {
    if (readFileDraftSnapshot(draftKey).draft !== null) {
      setPendingDiscard(true);
      return;
    }
    void reloadFromDisk();
  }, [draftKey, reloadFromDisk]);

  const overwrite = useCallback(() => writeDraft(true), [writeDraft]);

  useEffect(() => {
    const draft = snapshot.draft;
    const editor = editorRef.current;
    if (!draft || !editor) return;
    sha256Ref.current = draft.baseSha256;
    if (editor.getValue() !== draft.content) {
      applyingContent.current = true;
      editor.setValue(draft.content);
      applyingContent.current = false;
      setPreviewContent(draft.content);
    }
  }, [snapshot]);

  useEffect(() => {
    let disposed = false;
    setStatus({ kind: "loading" });
    setPendingDiscard(false);
    setReloadError(null);
    setIsRefreshing(false);

    void (async () => {
      try {
        // A previous opener can still be saving after its editor was disposed.
        // Read only once that write settles so both the text and hash are current.
        await waitForFileDraftSave(draftKey);
        if (disposed) return;
        const [{ baseUrl }, file] = await Promise.all([
          rpc.call("assets"),
          rpc.call("read", { path: activePath, source }),
        ]);
        if (disposed) return;
        if (file.kind === "unsupported") {
          setStatus({ kind: "delegate", reason: file.reason });
          return;
        }

        const monaco = await loadMonaco(baseUrl);
        if (disposed) return;
        const container = containerRef.current;
        if (!container) return;
        monacoRef.current = monaco;

        const draft = readFileDraftSnapshot(draftKey).draft;
        const content = draft?.content ?? file.content;
        sha256Ref.current = draft?.baseSha256 ?? file.sha256;
        setPreviewContent(content);
        const applied = applyCodeTheme(monaco, codeThemeRef.current);
        setOverflowWidgetsTheme(applied.base);
        const editor = monaco.editor.create(container, {
          value: content,
          language: languageForPath(activePath),
          automaticLayout: true,
          lineNumbers: "on",
          theme: applied.name,
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
          fontSize: 12,
          lineHeight: 20,
          fontFamily:
            getComputedStyle(document.documentElement).getPropertyValue(
              "--font-mono",
            ) || undefined,
          fixedOverflowWidgets: true,
          overflowWidgetsDomNode: overflowWidgetsNode(),
        });
        editorRef.current = editor;
        const active = {
          editor,
          absolutePath: file.absolutePath,
          relativePath: file.relativePath,
        };
        markEditorActive(active);
        editor.onDidFocusEditorWidget(() => markEditorActive(active));
        setStatus({ kind: "ready" });

        editor.onDidChangeModelContent(() => {
          if (applyingContent.current) return;
          const baseSha256 =
            readFileDraftSnapshot(draftKey).draft?.baseSha256 ??
            sha256Ref.current;
          if (baseSha256 !== null)
            updateFileDraft(draftKey, editor.getValue(), baseSha256);
          setPreviewContent(editor.getValue());
        });
        editor.addCommand(
          monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS,
          () => void saveRef.current(),
        );
      } catch (error) {
        if (disposed) return;
        setStatus({
          kind: "error",
          message:
            error instanceof Error ? error.message : "Could not open this file",
        });
      }
    })();

    return () => {
      disposed = true;
      if (editorRef.current) forgetEditor(editorRef.current);
      editorRef.current?.getModel()?.dispose();
      editorRef.current?.dispose();
      editorRef.current = null;
    };
  }, [activePath, draftKey, rpc, source]);

  useEffect(() => {
    const monaco = monacoRef.current;
    if (monaco === null) return;
    const applied = applyCodeTheme(monaco, codeTheme);
    editorRef.current?.updateOptions({ theme: applied.name });
    setOverflowWidgetsTheme(applied.base);
  }, [codeTheme, status]);

  if (status.kind === "delegate") return <Original />;

  const isMarkdown = isMarkdownPath(activePath);
  const showPreview = isMarkdown && viewMode === "preview";

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <FileToolbar
          path={activePath}
          indicator={indicatorFor(saveState, status)}
          isRefreshing={isRefreshing}
          onRefresh={requestRefresh}
          isFilesOpen={isFilesOpen}
          onToggleFiles={toggleFiles}
          isMarkdown={isMarkdown}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
        />
        <Notice
          onDiscardCancel={() => setPendingDiscard(false)}
          onDiscardConfirm={() => {
            setPendingDiscard(false);
            void reloadFromDisk();
          }}
          onOverwrite={() => void overwrite()}
          onReload={requestRefresh}
          pendingDiscard={pendingDiscard}
          saveState={saveState}
          status={status}
        />
        {reloadError ? <NoticeRow tone="error">{reloadError}</NoticeRow> : null}
        {snapshot.persistenceError ? (
          <NoticeRow tone="warning">
            Draft storage is unavailable. Your edits are retained only in this
            window; save the file before closing it.
          </NoticeRow>
        ) : null}
        <div className="relative min-h-0 flex-1">
          <div
            ref={containerRef}
            className={
              showPreview ? "invisible absolute inset-0" : "absolute inset-0"
            }
          />
          {showPreview ? (
            <MarkdownPreviewPane content={previewContent} />
          ) : null}
        </div>
      </div>
      {isFilesOpen ? (
        <FileTreePanel
          activePath={activePath}
          background={editorBackground(codeTheme.theme)}
          entries={tree.entries}
          error={tree.error}
          isLoading={tree.isLoading}
          root={tree.root}
          onClose={() => {
            storeFilesOpen(false);
            setIsFilesOpen(false);
          }}
          onCreate={createPath}
          onOpenFile={openFromTree}
          onRefresh={loadTree}
          truncated={tree.truncated}
        />
      ) : null}
    </div>
  );
}

function indicatorFor(
  saveState: SaveState,
  status: { kind: string },
): SaveIndicator {
  if (status.kind === "error") return "error";
  switch (saveState.kind) {
    case "saving":
      return "saving";
    case "dirty":
      return "dirty";
    case "error":
    case "conflict":
      return "error";
    default:
      return "clean";
  }
}

function Notice({
  onDiscardCancel,
  onDiscardConfirm,
  onOverwrite,
  onReload,
  pendingDiscard,
  saveState,
  status,
}: {
  onDiscardCancel: () => void;
  onDiscardConfirm: () => void;
  onOverwrite: () => void;
  onReload: () => void;
  pendingDiscard: boolean;
  saveState: SaveState;
  status: { kind: string; message?: string };
}) {
  if (status.kind === "error") {
    return <NoticeRow tone="error">{status.message}</NoticeRow>;
  }
  if (pendingDiscard) {
    return (
      <NoticeRow tone="warning">
        Reload from disk and discard your unsaved changes?
        <NoticeAction onClick={onDiscardConfirm}>Discard</NoticeAction>
        <NoticeAction onClick={onDiscardCancel}>Cancel</NoticeAction>
      </NoticeRow>
    );
  }
  if (saveState.kind === "conflict") {
    return (
      <NoticeRow tone="error">
        This file changed on disk since you opened it.
        <NoticeAction onClick={onReload}>Reload</NoticeAction>
        <NoticeAction onClick={onOverwrite}>Overwrite</NoticeAction>
      </NoticeRow>
    );
  }
  if (saveState.kind === "error") {
    return <NoticeRow tone="error">{saveState.message}</NoticeRow>;
  }
  return null;
}

function NoticeRow({
  children,
  tone,
}: {
  children: React.ReactNode;
  tone: "error" | "warning";
}) {
  return (
    <div
      role="status"
      className={cn(
        "flex shrink-0 items-center gap-2 px-4 py-1.5 text-xs",
        tone === "error"
          ? "bg-destructive/10 text-destructive"
          : "bg-surface-recessed text-foreground",
      )}
    >
      {children}
    </div>
  );
}

function NoticeAction({
  children,
  onClick,
}: {
  children: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="cursor-pointer rounded-sm font-medium underline underline-offset-2 hover:opacity-80 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
    >
      {children}
    </button>
  );
}

export default definePluginApp((app) => {
  app.slots.fileOpener({
    id: "monaco",
    title: "File Editor",
    extensions: CLAIMED_EXTENSIONS,
    component: MonacoFileOpener,
  });

  for (const command of EDITOR_COMMANDS) {
    app.slots.commandPaletteAction({
      id: command.id,
      title: command.title,
      isAvailable: () => isCommandAvailable(command),
      run: () => runEditorCommand(command),
    });
  }
});
