import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { PromptTextMention } from "@bb/domain";
import type { PromptDraftAttachment, PromptDraftState } from "@bb/client-core";
import {
  appendQuoteAndAttachmentsToDraft,
  arePromptDraftStatesEqual,
  emptyPromptDraftState,
  isPromptDraftEmpty,
  parsePromptDraftStorage,
  serializePromptDraftStorage,
} from "@bb/client-core";

const PROMPT_DRAFT_STORAGE_PREFIX = "bb.promptbox.contents";
const PROMPT_DRAFT_STORAGE_VERSION = "3";
const PROMPT_DRAFT_PERSIST_DEBOUNCE_MS = 250;

export type PromptDraftScope =
  | { kind: "automation-edit"; automationId: string }
  | { kind: "new-thread" }
  | { kind: "plugin-new-thread"; key: string }
  | { kind: "tree"; projectId: string; rootThreadId: string }
  | {
      kind: "tree-node";
      projectId: string;
      rootThreadId: string;
      nodeId: string | null;
    }
  | { kind: "thread"; projectId: string; threadId: string };

interface PromptDraftCacheEntry {
  rawValue: string | null;
  draft: PromptDraftState;
  restoredOperationIds: readonly string[];
}

interface PromptDraftChange {
  storageKey: string;
  draft: PromptDraftState;
}

type PromptDraftListener = (change?: PromptDraftChange) => void;

interface PromptDraftWriteOptions {
  persist: "immediate" | "deferred";
  restoredOperationId?: string;
}

const EMPTY_PROMPT_DRAFT = emptyPromptDraftState();
const promptDraftCache = new Map<string, PromptDraftCacheEntry>();
const promptDraftSubscribers = new Map<string, Set<PromptDraftListener>>();
const pendingPromptDraftStorageKeys = new Set<string>();
const promptDraftPersistTimers = new Map<string, number>();
let promptDraftStorageObserverInitialized = false;

function normalizeStorageSegment(value: string): string {
  return encodeURIComponent(value.trim());
}

