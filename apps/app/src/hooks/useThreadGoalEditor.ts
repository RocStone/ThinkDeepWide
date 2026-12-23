import { useCallback, useEffect, useMemo, useState } from "react";
import type { ThreadTimelineGoal } from "@bb/domain";

const GOAL_DRAFT_STORAGE_PREFIX = "bb.thread-goal-draft:";

interface GoalDraftState {
  baseObjective: string;
  baseSourceSeq: number | null;
  text: string;
}

interface StoredGoalDraft extends GoalDraftState {
  version: 1;
}

function storageKey(threadId: string): string {
  return `${GOAL_DRAFT_STORAGE_PREFIX}${threadId}`;
}

function stateFromGoal(goal: ThreadTimelineGoal | null): GoalDraftState {
  return {
    baseObjective: goal?.objective ?? "",
    baseSourceSeq: goal?.sourceSeq ?? null,
    text: goal?.objective ?? "",
  };
}

function readStoredDraft(threadId: string): GoalDraftState | null {
  try {
    const raw = window.localStorage.getItem(storageKey(threadId));
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as Partial<StoredGoalDraft>;
    if (
      parsed.version !== 1 ||
      typeof parsed.baseObjective !== "string" ||
      (parsed.baseSourceSeq !== null &&
        typeof parsed.baseSourceSeq !== "number") ||
      typeof parsed.text !== "string"
    ) {
      return null;
    }
    return {
      baseObjective: parsed.baseObjective,
      baseSourceSeq: parsed.baseSourceSeq,
      text: parsed.text,
    };
  } catch {
    return null;
  }
}

function writeStoredDraft(threadId: string, state: GoalDraftState): void {
  try {
    if (state.text === state.baseObjective) {
      window.localStorage.removeItem(storageKey(threadId));
      return;
    }
    const stored: StoredGoalDraft = { version: 1, ...state };
    window.localStorage.setItem(storageKey(threadId), JSON.stringify(stored));
  } catch {
    // Goal editing still works when storage is unavailable.
  }
}

export interface ThreadGoalEditorState {
  cancelEditing: () => void;
  conflict: boolean;
  discardDraft: () => void;
  draft: string;
  isDirty: boolean;
  isEditing: boolean;
  markSaved: (goal: ThreadTimelineGoal) => void;
  setDraft: (text: string) => void;
  startEditing: () => void;
}

export function useThreadGoalEditor(
  threadId: string,
  goal: ThreadTimelineGoal | null,
): ThreadGoalEditorState {
  const [drafts, setDrafts] = useState<Record<string, GoalDraftState>>({});
  const [editingThreadIds, setEditingThreadIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const current = useMemo(
    () => drafts[threadId] ?? readStoredDraft(threadId) ?? stateFromGoal(goal),
    [drafts, goal, threadId],
  );
  const isDirty = current.text !== current.baseObjective;
  const conflict =
    isDirty &&
    current.baseSourceSeq !== (goal?.sourceSeq ?? null) &&
    current.text !== (goal?.objective ?? "");

  useEffect(() => {
    setDrafts((all) => {
      const existing = all[threadId] ?? readStoredDraft(threadId);
      if (existing?.text !== existing?.baseObjective) {
        return existing === undefined ? all : { ...all, [threadId]: existing };
      }
      const next = stateFromGoal(goal);
      if (
        existing?.baseSourceSeq === next.baseSourceSeq &&
        existing?.text === next.text
      ) {
        return all;
      }
      return { ...all, [threadId]: next };
    });
  }, [goal, threadId]);

  const setDraft = useCallback(
    (text: string) => {
      setDrafts((all) => {
        const base =
          all[threadId] ?? readStoredDraft(threadId) ?? stateFromGoal(goal);
        const next = { ...base, text };
        writeStoredDraft(threadId, next);
        return { ...all, [threadId]: next };
      });
    },
    [goal, threadId],
  );

  const startEditing = useCallback(() => {
    setDrafts((all) =>
      all[threadId] === undefined
        ? {
            ...all,
            [threadId]: readStoredDraft(threadId) ?? stateFromGoal(goal),
          }
        : all,
    );
    setEditingThreadIds((currentIds) => new Set(currentIds).add(threadId));
  }, [goal, threadId]);

  const cancelEditing = useCallback(() => {
    setEditingThreadIds((currentIds) => {
      const next = new Set(currentIds);
      next.delete(threadId);
      return next;
    });
  }, [threadId]);

  const discardDraft = useCallback(() => {
    const next = stateFromGoal(goal);
    try {
      window.localStorage.removeItem(storageKey(threadId));
    } catch {
      // Keep the in-memory reset even when storage is unavailable.
    }
    setDrafts((all) => ({ ...all, [threadId]: next }));
  }, [goal, threadId]);

  const markSaved = useCallback(
    (savedGoal: ThreadTimelineGoal) => {
      try {
        window.localStorage.removeItem(storageKey(threadId));
      } catch {
        // The authoritative cache still updates when storage is unavailable.
      }
      setDrafts((all) => ({
        ...all,
        [threadId]: stateFromGoal(savedGoal),
      }));
      setEditingThreadIds((currentIds) => {
        const next = new Set(currentIds);
        next.delete(threadId);
        return next;
      });
    },
    [threadId],
  );

  return {
    cancelEditing,
    conflict,
    discardDraft,
    draft: current.text,
    isDirty,
    isEditing: editingThreadIds.has(threadId),
    markSaved,
    setDraft,
    startEditing,
  };
}
