import { describe, expect, it } from "vitest";
import { setAppSettings } from "@bb/db";
import { defaultAppSettings, threadScope, turnScope } from "@bb/domain";
import {
  applyTimelineDelta,
  threadTimelineResponseSchema,
  timelineTurnSummaryDetailsResponseSchema,
  type TimelineRow,
} from "@bb/server-contract";
import { readJson } from "../helpers/json.js";
import { seedEvent, seedThreadFixture } from "../helpers/seed.js";
import { withTestHarness } from "../helpers/test-app.js";

function countUnhandledRows(rows: readonly TimelineRow[]): number {
  return rows.reduce(
    (count, row) =>
      count +
      (row.kind === "turn"
        ? countUnhandledRows(row.children ?? [])
        : row.kind === "system" &&
            row.systemKind === "operation" &&
            row.operationKind === "provider-unhandled"
          ? 1
          : 0),
    0,
  );
}

describe.each([false, true])(
  "provider/unhandled visibility (dev=%s)",
  (isDevelopment) => {
    it.each(["codex", "claude-code"])(
      "honors the setting for stored %s events in live, selected-node and expanded timelines",
      async (providerId) => {
        await withTestHarness({ isDevelopment }, async (harness) => {
          const { thread } = seedThreadFixture(harness, {
            thread: { providerId },
          });
          const base = {
            threadId: thread.id,
            providerThreadId: "provider-thread-1",
          };
          seedEvent(harness.deps, {
            ...base,
            sequence: 1,
            type: "turn/started",
            scope: turnScope("turn-1"),
            data: {},
          });
          const raw = {
            providerId,
            rawType: "item/reasoning/summaryPartAdded",
            rawEvent: {
              jsonrpc: "2.0" as const,
              method: "item/reasoning/summaryPartAdded",
              params: {
                threadId: "provider-thread-1",
                turnId: "turn-1",
                itemId: "reasoning-1",
                summaryIndex: 0,
              },
            },
          };
          seedEvent(harness.deps, {
            ...base,
            sequence: 2,
            type: "provider/unhandled",
            scope: turnScope("turn-1"),
            data: raw,
          });
          seedEvent(harness.deps, {
            ...base,
            sequence: 3,
            type: "item/completed",
            scope: turnScope("turn-1"),
            data: {
              item: {
                type: "agentMessage",
                id: "answer-1",
                text: "Answer preserved.",
              },
            },
          });
          seedEvent(harness.deps, {
            ...base,
            sequence: 4,
            type: "turn/completed",
            scope: turnScope("turn-1"),
            data: { status: "completed" },
          });
          for (let sequence = 5; sequence <= 11; sequence++) {
            seedEvent(harness.deps, {
              ...base,
              sequence,
              type: "provider/unhandled",
              scope: threadScope(),
              data: raw,
            });
          }
          const url = `/api/v1/threads/${thread.id}/timeline`;
          const readTimeline = async (query: string) => {
            const response = await harness.app.request(url + query);
            expect(response.status).toBe(200);
            return threadTimelineResponseSchema.parse(await readJson(response));
          };
          let previous = await readTimeline("");
          expect(countUnhandledRows(previous.rows)).toBe(0);
          for (const enabled of [true, false]) {
            setAppSettings(harness.db, {
              ...defaultAppSettings,
              showUnhandledProviderEvents: enabled,
            });
            const current = await readTimeline(
              `?afterSequence=${previous.maxSeq}`,
            );
            const mergedRows = current.delta
              ? applyTimelineDelta(previous.rows, current.delta)
              : current.rows;
            expect(mergedRows).not.toBeNull();
            expect(countUnhandledRows(mergedRows!)).toBe(enabled ? 7 : 0);
            const snapshot = await readTimeline(
              "?throughSequence=11&includeNestedRows=true",
            );
            expect(countUnhandledRows(snapshot.rows)).toBe(enabled ? 8 : 0);
            expect(snapshot.rows).toContainEqual(
              expect.objectContaining({
                kind: "conversation",
                role: "assistant",
                text: "Answer preserved.",
              }),
            );
            const detailsResponse = await harness.app.request(
              `${url}/turn-summary-details?turnId=turn-1&sourceSeqStart=1&sourceSeqEnd=4`,
            );
            expect(detailsResponse.status).toBe(200);
            const details = timelineTurnSummaryDetailsResponseSchema.parse(
              await readJson(detailsResponse),
            );
            expect(countUnhandledRows(details.rows)).toBe(enabled ? 1 : 0);
            previous = { ...current, rows: mergedRows!, delta: undefined };
          }
          const count = harness.db.$client
            .prepare(
              "SELECT COUNT(*) AS count FROM events WHERE thread_id = ? AND type = 'provider/unhandled'",
            )
            .get(thread.id);
          expect(count).toEqual({ count: 8 });
        });
      },
    );
  },
);
