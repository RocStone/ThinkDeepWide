import type { PluginFileOpenerProps } from "@get-bb/plugin-sdk/app";

const FILE_DRAFT_STORAGE_PREFIX = "bb.file-editor-draft:";
const FILE_DRAFT_STORAGE_VERSION = 1;
const FILE_DRAFT_PERSIST_DEBOUNCE_MS = 250;

export type FileSaveState =
  | { kind: "clean" }
  | { kind: "dirty" }
  | { kind: "saving" }
  | { kind: "error"; message: string }
  | { kind: "conflict" };

export interface FileDraft {
  content: string;
  baseSha256: string;
}

export interface FileDraftSnapshot {
  draft: FileDraft | null;
  saveState: FileSaveState;
  persistenceError: boolean;
}

type FileWriteResult =
  | { outcome: "written"; sha256: string }
  | { outcome: "conflict"; currentSha256: string | null };

type FileDraftListener = () => void;

interface StoredFileDraft extends FileDraft {
  version: number;
}

interface FileDraftRecord {
  activeSave: Promise<void> | null;
  activeSaveToken: symbol | null;
  generation: number;
  key: string;
  persistTimer: number | null;
  revision: number;
  snapshot: FileDraftSnapshot;
}

const cleanSnapshot: FileDraftSnapshot = {
  draft: null,
  persistenceError: false,
  saveState: { kind: "clean" },
};
const records = new Map<string, FileDraftRecord>();
const subscribers = new Map<string, Set<FileDraftListener>>();
let lifecycleFlushRegistered = false;

function storageKey(key: string): string {
  return `${FILE_DRAFT_STORAGE_PREFIX}${encodeURIComponent(key)}`;
}

function cloneDraft(draft: FileDraft): FileDraft {
  return { baseSha256: draft.baseSha256, content: draft.content };
}

function readStoredDraft(key: string): FileDraft | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(storageKey(key));
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const { baseSha256, content, version } = parsed as Partial<StoredFileDraft>;
    if (
      version !== FILE_DRAFT_STORAGE_VERSION ||
      typeof baseSha256 !== "string" ||
      typeof content !== "string"
    ) {
      return null;
    }
    return { baseSha256, content };
  } catch {
    return null;
  }
}

function createRecord(key: string): FileDraftRecord {
  const draft = readStoredDraft(key);
  return {
    activeSave: null,
    activeSaveToken: null,
    generation: 0,
    key,
    persistTimer: null,
    revision: 0,
    snapshot:
      draft === null
        ? cleanSnapshot
        : {
            draft,
            persistenceError: false,
            saveState: { kind: "dirty" },
          },
  };
}

function recordFor(key: string): FileDraftRecord {
  const existing = records.get(key);
  if (existing !== undefined) return existing;
  const created = createRecord(key);
  records.set(key, created);
  return created;
}

function notify(record: FileDraftRecord): void {
  const listeners = subscribers.get(record.key);
  if (listeners === undefined) return;
  for (const listener of listeners) listener();
}

function publish(record: FileDraftRecord, snapshot: FileDraftSnapshot): void {
  record.snapshot = snapshot;
  notify(record);
}

function setPersistenceError(
  record: FileDraftRecord,
  persistenceError: boolean,
) {
  if (record.snapshot.persistenceError === persistenceError) return;
  publish(record, { ...record.snapshot, persistenceError });
}

function clearPersistTimer(record: FileDraftRecord): void {
  if (record.persistTimer === null || typeof window === "undefined") return;
  window.clearTimeout(record.persistTimer);
  record.persistTimer = null;
}

function persistRecord(record: FileDraftRecord): void {
  clearPersistTimer(record);
  if (typeof window === "undefined") return;
  try {
    if (record.snapshot.draft === null) {
      window.localStorage.removeItem(storageKey(record.key));
    } else {
      const stored: StoredFileDraft = {
        baseSha256: record.snapshot.draft.baseSha256,
        content: record.snapshot.draft.content,
        version: FILE_DRAFT_STORAGE_VERSION,
      };
      window.localStorage.setItem(
        storageKey(record.key),
        JSON.stringify(stored),
      );
    }
    setPersistenceError(record, false);
  } catch {
    setPersistenceError(record, true);
  }
}

function flushPendingFileDraftPersists(): void {
  for (const record of records.values()) {
    if (record.persistTimer !== null) persistRecord(record);
  }
}

function ensureLifecycleFlush(): void {
  if (lifecycleFlushRegistered || typeof window === "undefined") return;
  lifecycleFlushRegistered = true;
  window.addEventListener("pagehide", flushPendingFileDraftPersists);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flushPendingFileDraftPersists();
    }
  });
}

