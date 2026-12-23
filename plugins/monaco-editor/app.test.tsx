// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => {
  const editors: Array<{
    readonly value: string;
    addCommand: (_shortcut: number, command: () => void) => number;
    command: (() => void) | null;
    dispose: ReturnType<typeof vi.fn>;
    getModel: () => { dispose: ReturnType<typeof vi.fn> };
    getValue: () => string;
    onDidChangeModelContent: (listener: () => void) => {
      dispose: ReturnType<typeof vi.fn>;
    };
    onDidFocusEditorWidget: () => { dispose: ReturnType<typeof vi.fn> };
    setValue: (next: string) => void;
    updateOptions: ReturnType<typeof vi.fn>;
  }> = [];
  const monaco = {
    KeyCode: { KeyS: 1 },
    KeyMod: { CtrlCmd: 1 },
    editor: {
      create: vi.fn((_container: HTMLElement, options: { value: string }) => {
        let value = options.value;
        let onChange: (() => void) | null = null;
        const editor = {
          addCommand: (_shortcut: number, command: () => void) => {
            editor.command = command;
            return 1;
          },
          get value() {
            return value;
          },
          command: null as (() => void) | null,
          dispose: vi.fn(),
          getModel: () => ({ dispose: vi.fn() }),
          getValue: () => value,
          onDidChangeModelContent: (listener: () => void) => {
            onChange = listener;
            return { dispose: vi.fn() };
          },
          onDidFocusEditorWidget: () => ({ dispose: vi.fn() }),
          setValue: (next: string) => {
            value = next;
            onChange?.();
          },
          updateOptions: vi.fn(),
        };
        editors.push(editor);
        return editor;
      }),
    },
  };
  const rpcCall = vi.fn();
  return {
    codeTheme: { mode: "light", theme: null },
    editors,
    monaco,
    rpc: { call: rpcCall },
    rpcCall,
  };
});

vi.mock("@get-bb/plugin-sdk/app", () => ({
  definePluginApp: vi.fn(),
  experimental_useCodeTheme: () => harness.codeTheme,
  useRpc: () => harness.rpc,
}));

vi.mock("./lib/monaco-loader.js", () => ({
  loadMonaco: async () => harness.monaco,
  overflowWidgetsNode: () => document.body,
  setOverflowWidgetsTheme: vi.fn(),
}));

vi.mock("./lib/monaco-theme.js", () => ({
  applyCodeTheme: () => ({ base: "vs", name: "vs" }),
  editorBackground: () => null,
}));

vi.mock("./lib/editor-commands.js", () => ({
  EDITOR_COMMANDS: [],
  forgetEditor: vi.fn(),
  isCommandAvailable: vi.fn(() => false),
  markEditorActive: vi.fn(),
  runEditorCommand: vi.fn(),
}));

vi.mock("./components/FileToolbar.js", () => ({
  FileToolbar: ({
    indicator,
    onRefresh,
    path,
  }: {
    indicator: string;
    onRefresh: () => void;
    path: string;
  }) => (
    <div>
      <span data-testid="active-path">{path}</span>
      <span data-testid="save-state">{indicator}</span>
      <button type="button" onClick={onRefresh}>
        Reload from disk
      </button>
    </div>
  ),
}));

vi.mock("./components/FileTreePanel.js", () => ({
  FileTreePanel: ({ onOpenFile }: { onOpenFile: (path: string) => void }) => (
    <button type="button" onClick={() => onOpenFile("other.ts")}>
      Open other.ts
    </button>
  ),
}));

vi.mock("./lib/markdown-preview.js", () => ({
  MarkdownPreviewPane: ({ content }: { content: string }) => (
    <div>{content}</div>
  ),
}));

const source = {
  environmentId: "env_1",
  kind: "workspace" as const,
  projectId: null,
  threadId: "thr_1",
};
const remoteSource = {
  environmentId: "env_1",
  kind: "workspace" as const,
  projectId: null,
  threadId: "thr_2",
};

type Deferred<Value> = {
  promise: Promise<Value>;
  resolve: (value: Value) => void;
};