function restoredOperations(rawValue: string | null): string[] {
  try {
    const value: unknown = JSON.parse(rawValue ?? "null");
    const ids: unknown =
      typeof value === "object" && value !== null
        ? (Reflect.get(value, "thinkdeepwideRestoredOperations") ??
          Reflect.get(value, "chattreeRestoredOperations"))
        : null;
    return Array.isArray(ids)
      ? ids.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
}

function readPromptDraft(storageKey: string | null): PromptDraftState {
  if (!storageKey || typeof window === "undefined") {
    return EMPTY_PROMPT_DRAFT;
  }

  if (pendingPromptDraftStorageKeys.has(storageKey)) {
    return promptDraftCache.get(storageKey)?.draft ?? EMPTY_PROMPT_DRAFT;
  }

  const rawValue = window.localStorage.getItem(storageKey);
  const cachedEntry = promptDraftCache.get(storageKey);
  if (cachedEntry && cachedEntry.rawValue === rawValue) {
    return cachedEntry.draft;
  }

  const draft = parsePromptDraftStorage(rawValue);
  promptDraftCache.set(storageKey, {
    rawValue,
    draft,
    restoredOperationIds: restoredOperations(rawValue),
  });
  return draft;
}

function emitPromptDraftChange(
  storageKey: string,
  change?: PromptDraftChange,
): void {
  if (storageKey.startsWith(`${PROMPT_DRAFT_STORAGE_PREFIX}-tree:`)) {
    const [, project, root] = storageKey.split(":");
    if (project !== undefined && root !== undefined) {
      emitPromptDraftChange(
        `${PROMPT_DRAFT_STORAGE_PREFIX}-${project}-${root}-${PROMPT_DRAFT_STORAGE_VERSION}`,
        change,
      );
    }
  }
  const listeners = promptDraftSubscribers.get(storageKey);
  if (!listeners || listeners.size === 0) return;

  for (const listener of listeners) {
    listener(change);
  }
}

function clearPromptDraftPersistTimer(storageKey: string): void {
  const timerId = promptDraftPersistTimers.get(storageKey);
  if (timerId === undefined || typeof window === "undefined") return;

  window.clearTimeout(timerId);
  promptDraftPersistTimers.delete(storageKey);
}

function persistPromptDraftCache(storageKey: string): void {
  if (typeof window === "undefined") return;

  clearPromptDraftPersistTimer(storageKey);
  pendingPromptDraftStorageKeys.delete(storageKey);

  const cachedEntry = promptDraftCache.get(storageKey);
  if (!cachedEntry) {
    window.localStorage.removeItem(storageKey);
    return;
  }

  const serialized =
    cachedEntry.restoredOperationIds.length > 0
      ? JSON.stringify({
          ...cachedEntry.draft,
          thinkdeepwideRestoredOperations: cachedEntry.restoredOperationIds,
        })
      : serializePromptDraftStorage(cachedEntry.draft);
  cachedEntry.rawValue = serialized;
  if (serialized === null) {
    window.localStorage.removeItem(storageKey);
    return;
  }

  try {
    window.localStorage.setItem(storageKey, serialized);
  } catch (error) {
    cachedEntry.rawValue = readStoredPromptDraftValue(storageKey);
    console.warn(
      `[prompt-draft] could not persist draft for ${storageKey}; keeping it in memory only`,
      error,
    );
  }
}

function readStoredPromptDraftValue(storageKey: string): string | null {
  try {
    return window.localStorage.getItem(storageKey);
  } catch {
    return null;
  }
}

function schedulePromptDraftPersist(storageKey: string): void {
  if (typeof window === "undefined") return;

  clearPromptDraftPersistTimer(storageKey);
  pendingPromptDraftStorageKeys.add(storageKey);
  const timerId = window.setTimeout(() => {
    persistPromptDraftCache(storageKey);
  }, PROMPT_DRAFT_PERSIST_DEBOUNCE_MS);
  promptDraftPersistTimers.set(storageKey, timerId);
}

function flushPendingPromptDraftPersists(): void {
  for (const storageKey of Array.from(pendingPromptDraftStorageKeys)) {
    persistPromptDraftCache(storageKey);
  }
}

function ensurePromptDraftStorageObserver(): void {
  if (promptDraftStorageObserverInitialized || typeof window === "undefined") {
    return;
  }

  promptDraftStorageObserverInitialized = true;
  window.addEventListener("storage", (event) => {
    if (!event.key) return;
    if (pendingPromptDraftStorageKeys.has(event.key)) return;
    promptDraftCache.delete(event.key);
    emitPromptDraftChange(event.key);
  });
  window.addEventListener("pagehide", flushPendingPromptDraftPersists);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flushPendingPromptDraftPersists();
    }
  });
}

function subscribePromptDraft(
  storageKey: string | null,
  listener: PromptDraftListener,
): () => void {
  if (!storageKey) {
    return () => {};
  }

  ensurePromptDraftStorageObserver();

  let listeners = promptDraftSubscribers.get(storageKey);
  if (!listeners) {
    listeners = new Set();
    promptDraftSubscribers.set(storageKey, listeners);
  }

  listeners.add(listener);
  return () => {
    const existingListeners = promptDraftSubscribers.get(storageKey);
    if (!existingListeners) return;

    existingListeners.delete(listener);
    if (existingListeners.size === 0) {
      promptDraftSubscribers.delete(storageKey);
    }
  };
}

function writePromptDraft(
  storageKey: string | null,
  value: PromptDraftState,
  options: PromptDraftWriteOptions = { persist: "immediate" },
): void {
  if (!storageKey || typeof window === "undefined") return;

  readPromptDraft(storageKey);
  const restoredOperationIds = new Set(
    promptDraftCache.get(storageKey)?.restoredOperationIds,
  );
  if (options.restoredOperationId !== undefined) {
    restoredOperationIds.add(options.restoredOperationId);
  }
  promptDraftCache.set(storageKey, {
    rawValue: null,
    draft: isPromptDraftEmpty(value) ? EMPTY_PROMPT_DRAFT : value,
    restoredOperationIds: [...restoredOperationIds],
  });
  if (options.persist === "deferred") {
    schedulePromptDraftPersist(storageKey);
  } else {
    persistPromptDraftCache(storageKey);
  }
  emitPromptDraftChange(storageKey, { storageKey, draft: value });
}

