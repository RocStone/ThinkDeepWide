// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import type { ThreadTimelineGoal } from "@bb/domain";
import { afterEach, describe, expect, it } from "vitest";
import { useThreadGoalEditor } from "./useThreadGoalEditor";

function goal(overrides: Partial<ThreadTimelineGoal> = {}): ThreadTimelineGoal {
  return {
    sourceSeq: 1,
    updatedAt: 1,
    objective: "Original Goal",
    status: "active",
    tokenBudget: null,
    tokensUsed: 0,
    timeUsedSeconds: 0,
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("useThreadGoalEditor", () => {
  it("persists a dirty draft per Thread and restores it after remount", () => {
    const projectedGoal = goal();
    const { result, unmount } = renderHook(() =>
      useThreadGoalEditor("thread-1", projectedGoal),
    );
    act(() => {
      result.current.startEditing();
      result.current.setDraft("Unsubmitted change");
    });
    expect(result.current.isDirty).toBe(true);
    unmount();

    const restored = renderHook(() =>
      useThreadGoalEditor("thread-1", projectedGoal),
    );
    expect(restored.result.current.draft).toBe("Unsubmitted change");
    expect(restored.result.current.isDirty).toBe(true);
  });

  it("preserves a dirty draft and reports conflict after an external update", () => {
    const initialGoal = goal();
    const { result, rerender } = renderHook(
      ({ projectedGoal }) => useThreadGoalEditor("thread-1", projectedGoal),
      { initialProps: { projectedGoal: initialGoal } },
    );
    act(() => {
      result.current.setDraft("Local draft");
    });

    rerender({
      projectedGoal: goal({
        sourceSeq: 2,
        objective: "External update",
        updatedAt: 2,
      }),
    });

    expect(result.current.draft).toBe("Local draft");
    expect(result.current.conflict).toBe(true);
  });

  it("clears stored draft only after the confirmed Goal is marked saved", () => {
    const projectedGoal = goal();
    const savedGoal = goal({ sourceSeq: 2, objective: "Saved Goal" });
    const { result } = renderHook(() =>
      useThreadGoalEditor("thread-1", projectedGoal),
    );
    act(() => {
      result.current.startEditing();
      result.current.setDraft("Saved Goal");
    });
    expect(
      window.localStorage.getItem("bb.thread-goal-draft:thread-1"),
    ).not.toBeNull();

    act(() => {
      result.current.markSaved(savedGoal);
    });
    expect(result.current.draft).toBe("Saved Goal");
    expect(result.current.isEditing).toBe(false);
    expect(
      window.localStorage.getItem("bb.thread-goal-draft:thread-1"),
    ).toBeNull();
  });
});