function deferred<Value>(): Deferred<Value> {
  let resolve!: (value: Value) => void;
  const promise = new Promise<Value>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

class MemoryStorage {
  private readonly values = new Map<string, string>();

  clear() {
    this.values.clear();
  }

  getItem(key: string) {
    return this.values.get(key) ?? null;
  }

  removeItem(key: string) {
    this.values.delete(key);
  }

  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
}

let storage: MemoryStorage;

function installStorage() {
  storage = new MemoryStorage();
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: storage,
  });
}

function textFile(path: string, content: string, sha256 = `sha-${path}`) {
  return {
    absolutePath: `/workspace/${path}`,
    content,
    kind: "text" as const,
    relativePath: path,
    sha256,
  };
}

function configureRpc(
  files: Record<string, ReturnType<typeof textFile>>,
  options: {
    read?: (
      path: string,
    ) => ReturnType<typeof textFile> | Promise<ReturnType<typeof textFile>>;
    write?: (
      content: string,
      path: string,
      expectedSha256: string | null | undefined,
    ) => unknown;
  } = {},
) {
  harness.rpcCall.mockImplementation(
    (
      method: string,
      input: {
        content?: unknown;
        expectedSha256?: string | null;
        path?: string;
      },
    ) => {
      if (method === "assets") return Promise.resolve({ baseUrl: "/monaco" });
      if (method === "tree") {
        return Promise.resolve({
          entries: [{ kind: "file", path: "other.ts" }],
          root: "/workspace",
          truncated: false,
        });
      }
      if (method === "read") {
        const path = input.path ?? "";
        return Promise.resolve(options.read?.(path) ?? files[path]!);
      }
      if (method === "write") {
        return Promise.resolve(
          options.write?.(
            "content" in input ? String(input.content) : "",
            input.path ?? "",
            input.expectedSha256,
          ) ?? {
            outcome: "written",
            sha256: "sha-saved",
          },
        );
      }
      if (method === "create") return Promise.resolve({ path: input.path });
      throw new Error(`Unexpected RPC method: ${method}`);
    },
  );
}

async function loadOpener() {
  const drafts = await import("./lib/file-draft-store.js");
  const { MonacoFileOpener } = await import("./app.js");
  return { drafts, MonacoFileOpener };
}

async function waitForEditor(index = harness.editors.length) {
  await waitFor(() => expect(harness.editors.length).toBeGreaterThan(index));
  return harness.editors.at(-1)!;
}

function renderOpener(
  MonacoFileOpener: Awaited<ReturnType<typeof loadOpener>>["MonacoFileOpener"],
  props: { path?: string; source?: typeof source } = {},
) {
  return render(
    <MonacoFileOpener
      path={props.path ?? "main.ts"}
      source={props.source ?? source}
      Original={() => <div>Original preview</div>}
    />,
  );
}

function typeInEditor(
  editor: Awaited<ReturnType<typeof waitForEditor>>,
  content: string,
) {
  act(() => editor.setValue(content));
}

beforeEach(() => {
  vi.resetModules();
  installStorage();
  harness.editors.length = 0;
  harness.monaco.editor.create.mockClear();
  harness.rpcCall.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  storage.clear();
});