function restorePromptDraftIfEmpty(
  storageKey: string | null,
  value: PromptDraftState,
): boolean {
  if (
    !storageKey ||
    typeof window === "undefined" ||
    isPromptDraftEmpty(value)
  ) {
    return false;
  }

  if (!isPromptDraftEmpty(readPromptDraft(storageKey))) {
    return false;
  }

  writePromptDraft(storageKey, value);
  return true;
}

function addQuoteToPromptDraft(
  storageKey: string,
  text: string,
  attachments: readonly PromptDraftAttachment[] = [],
): void {
  const currentDraft = readPromptDraft(storageKey);
  const nextDraft = appendQuoteAndAttachmentsToDraft(
    currentDraft,
    text,
    attachments,
  );
  if (nextDraft === currentDraft) {
    return;
  }

  writePromptDraft(storageKey, nextDraft);
}

function getPromptDraftStorageKey(scope: PromptDraftScope): string {
  if (scope.kind === "automation-edit") {
    const normalizedAutomationId = normalizeStorageSegment(scope.automationId);
    return `${PROMPT_DRAFT_STORAGE_PREFIX}-automation-edit-${normalizedAutomationId}-${PROMPT_DRAFT_STORAGE_VERSION}`;
  }
  if (scope.kind === "new-thread") {
    return `${PROMPT_DRAFT_STORAGE_PREFIX}-draft-${PROMPT_DRAFT_STORAGE_VERSION}`;
  }
  if (scope.kind === "plugin-new-thread") {
    const normalizedKey = normalizeStorageSegment(scope.key);
    return `${PROMPT_DRAFT_STORAGE_PREFIX}-plugin-draft-${normalizedKey}-${PROMPT_DRAFT_STORAGE_VERSION}`;
  }
  const normalizedProjectId = normalizeStorageSegment(scope.projectId);
  if (scope.kind === "tree" || scope.kind === "tree-node") {
    const root = normalizeStorageSegment(scope.rootThreadId);
    const node =
      scope.kind === "tree"
        ? "shared"
        : scope.nodeId === null
          ? "empty"
          : `node-${normalizeStorageSegment(scope.nodeId)}`;
    return `${PROMPT_DRAFT_STORAGE_PREFIX}-tree:${normalizedProjectId}:${root}:${node}:${PROMPT_DRAFT_STORAGE_VERSION}`;
  }
  const normalizedThreadId = normalizeStorageSegment(scope.threadId);
  return `${PROMPT_DRAFT_STORAGE_PREFIX}-${normalizedProjectId}-${normalizedThreadId}-${PROMPT_DRAFT_STORAGE_VERSION}`;
}

export function getPromptDraftAccessor(scope: PromptDraftScope): {
  storageKey: string;
  getCurrent: () => PromptDraftState;
  subscribe: (listener: () => void) => () => void;
  setDraft: (draft: PromptDraftState) => void;
  addQuote: (
    text: string,
    attachments?: readonly PromptDraftAttachment[],
  ) => void;
} {
  const storageKey = getPromptDraftStorageKey(scope);
  return {
    storageKey,
    getCurrent: () => readPromptDraft(storageKey),
    subscribe: (listener) => subscribePromptDraft(storageKey, listener),
    setDraft: (draft) => writePromptDraft(storageKey, draft),
    addQuote: (text, attachments) =>
      addQuoteToPromptDraft(storageKey, text, attachments),
  };
}

