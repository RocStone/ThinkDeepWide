import { describe, expect, it } from "vitest";
import { encodeClientTurnRequestIdNumber, threadScope } from "@bb/domain";
import { threadTimelineResponseSchema } from "@bb/server-contract";
import { readJson } from "../helpers/json.js";
import { seedEvent, seedThreadFixture } from "../helpers/seed.js";
import { withTestHarness } from "../helpers/test-app.js";

describe("historical thread timeline", () => {
  it("pages an old prefix after newer messages exceed the latest window", async () => {
    await withTestHarness(async (harness) => {
      const { environment, thread } = seedThreadFixture(harness);
      for (let sequence = 1; sequence <= 60; sequence += 1) {
        seedEvent(harness.deps, {
          threadId: thread.id,
          environmentId: environment.id,
          sequence,
          type: "client/turn/requested",
          scope: threadScope(),
          data: {
            direction: "outbound",
            source: "tell",
            initiator: "user",
            request: { method: "turn/start", params: {} },
            requestId: encodeClientTurnRequestIdNumber({ value: sequence }),
            senderThreadId: null,
            input: [
              { type: "text", text: `message ${sequence}`, mentions: [] },
            ],
            target: { kind: "new-turn" },
            execution: {
              model: "gpt-5",
              serviceTier: "default",
              reasoningLevel: "low",
              permissionMode: "full",
              source: "client/turn/requested",
            },
          },
        });
      }
      const url = `/api/v1/threads/${thread.id}/timeline`;
      const latest = threadTimelineResponseSchema.parse(
        await readJson(await harness.app.request(url)),
      );
      expect(latest.maxSeq).toBe(60);
      const snapshotResponse = await harness.app.request(
        `${url}?throughSequence=25&segmentLimit=10`,
      );
      expect(snapshotResponse.status).toBe(200);
      const snapshot = threadTimelineResponseSchema.parse(
        await readJson(snapshotResponse),
      );
      expect(snapshot.maxSeq).toBe(25);
      expect(snapshot.rows.map((row) => row.sourceSeqStart)).toEqual(
        Array.from({ length: 10 }, (_, i) => i + 16),
      );
      expect(snapshot.timelinePage.hasOlderRows).toBe(true);
      const cursor = snapshot.timelinePage.olderCursor!;
      const olderResponse = await harness.app.request(
        `${url}?throughSequence=25&segmentLimit=10&beforeAnchorSeq=${cursor.anchorSeq}&beforeAnchorId=${encodeURIComponent(cursor.anchorId)}`,
      );
      expect(olderResponse.status).toBe(200);
      const older = threadTimelineResponseSchema.parse(
        await readJson(olderResponse),
      );
      expect(older.rows.map((row) => row.sourceSeqStart)).toEqual(
        Array.from({ length: 10 }, (_, i) => i + 6),
      );
      const liveAgain = threadTimelineResponseSchema.parse(
        await readJson(await harness.app.request(url)),
      );
      expect(liveAgain).toEqual(latest);
      const empty = threadTimelineResponseSchema.parse(
        await readJson(await harness.app.request(`${url}?throughSequence=0`)),
      );
      expect(empty.maxSeq).toBe(0);
      expect(empty.rows).toEqual([]);
    });
  });

  it("rejects delta requests and unsafe integers for historical snapshots", async () => {
    await withTestHarness(async (harness) => {
      const { thread } = seedThreadFixture(harness);
      const url = `/api/v1/threads/${thread.id}/timeline`;
      for (const query of [
        "throughSequence=3&afterSequence=1",
        "throughSequence=9007199254740991",
        "throughSequence=-1",
      ]) {
        expect((await harness.app.request(`${url}?${query}`)).status).toBe(400);
      }
    });
  });
});
