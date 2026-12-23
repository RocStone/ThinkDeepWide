// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const source = {
  environmentId: "env_1",
  kind: "workspace" as const,
  projectId: null,
  threadId: "thr_1",
};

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

let localStorage: MemoryStorage;

function installStorage() {
  localStorage = new MemoryStorage();
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: localStorage,
  });
}

async function store() {
  return import("./file-draft-store.js");
}

beforeEach(() => {
  vi.resetModules();
  installStorage();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("file draft store", () => {
  it("isolates draft keys across every file source axis and keeps snapshots stable", async () => {
    const drafts = await store();
    const key = drafts.fileDraftKey(source, "notes.md");
    expect(drafts.readFileDraftSnapshot(key)).toBe(
      drafts.readFileDraftSnapshot(key),
    );

    drafts.updateFileDraft(key, "workspace draft", "sha_workspace");
    const hostKey = drafts.fileDraftKey(
      { ...source, experimental_hostId: "host_remote" },
      "notes.md",
    );
    const storageKey = drafts.fileDraftKey(
      { ...source, kind: "thread-storage", projectId: null },
      "notes.md",
    );

    expect(drafts.readFileDraftSnapshot(hostKey).draft).toBeNull();
    expect(drafts.readFileDraftSnapshot(storageKey).draft).toBeNull();
    expect(drafts.readFileDraftSnapshot(key)).toMatchObject({
      draft: { baseSha256: "sha_workspace", content: "workspace draft" },
      saveState: { kind: "dirty" },
    });
  });

  it("notifies only subscribers for the updated key", async () => {
    const drafts = await store();
    const firstKey = drafts.fileDraftKey(source, "first.md");
    const secondKey = drafts.fileDraftKey(source, "second.md");
    const firstListener = vi.fn();
    const secondListener = vi.fn();
    const unsubscribe = drafts.subscribeFileDraft(firstKey, firstListener);
    drafts.subscribeFileDraft(secondKey, secondListener);

    drafts.updateFileDraft(firstKey, "first", "sha_1");
    unsubscribe();
    drafts.updateFileDraft(firstKey, "second", "sha_1");

    expect(firstListener).toHaveBeenCalledOnce();
    expect(secondListener).not.toHaveBeenCalled();
  });

  it("restores persisted drafts as dirty after a module remount", async () => {
    vi.useFakeTimers();
    let drafts = await store();
    const key = drafts.fileDraftKey(source, "notes.md");
    drafts.updateFileDraft(key, "persisted draft", "sha_1");
    await vi.advanceTimersByTimeAsync(250);

    vi.resetModules();
    drafts = await store();

    expect(drafts.readFileDraftSnapshot(key)).toEqual({
      draft: { baseSha256: "sha_1", content: "persisted draft" },
      persistenceError: false,
      saveState: { kind: "dirty" },
    });
  });

  it("keeps an edit made during save and advances its base sha", async () => {
    const drafts = await store();
    const key = drafts.fileDraftKey(source, "notes.md");
    let resolveWrite: (value: {
      outcome: "written";
      sha256: string;
    }) => void = () => {
      throw new Error("write resolver was not installed");
    };
    const write = vi.fn(
      () =>
        new Promise<{ outcome: "written"; sha256: string }>((resolve) => {
          resolveWrite = resolve;
        }),
    );

    drafts.updateFileDraft(key, "first", "sha_1");
    const save = drafts.saveFileDraft(key, write);
    expect(drafts.readFileDraftSnapshot(key).saveState).toEqual({
      kind: "saving",
    });

    drafts.updateFileDraft(key, "second", "sha_1");
    expect(drafts.saveFileDraft(key, write)).toBe(save);
    await Promise.resolve();
    resolveWrite({ outcome: "written", sha256: "sha_2" });
    await save;

    expect(write).toHaveBeenCalledOnce();
    expect(drafts.readFileDraftSnapshot(key)).toEqual({
      draft: { baseSha256: "sha_2", content: "second" },
      persistenceError: false,
      saveState: { kind: "dirty" },
    });
  });

  it("shows failure states while retaining text edited during the save", async () => {
    const drafts = await store();
    const key = drafts.fileDraftKey(source, "notes.md");
    let rejectWrite: (reason?: unknown) => void = () => {
      throw new Error("write rejecter was not installed");
    };
    drafts.updateFileDraft(key, "submitted", "sha_1");
    const failedSave = drafts.saveFileDraft(
      key,
      () =>
        new Promise<never>((_, reject) => {
          rejectWrite = reject;
        }),
    );
    drafts.updateFileDraft(key, "latest", "sha_1");
    await Promise.resolve();
    rejectWrite(new Error("network gone"));
    await failedSave;
    expect(drafts.readFileDraftSnapshot(key)).toEqual({
      draft: { baseSha256: "sha_1", content: "latest" },
      persistenceError: false,
      saveState: { kind: "error", message: "network gone" },
    });

    await drafts.saveFileDraft(key, async () => ({
      currentSha256: "sha_2",
      outcome: "conflict",
    }));
    expect(drafts.readFileDraftSnapshot(key)).toEqual({
      draft: { baseSha256: "sha_1", content: "latest" },
      persistenceError: false,
      saveState: { kind: "conflict" },
    });
  });

  it("retains drafts after errors and conflicts for retry", async () => {
    const drafts = await store();
    const key = drafts.fileDraftKey(source, "notes.md");
    drafts.updateFileDraft(key, "draft", "sha_1");

    await drafts.saveFileDraft(key, () => {
      throw new Error("network gone");
    });
    expect(drafts.readFileDraftSnapshot(key)).toEqual({
      draft: { baseSha256: "sha_1", content: "draft" },
      persistenceError: false,
      saveState: { kind: "error", message: "network gone" },
    });

    await drafts.saveFileDraft(key, async () => ({
      currentSha256: "sha_2",
      outcome: "conflict",
    }));
    expect(drafts.readFileDraftSnapshot(key)).toEqual({
      draft: { baseSha256: "sha_1", content: "draft" },
      persistenceError: false,
      saveState: { kind: "conflict" },
    });
  });

  it("does not resurrect a discarded draft when an older save finishes", async () => {
    const drafts = await store();
    const key = drafts.fileDraftKey(source, "notes.md");
    let resolveWrite: (value: {
      outcome: "written";
      sha256: string;
    }) => void = () => {
      throw new Error("write resolver was not installed");
    };
    drafts.updateFileDraft(key, "discard me", "sha_1");
    const save = drafts.saveFileDraft(
      key,
      () =>
        new Promise<{ outcome: "written"; sha256: string }>((resolve) => {
          resolveWrite = resolve;
        }),
    );

    drafts.discardFileDraft(key);
    drafts.updateFileDraft(key, "new draft", "sha_1");
    await Promise.resolve();
    resolveWrite({ outcome: "written", sha256: "sha_2" });
    await save;

    expect(drafts.readFileDraftSnapshot(key)).toEqual({
      draft: { baseSha256: "sha_1", content: "new draft" },
      persistenceError: false,
      saveState: { kind: "dirty" },
    });
  });

  it("keeps the in-memory draft and exposes persistence failure", async () => {
    vi.useFakeTimers();
    const setItem = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    const drafts = await store();
    const key = drafts.fileDraftKey(source, "notes.md");

    drafts.updateFileDraft(key, "memory only", "sha_1");
    await vi.advanceTimersByTimeAsync(250);

    expect(setItem).toHaveBeenCalledOnce();
    expect(drafts.readFileDraftSnapshot(key)).toEqual({
      draft: { baseSha256: "sha_1", content: "memory only" },
      persistenceError: true,
      saveState: { kind: "dirty" },
    });
  });
});