export function restorePromptDraftAfterRewind(input: {
  source: PromptDraftScope;
  destination: PromptDraftScope;
  operationId: string;
  prompt: string;
  separator: string;
}): boolean {
  const sourceKey = getPromptDraftStorageKey(input.source);
  const destinationKey = getPromptDraftStorageKey(input.destination);
  const destination = readPromptDraft(destinationKey);
  for (const key of new Set([
    ...Object.keys(window.localStorage),
    ...promptDraftCache.keys(),
  ])) {
    if (!key.startsWith(PROMPT_DRAFT_STORAGE_PREFIX)) continue;
    readPromptDraft(key);
    if (
      promptDraftCache
        .get(key)
        ?.restoredOperationIds.includes(input.operationId)
    )
      return false;
  }
  if (
    promptDraftCache
      .get(destinationKey)
      ?.restoredOperationIds.includes(input.operationId)
  )
    return false;
  const drafts =
    sourceKey === destinationKey
      ? [destination]
      : [readPromptDraft(sourceKey), destination];
  const existing = drafts.filter((draft) => !isPromptDraftEmpty(draft));
  let text = input.prompt;
  const mentions: PromptTextMention[] = [];
  const attachments: PromptDraftAttachment[] = [];
  const attachmentPaths = new Set<string>();
  if (existing.length > 0) text += `\n${input.separator}`;
  for (const draft of existing) {
    if (draft.text.length > 0) {
      text += "\n";
      const offset = text.length;
      mentions.push(
        ...draft.mentions.map((mention) => ({
          ...mention,
          start: mention.start + offset,
          end: mention.end + offset,
        })),
      );
      text += draft.text;
    }
    for (const attachment of draft.attachments) {
      if (attachmentPaths.has(attachment.path)) continue;
      attachmentPaths.add(attachment.path);
      attachments.push(attachment);
    }
  }
  writePromptDraft(
    destinationKey,
    { text, mentions, attachments },
    {
      persist: "immediate",
      restoredOperationId: input.operationId,
    },
  );
  return true;
}

export function removePluginPromptDraftMentions(
  pluginId: string,
  itemIds: readonly string[],
): void {
  if (typeof window === "undefined" || itemIds.length === 0) return;
  const removed = new Set(itemIds);
  const keys = new Set([
    ...Object.keys(window.localStorage),
    ...promptDraftCache.keys(),
  ]);
  for (const key of keys) {
    if (!key.startsWith(PROMPT_DRAFT_STORAGE_PREFIX)) continue;
    const draft = readPromptDraft(key);
    const mentions = draft.mentions.filter(
      ({ resource }) =>
        resource.kind !== "plugin" ||
        resource.pluginId !== pluginId ||
        !removed.has(resource.itemId),
    );
    if (mentions.length !== draft.mentions.length)
      writePromptDraft(key, { ...draft, mentions });
  }
}

function operationDraftKey(pluginId: string, operationId: string): string {
  return `thinkdeepwide.draft-operation:${encodeURIComponent(pluginId)}:${encodeURIComponent(operationId)}`;
}

function legacyOperationDraftKey(
  pluginId: string,
  operationId: string,
): string {
  return `chattree.draft-operation:${encodeURIComponent(pluginId)}:${encodeURIComponent(operationId)}`;
}

export function preservePromptDraftForOperation(
  pluginId: string,
  operationId: string,
  scope: PromptDraftScope,
): void {
  const key = operationDraftKey(pluginId, operationId);
  if (
    window.localStorage.getItem(key) !== null ||
    window.localStorage.getItem(
      legacyOperationDraftKey(pluginId, operationId),
    ) !== null
  )
    return;
  const accessor = getPromptDraftAccessor(scope);
  accessor.setDraft(accessor.getCurrent());
  window.localStorage.setItem(key, JSON.stringify(scope));
}

export function preservedPromptDraftScope(
  pluginId: string,
  operationId: string,
  fallback: PromptDraftScope,
): PromptDraftScope {
  try {
    const value: unknown = JSON.parse(
      window.localStorage.getItem(operationDraftKey(pluginId, operationId)) ??
        window.localStorage.getItem(
          legacyOperationDraftKey(pluginId, operationId),
        ) ??
        "null",
    );
    if (typeof value !== "object" || value === null) return fallback;
    const kind = Reflect.get(value, "kind");
    const projectId = Reflect.get(value, "projectId");
    if (typeof projectId !== "string") return fallback;
    const rootThreadId = Reflect.get(value, "rootThreadId");
    const nodeId = Reflect.get(value, "nodeId");
    const threadId = Reflect.get(value, "threadId");
    if (kind === "thread" && typeof threadId === "string")
      return { kind, projectId, threadId };
    if (typeof rootThreadId !== "string") return fallback;
    if (kind === "tree") return { kind, projectId, rootThreadId };
    if (kind === "tree-node" && (nodeId === null || typeof nodeId === "string"))
      return { kind, projectId, rootThreadId, nodeId };
    return fallback;
  } catch {
    return fallback;
  }
}