describe("Monaco file opener drafts", () => {
  it("keeps an unsaved draft when the opener unmounts and reopens", async () => {
    configureRpc({ "main.ts": textFile("main.ts", "disk main", "sha-main") });
    const { drafts, MonacoFileOpener } = await loadOpener();
    const first = renderOpener(MonacoFileOpener);
    const firstEditor = await waitForEditor();

    typeInEditor(firstEditor, "draft survives reopen");
    const key = drafts.fileDraftKey(source, "main.ts");
    expect(drafts.readFileDraftSnapshot(key)).toMatchObject({
      draft: { baseSha256: "sha-main", content: "draft survives reopen" },
      saveState: { kind: "dirty" },
    });

    first.unmount();
    renderOpener(MonacoFileOpener);
    const reopenedEditor = await waitForEditor(1);
    expect(reopenedEditor.getValue()).toBe("draft survives reopen");
  });

  it("isolates drafts when switching files through the file tree and when the source changes", async () => {
    configureRpc({
      "main.ts": textFile("main.ts", "disk main", "sha-main"),
      "other.ts": textFile("other.ts", "disk other", "sha-other"),
    });
    const { drafts, MonacoFileOpener } = await loadOpener();
    const view = renderOpener(MonacoFileOpener);
    const mainEditor = await waitForEditor();
    typeInEditor(mainEditor, "main draft");

    fireEvent.click(screen.getByRole("button", { name: "Open other.ts" }));
    const otherEditor = await waitForEditor(1);
    expect(otherEditor.getValue()).toBe("disk other");
    typeInEditor(otherEditor, "other draft");

    expect(
      drafts.readFileDraftSnapshot(drafts.fileDraftKey(source, "main.ts"))
        .draft,
    ).toEqual({
      baseSha256: "sha-main",
      content: "main draft",
    });
    expect(
      drafts.readFileDraftSnapshot(drafts.fileDraftKey(source, "other.ts"))
        .draft,
    ).toEqual({
      baseSha256: "sha-other",
      content: "other draft",
    });

    view.rerender(
      <MonacoFileOpener
        path="other.ts"
        source={remoteSource}
        Original={() => <div>Original preview</div>}
      />,
    );
    expect((await waitForEditor(2)).getValue()).toBe("disk other");
    expect(
      drafts.readFileDraftSnapshot(
        drafts.fileDraftKey(remoteSource, "other.ts"),
      ).draft,
    ).toBeNull();
  });

  it("keeps new typing dirty when the deferred save completes", async () => {
    const write = deferred<{ outcome: "written"; sha256: string }>();
    configureRpc(
      { "main.ts": textFile("main.ts", "disk main", "sha-main") },
      { write: () => write.promise },
    );
    const { drafts, MonacoFileOpener } = await loadOpener();
    renderOpener(MonacoFileOpener);
    const editor = await waitForEditor();
    const key = drafts.fileDraftKey(source, "main.ts");

    typeInEditor(editor, "first draft");
    act(() => editor.command?.());
    await waitFor(() =>
      expect(drafts.readFileDraftSnapshot(key).saveState).toEqual({
        kind: "saving",
      }),
    );
    typeInEditor(editor, "later draft");
    write.resolve({ outcome: "written", sha256: "sha-after-save" });
    await waitFor(() =>
      expect(drafts.readFileDraftSnapshot(key)).toEqual({
        draft: { baseSha256: "sha-after-save", content: "later draft" },
        persistenceError: false,
        saveState: { kind: "dirty" },
      }),
    );
  });

  it("retains a later draft if a save resolves after the opener unmounts", async () => {
    const write = deferred<{ outcome: "written"; sha256: string }>();
    configureRpc(
      { "main.ts": textFile("main.ts", "disk main", "sha-main") },
      { write: () => write.promise },
    );
    const { drafts, MonacoFileOpener } = await loadOpener();
    const view = renderOpener(MonacoFileOpener);
    const editor = await waitForEditor();
    const key = drafts.fileDraftKey(source, "main.ts");

    typeInEditor(editor, "saved snapshot");
    act(() => editor.command?.());
    typeInEditor(editor, "draft after unmount");
    view.unmount();
    write.resolve({ outcome: "written", sha256: "sha-after-save" });

    await waitFor(() =>
      expect(drafts.readFileDraftSnapshot(key)).toEqual({
        draft: { baseSha256: "sha-after-save", content: "draft after unmount" },
        persistenceError: false,
        saveState: { kind: "dirty" },
      }),
    );

    renderOpener(MonacoFileOpener);
    expect((await waitForEditor(1)).getValue()).toBe("draft after unmount");
  });

  it("does not discard edits made while a confirmed reload is still reading", async () => {
    const reload = deferred<ReturnType<typeof textFile>>();
    let reads = 0;
    configureRpc(
      { "main.ts": textFile("main.ts", "disk main", "sha-main") },
      {
        read: (path) => {
          reads += 1;
          return reads === 1
            ? textFile(path, "disk main", "sha-main")
            : reload.promise;
        },
      },
    );
    const { drafts, MonacoFileOpener } = await loadOpener();
    renderOpener(MonacoFileOpener);
    const editor = await waitForEditor();
    const key = drafts.fileDraftKey(source, "main.ts");

    typeInEditor(editor, "draft before reload");
    fireEvent.click(screen.getByRole("button", { name: "Reload from disk" }));
    expect(
      await screen.findByText(
        "Reload from disk and discard your unsaved changes?",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    typeInEditor(editor, "edit during reload");
    reload.resolve(textFile("main.ts", "fresh disk", "sha-fresh"));

    await waitFor(() =>
      expect(drafts.readFileDraftSnapshot(key)).toMatchObject({
        draft: { baseSha256: "sha-main", content: "edit during reload" },
        saveState: { kind: "dirty" },
      }),
    );
    expect(editor.getValue()).toBe("edit during reload");
    expect(screen.getByText(/draft changed while reloading/i)).toBeTruthy();
  });

  it("waits for an unmounted save before reopening with the current disk hash", async () => {
    const firstWrite = deferred<{ outcome: "written"; sha256: string }>();
    let disk = textFile("main.ts", "disk before save", "sha-before-save");
    const writes: Array<{
      content: string;
      expectedSha256: string | null | undefined;
    }> = [];
    configureRpc(
      { "main.ts": disk },
      {
        read: () => disk,
        write: (content, _path, expectedSha256) => {
          writes.push({ content, expectedSha256 });
          return writes.length === 1
            ? firstWrite.promise
            : { outcome: "written", sha256: "sha-next-save" };
        },
      },
    );
    const { MonacoFileOpener } = await loadOpener();
    const first = renderOpener(MonacoFileOpener);
    const firstEditor = await waitForEditor();

    typeInEditor(firstEditor, "saved while closing");
    act(() => firstEditor.command?.());
    await waitFor(() =>
      expect(writes).toEqual([
        { content: "saved while closing", expectedSha256: "sha-before-save" },
      ]),
    );
    first.unmount();

    renderOpener(MonacoFileOpener);
    await act(async () => {
      await Promise.resolve();
    });
    expect(harness.editors).toHaveLength(1);

    disk = textFile("main.ts", "fresh after save", "sha-current");
    firstWrite.resolve({ outcome: "written", sha256: "sha-current" });
    const reopenedEditor = await waitForEditor(1);
    expect(reopenedEditor.getValue()).toBe("fresh after save");

    typeInEditor(reopenedEditor, "next edit");
    act(() => reopenedEditor.command?.());
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]).toEqual({
      content: "next edit",
      expectedSha256: "sha-current",
    });
  });

  it("waits for a pending save before confirmed reload and retains typing made during that wait", async () => {
    const pendingWrite = deferred<{ outcome: "written"; sha256: string }>();
    let disk = textFile("main.ts", "disk before save", "sha-before-save");
    let reads = 0;
    const writes: Array<{
      content: string;
      expectedSha256: string | null | undefined;
    }> = [];
    configureRpc(
      { "main.ts": disk },
      {
        read: () => {
          reads += 1;
          return disk;
        },
        write: (content, _path, expectedSha256) => {
          writes.push({ content, expectedSha256 });
          return writes.length === 1
            ? pendingWrite.promise
            : { outcome: "written", sha256: "sha-next-save" };
        },
      },
    );
    const { drafts, MonacoFileOpener } = await loadOpener();
    renderOpener(MonacoFileOpener);
    const editor = await waitForEditor();
    const key = drafts.fileDraftKey(source, "main.ts");

    typeInEditor(editor, "pending saved draft");
    act(() => editor.command?.());
    await waitFor(() => expect(writes).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Reload from disk" }));
    fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(reads).toBe(1);

    typeInEditor(editor, "typing while waiting for save");
    disk = textFile("main.ts", "disk after save", "sha-current");
    pendingWrite.resolve({ outcome: "written", sha256: "sha-current" });

    await waitFor(() =>
      expect(drafts.readFileDraftSnapshot(key)).toEqual({
        draft: {
          baseSha256: "sha-current",
          content: "typing while waiting for save",
        },
        persistenceError: false,
        saveState: { kind: "dirty" },
      }),
    );
    expect(reads).toBe(1);
    expect(editor.getValue()).toBe("typing while waiting for save");
    expect(screen.getByText(/draft changed while reloading/i)).toBeTruthy();

    act(() => editor.command?.());
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]).toEqual({
      content: "typing while waiting for save",
      expectedSha256: "sha-current",
    });
  });
});