function schedulePersist(record: FileDraftRecord): void {
  if (typeof window === "undefined") return;
  ensureLifecycleFlush();
  clearPersistTimer(record);
  record.persistTimer = window.setTimeout(
    () => persistRecord(record),
    FILE_DRAFT_PERSIST_DEBOUNCE_MS,
  );
}

export function fileDraftKey(
  source: PluginFileOpenerProps["source"],
  path: string,
): string {
  return JSON.stringify([
    source.kind,
    path,
    source.threadId,
    source.environmentId,
    source.projectId,
    source.experimental_hostId ?? null,
  ]);
}

export function readFileDraftSnapshot(key: string): FileDraftSnapshot {
  return recordFor(key).snapshot;
}

export function subscribeFileDraft(
  key: string,
  listener: FileDraftListener,
): () => void {
  recordFor(key);
  let listeners = subscribers.get(key);
  if (listeners === undefined) {
    listeners = new Set();
    subscribers.set(key, listeners);
  }
  listeners.add(listener);
  return () => {
    const current = subscribers.get(key);
    if (current === undefined) return;
    current.delete(listener);
    if (current.size === 0) subscribers.delete(key);
  };
}

export function updateFileDraft(
  key: string,
  content: string,
  baseSha256: string,
): void {
  const record = recordFor(key);
  record.revision += 1;
  publish(record, {
    draft: { baseSha256, content },
    persistenceError: record.snapshot.persistenceError,
    saveState: { kind: "dirty" },
  });
  schedulePersist(record);
}

export function discardFileDraft(key: string): void {
  const record = recordFor(key);
  record.generation += 1;
  record.revision += 1;
  publish(record, {
    draft: null,
    persistenceError: record.snapshot.persistenceError,
    saveState: { kind: "clean" },
  });
  persistRecord(record);
}

/** Finish an already requested write before reading the source file again. */
export function waitForFileDraftSave(key: string): Promise<void> {
  return recordFor(key).activeSave ?? Promise.resolve();
}

export function saveFileDraft(
  key: string,
  write: (
    content: string,
    expectedSha256: string | null,
  ) => Promise<FileWriteResult>,
  overwrite = false,
): Promise<void> {
  const record = recordFor(key);
  if (record.activeSave !== null) return record.activeSave;
  const draft = record.snapshot.draft;
  if (draft === null) return Promise.resolve();

  const submittedDraft = cloneDraft(draft);
  const submittedGeneration = record.generation;
  const submittedRevision = record.revision;
  const token = Symbol(key);
  record.activeSaveToken = token;
  publish(record, {
    draft: submittedDraft,
    persistenceError: record.snapshot.persistenceError,
    saveState: { kind: "saving" },
  });

  const save = Promise.resolve()
    .then(() =>
      write(
        submittedDraft.content,
        overwrite ? null : submittedDraft.baseSha256,
      ),
    )
    .then((result) => {
      if (record.activeSaveToken !== token) return;
      if (result.outcome === "conflict") {
        const currentDraft = record.snapshot.draft;
        if (
          record.generation === submittedGeneration &&
          currentDraft !== null
        ) {
          publish(record, {
            draft: currentDraft,
            persistenceError: record.snapshot.persistenceError,
            saveState: { kind: "conflict" },
          });
        }
        return;
      }

      if (
        record.generation === submittedGeneration &&
        record.revision === submittedRevision
      ) {
        publish(record, {
          draft: null,
          persistenceError: record.snapshot.persistenceError,
          saveState: { kind: "clean" },
        });
        persistRecord(record);
        return;
      }

      const currentDraft = record.snapshot.draft;
      if (
        record.generation === submittedGeneration &&
        currentDraft !== null &&
        currentDraft.baseSha256 === submittedDraft.baseSha256
      ) {
        publish(record, {
          draft: { ...currentDraft, baseSha256: result.sha256 },
          persistenceError: record.snapshot.persistenceError,
          saveState: { kind: "dirty" },
        });
        schedulePersist(record);
      }
    })
    .catch((error) => {
      if (record.activeSaveToken !== token) return;
      const currentDraft = record.snapshot.draft;
      if (record.generation === submittedGeneration && currentDraft !== null) {
        publish(record, {
          draft: currentDraft,
          persistenceError: record.snapshot.persistenceError,
          saveState: {
            kind: "error",
            message: error instanceof Error ? error.message : "Save failed",
          },
        });
      }
    })
    .finally(() => {
      if (record.activeSaveToken === token) {
        record.activeSave = null;
        record.activeSaveToken = null;
      }
    });
  record.activeSave = save;
  return save;
}