export function usePromptDraftStorage(scope: PromptDraftScope) {
  const storageKey = getPromptDraftStorageKey(scope);
  const draft = useSyncExternalStore(
    useCallback(
      (listener) => subscribePromptDraft(storageKey, listener),
      [storageKey],
    ),
    useCallback(() => readPromptDraft(storageKey), [storageKey]),
    () => EMPTY_PROMPT_DRAFT,
  );

  const setDraftAndPersist = useCallback(
    (nextDraft: PromptDraftState) => {
      writePromptDraft(storageKey, nextDraft);
    },
    [storageKey],
  );

  const getCurrent = useCallback((): PromptDraftState => {
    return readPromptDraft(storageKey);
  }, [storageKey]);

  const subscribe = useCallback(
    (listener: () => void) => subscribePromptDraft(storageKey, listener),
    [storageKey],
  );

  const setTextAndMentions = useCallback(
    (nextText: string, nextMentions: PromptTextMention[]) => {
      writePromptDraft(
        storageKey,
        {
          ...readPromptDraft(storageKey),
          text: nextText,
          mentions: nextMentions,
        },
        { persist: "deferred" },
      );
    },
    [storageKey],
  );

  const addAttachment = useCallback(
    (attachment: PromptDraftAttachment) => {
      const currentDraft = readPromptDraft(storageKey);
      const alreadyExists = currentDraft.attachments.some(
        (existingAttachment) => existingAttachment.path === attachment.path,
      );
      if (alreadyExists) return;

      writePromptDraft(storageKey, {
        ...currentDraft,
        attachments: [...currentDraft.attachments, attachment],
      });
    },
    [storageKey],
  );

  const removeAttachment = useCallback(
    (path: string) => {
      const currentDraft = readPromptDraft(storageKey);
      const nextAttachments = currentDraft.attachments.filter(
        (attachment) => attachment.path !== path,
      );
      if (nextAttachments.length === currentDraft.attachments.length) {
        return;
      }

      writePromptDraft(storageKey, {
        ...currentDraft,
        attachments: nextAttachments,
      });
    },
    [storageKey],
  );

  const addQuote = useCallback(
    (text: string, attachments?: readonly PromptDraftAttachment[]) =>
      addQuoteToPromptDraft(storageKey, text, attachments),
    [storageKey],
  );

  const clear = useCallback(() => {
    setDraftAndPersist(EMPTY_PROMPT_DRAFT);
  }, [setDraftAndPersist]);

  const clearIfCurrentMatches = useCallback(
    (expectedDraft: PromptDraftState): boolean => {
      if (
        !arePromptDraftStatesEqual(readPromptDraft(storageKey), expectedDraft)
      ) {
        return false;
      }

      setDraftAndPersist(EMPTY_PROMPT_DRAFT);
      return true;
    },
    [setDraftAndPersist, storageKey],
  );

  const setAttachments = useCallback(
    (attachments: PromptDraftAttachment[]) => {
      writePromptDraft(storageKey, {
        ...readPromptDraft(storageKey),
        attachments,
      });
    },
    [storageKey],
  );

  const restoreIfEmpty = useCallback(
    (nextDraft: PromptDraftState) => {
      restorePromptDraftIfEmpty(storageKey, nextDraft);
    },
    [storageKey],
  );

  return useMemo(
    () => ({
      storageKey,
      getCurrent,
      subscribe,
      value: draft.text,
      text: draft.text,
      mentions: draft.mentions,
      attachments: draft.attachments,
      setDraft: setDraftAndPersist,
      setTextAndMentions,
      setAttachments,
      addAttachment,
      removeAttachment,
      addQuote,
      clear,
      clearIfCurrentMatches,
      restoreIfEmpty,
    }),
    [
      addAttachment,
      addQuote,
      clear,
      clearIfCurrentMatches,
      draft.attachments,
      draft.mentions,
      draft.text,
      getCurrent,
      removeAttachment,
      restoreIfEmpty,
      setAttachments,
      setDraftAndPersist,
      setTextAndMentions,
      storageKey,
      subscribe,
    ],
  );
}

