import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { removeThreadScopedQueries } from "./mutation-cache-effects";
import {
  threadDetailBootstrapQueryKey,
  threadQueryKey,
  threadTimelineSnapshotQueryKey,
} from "../queries/query-keys";

describe("deleted conversation cache", () => {
  it("removes all deleted-thread snapshots and bootstrap while retaining surviving branches", () => {
    const queryClient = new QueryClient();
    const deletedKeys = [
      threadQueryKey("deleted"),
      threadDetailBootstrapQueryKey("deleted"),
      threadTimelineSnapshotQueryKey("deleted", null),
      threadTimelineSnapshotQueryKey("deleted", 8),
      threadTimelineSnapshotQueryKey("deleted", 20),
    ];
    const survivor = threadTimelineSnapshotQueryKey("survivor", 8);
    for (const key of [...deletedKeys, survivor])
      queryClient.setQueryData(key, { present: true });
    removeThreadScopedQueries({ queryClient, threadId: "deleted" });
    for (const key of deletedKeys)
      expect(queryClient.getQueryData(key)).toBeUndefined();
    expect(queryClient.getQueryData(survivor)).toEqual({ present: true });
    queryClient.clear();
  });
});
