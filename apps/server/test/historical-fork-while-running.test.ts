import type { ForkThreadRequest } from "@bb/server-contract";
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { getThread, threads } from "@bb/db";
import { turnScope } from "@bb/domain";
import { withTestHarness, type TestAppHarness } from "./helpers/test-app.js";
import {
  seedEvent,
  seedThreadFixture,
  seedThreadRuntimeState,
  seedTurnStarted,
} from "./helpers/seed.js";
import { createThreadForkFromRequest } from "../src/services/threads/thread-fork.js";

const FORK_PROMPT = "Explore the selected historical branch.";

async function seedRunningChild(h: TestAppHarness) {
  const f = seedThreadFixture(h, { thread: { status: "active" } });
  const providerThreadId = "provider-running-child";
  seedThreadRuntimeState(h.deps, {
    environmentId: f.environment.id,
    providerThreadId,
    threadId: f.thread.id,
  });
  seedTurnStarted(h.deps, {
    environmentId: f.environment.id,
    providerThreadId,
    sequence: 3,
    threadId: f.thread.id,
    turnId: "turn-parent",
  });
  seedEvent(h.deps, {
    data: {
      providerCheckpointId: "checkpoint-parent",
      providerThreadId,
      status: "completed",
    },
    environmentId: f.environment.id,
    providerThreadId,
    scope: turnScope("turn-parent"),
    sequence: 4,
    threadId: f.thread.id,
    type: "turn/completed",
  });
  seedTurnStarted(h.deps, {
    environmentId: f.environment.id,
    providerThreadId,
    sequence: 5,
    threadId: f.thread.id,
    turnId: "turn-running-child",
  });
  return f;
}

it.each(["direct", "plugin-sdk"] as const)(
  "creates a historical fork while a later turn is still running (%s)",
  async (mode) => {
    await withTestHarness({}, async (h) => {
      const f = await seedRunningChild(h);
      const request: ForkThreadRequest = {
        input: [{ mentions: [], text: FORK_PROMPT, type: "text" }],
        origin: "plugin",
        originPluginId: "chat-tree",
        originPluginOperationId: randomUUID(),
        sourceSeqEnd: 3,
        sourceThreadId: f.thread.id,
        visibility: "hidden",
      };
      if (mode === "plugin-sdk") {
        await h.pluginService.install("builtin:chat-tree", { kind: "root" });
        h.pluginService.bindSdk({ baseUrl: "http://127.0.0.1:9" });
      }
      const child =
        mode === "plugin-sdk"
          ? await h.pluginService.getApi("chat-tree")!.sdk.threads.fork(request)
          : await createThreadForkFromRequest(h.deps, request);

      expect(child.id).not.toBe(f.thread.id);
      expect(getThread(h.db, f.thread.id)?.status).toBe("active");
      expect(getThread(h.db, child.id)?.sourceThreadId).toBe(f.thread.id);
      expect(h.db.select().from(threads).all()).toHaveLength(2);
    });
  },
);