export function usePromptDraftHasInput(scope: PromptDraftScope): boolean {
  const storageKey = getPromptDraftStorageKey(scope);
  const treePrefix =
    scope.kind === "thread"
      ? getTreeDraftPrefix(scope.projectId, scope.threadId)
      : undefined;

  return useSyncExternalStore(
    useCallback(
      (listener) => subscribePromptDraft(storageKey, listener),
      [storageKey],
    ),
    useCallback(
      () => readPromptDraftPresenceBit(storageKey, treePrefix) === "1",
      [storageKey, treePrefix],
    ),
    () => false,
  );
}

interface PromptDraftThreadRef {
  id: string;
  projectId: string;
}

interface PromptDraftThreadSubscription {
  storageKey: string;
  threadId: string;
  treePrefix: string;
}

function getEmptyPresenceSnapshot(): string {
  return "";
}

function getTreeDraftPrefix(projectId: string, threadId: string): string {
  return `${PROMPT_DRAFT_STORAGE_PREFIX}-tree:${normalizeStorageSegment(projectId)}:${normalizeStorageSegment(threadId)}:`;
}

function readPromptDraftPresenceBit(
  storageKey: string,
  treePrefix?: string,
  change?: PromptDraftChange,
): "0" | "1" {
  const read = (key: string) =>
    change?.storageKey === key &&
    promptDraftCache.get(key)?.draft === change.draft
      ? change.draft
      : readPromptDraft(key);
  if (!isPromptDraftEmpty(read(storageKey))) return "1";
  if (treePrefix === undefined || typeof window === "undefined") return "0";
  const keys = new Set([
    ...Object.keys(window.localStorage),
    ...promptDraftCache.keys(),
  ]);
  for (const key of keys) {
    if (key.startsWith(treePrefix) && !isPromptDraftEmpty(read(key)))
      return "1";
  }
  return "0";
}

function createPromptDraftPresenceStore(
  subscriptions: readonly PromptDraftThreadSubscription[],
): {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => string;
} {
  let bits: ("0" | "1")[] | null = null;
  let snapshot: string | null = null;
  const refresh = (): string => {
    bits = subscriptions.map(({ storageKey, treePrefix }) =>
      readPromptDraftPresenceBit(storageKey, treePrefix),
    );
    snapshot = bits.join("");
    return snapshot;
  };
  return {
    getSnapshot: () => snapshot ?? refresh(),
    subscribe: (listener) => {
      snapshot = null;
      bits = null;
      const unsubscribe = subscriptions.map(
        ({ storageKey, treePrefix }, index) =>
          subscribePromptDraft(storageKey, (change) => {
            const bit = readPromptDraftPresenceBit(
              storageKey,
              treePrefix,
              change,
            );
            if (bits !== null && bits[index] === bit) return;
            if (bits === null) {
              refresh();
            } else {
              bits[index] = bit;
              snapshot = bits.join("");
            }
            listener();
          }),
      );
      return () => {
        for (const stopListening of unsubscribe) {
          stopListening();
        }
      };
    },
  };
}

export function usePromptDraftInputThreadIds(
  threads: readonly PromptDraftThreadRef[],
): ReadonlySet<string> {
  const subscriptions = useMemo<PromptDraftThreadSubscription[]>(() => {
    const seenStorageKeys = new Set<string>();
    const next: PromptDraftThreadSubscription[] = [];
    for (const thread of threads) {
      const storageKey = getPromptDraftStorageKey({
        kind: "thread",
        projectId: thread.projectId,
        threadId: thread.id,
      });
      if (!storageKey || seenStorageKeys.has(storageKey)) continue;

      seenStorageKeys.add(storageKey);
      next.push({
        storageKey,
        threadId: thread.id,
        treePrefix: getTreeDraftPrefix(thread.projectId, thread.id),
      });
    }
    return next;
  }, [threads]);

  const presenceStore = useMemo(
    () => createPromptDraftPresenceStore(subscriptions),
    [subscriptions],
  );
  const presenceSnapshot = useSyncExternalStore(
    presenceStore.subscribe,
    presenceStore.getSnapshot,
    getEmptyPresenceSnapshot,
  );

  return useMemo(() => {
    const threadIds = new Set<string>();
    subscriptions.forEach(({ threadId }, index) => {
      if (presenceSnapshot[index] === "1") {
        threadIds.add(threadId);
      }
    });
    return threadIds;
  }, [presenceSnapshot, subscriptions]);
}
