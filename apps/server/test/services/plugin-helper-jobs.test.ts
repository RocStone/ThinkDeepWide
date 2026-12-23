import { afterEach, describe, expect, it, vi } from "vitest";
import {
  appendStoredThreadEvent,
  createConnection,
  createProject,
  createThread,
  migrate,
  noopNotifier,
  pluginHelperJobs,
  upsertHost,
  type DbConnection,
} from "@bb/db";
import { and, eq } from "drizzle-orm";
import {
  formatClientTurnRequestIdSuffix,
  threadScope,
  turnScope,
} from "@bb/domain";
import type { LoggedWorkSessionDeps } from "../../src/types.js";
import {
  cancelPluginHelperJobsForNodes,
  getQuickSummaryJob,
  getFinalEnrichmentJob,
  startFinalEnrichmentJob,
  startQuickSummaryJob,
} from "../../src/services/ai/plugin-helper-jobs.js";

const inferenceMocks = vi.hoisted(() => ({
  complete: vi.fn(),
}));
const PROVIDER_THREAD_ID = "provider-plugin-helper-jobs";

vi.mock("../../src/services/ai/inference.js", () => ({
  inferenceCompleteWithUsage: inferenceMocks.complete,
}));

function createDeps(db: DbConnection): LoggedWorkSessionDeps {
  return {
    db,
    config: {
      inferenceModel: "codex/gpt-5.6-luna",
      inferenceFallbackModel: "codex/gpt-5.5",
    },
  } as LoggedWorkSessionDeps;
}

function appendAgentMessage(args: {
  db: DbConnection;
  text: string;
  threadId: string;
  turnId: string;
}): number {
  return appendStoredThreadEvent(args.db, noopNotifier, {
    threadId: args.threadId,
    scope: turnScope(args.turnId),
    type: "item/completed",
    data: {
      providerThreadId: PROVIDER_THREAD_ID,
      item: {
        type: "agentMessage",
        id: `message-${args.turnId}-${args.text.length}`,
        text: args.text,
      },
    },
  });
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve(value: T): void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function createHelperThread(db: DbConnection, providerId = "codex") {
  const host = upsertHost(db, noopNotifier, {
    id: "plugin-helper-jobs-cancel-host",
    name: "Plugin Helper Jobs Cancel Host",
    type: "persistent",
  });
  const { project } = createProject(db, noopNotifier, {
    name: "Plugin Helper Jobs Cancel Project",
    source: {
      type: "local_path",
      hostId: host.id,
      path: "/tmp/plugin-helper-jobs-cancel-project",
    },
  });
  return createThread(db, noopNotifier, {
    projectId: project.id,
    providerId,
    status: "active",
  });
}

function appendAcceptedDirectTurn(args: {
  db: DbConnection;
  text: string;
  threadId: string;
  turnId: string;
  requestId: string;
}): void {
  appendStoredThreadEvent(args.db, noopNotifier, {
    threadId: args.threadId,
    scope: threadScope(),
    type: "client/turn/requested",
    data: {
      direction: "outbound",
      source: "tell",
      initiator: "user",
      senderThreadId: null,
      requestId: args.requestId,
      input: [{ type: "text", text: args.text, mentions: [] }],
      target: { kind: "new-turn" },
      request: { method: "turn/start", params: {} },
      execution: {
        model: "gpt-5",
        reasoningLevel: "medium",
        permissionMode: "workspace-write",
        source: "client/turn/requested",
        serviceTier: "default",
      },
    },
  });
  appendStoredThreadEvent(args.db, noopNotifier, {
    threadId: args.threadId,
    scope: turnScope(args.turnId),
    type: "turn/input/accepted",
    data: {
      providerThreadId: PROVIDER_THREAD_ID,
      clientRequestId: args.requestId,
    },
  });
}

afterEach(() => {
  inferenceMocks.complete.mockReset();
});

describe("startFinalEnrichmentJob", () => {
  it.each(["codex", "grok"])(
    "reads only bounded formal answers for %s through the indexed event query",
    async (providerId) => {
      inferenceMocks.complete.mockResolvedValue({
        model: "test/mock-model",
        usage: {
          cachedInputTokens: null,
          inputTokens: null,
          outputTokens: null,
          totalTokens: null,
        },
        value: { detail: undefined, labelCandidates: [], summary: "Summary" },
      });

      const db = createConnection(":memory:");
      try {
        migrate(db);
        const host = upsertHost(db, noopNotifier, {
          id: "plugin-helper-jobs-host",
          name: "Plugin Helper Jobs Host",
          type: "persistent",
        });
        const { project } = createProject(db, noopNotifier, {
          name: "Plugin Helper Jobs Project",
          source: {
            type: "local_path",
            hostId: host.id,
            path: "/tmp/plugin-helper-jobs-project",
          },
        });
        const thread = createThread(db, noopNotifier, {
          projectId: project.id,
          providerId,
          status: "active",
        });
        const targetTurnId = "turn-target";
        const requestId = formatClientTurnRequestIdSuffix({
          suffix: "23456789ab",
        });
        const firstFormalAnswer = "target formal answer";
        const unicodeBoundaryAnswer = `${"a".repeat(7_977)}${"🙂".repeat(3)}`;
        const formalAnswer = `${firstFormalAnswer}\n${unicodeBoundaryAnswer}`;
        const truncatedFormalAnswer = `${Array.from(formalAnswer)
          .slice(0, 7_999)
          .join("")}…`;

        appendStoredThreadEvent(db, noopNotifier, {
          threadId: thread.id,
          scope: threadScope(),
          type: "client/turn/requested",
          data: {
            direction: "outbound",
            source: "tell",
            initiator: "user",
            senderThreadId: null,
            requestId,
            input: [
              { type: "text", text: "Summarize this result", mentions: [] },
            ],
            target: { kind: "new-turn" },
            request: { method: "turn/start", params: {} },
            execution: {
              model: "gpt-5",
              reasoningLevel: "medium",
              permissionMode: "workspace-write",
              source: "client/turn/requested",
              serviceTier: "default",
            },
          },
        });
        appendStoredThreadEvent(db, noopNotifier, {
          threadId: thread.id,
          scope: turnScope(targetTurnId),
          type: "turn/started",
          data: { providerThreadId: PROVIDER_THREAD_ID },
        });
        appendStoredThreadEvent(db, noopNotifier, {
          threadId: thread.id,
          scope: turnScope(targetTurnId),
          type: "turn/input/accepted",
          data: {
            providerThreadId: PROVIDER_THREAD_ID,
            clientRequestId: requestId,
          },
        });
        appendAgentMessage({
          db,
          text: "other turn answer",
          threadId: thread.id,
          turnId: "turn-other",
        });
        appendStoredThreadEvent(db, noopNotifier, {
          threadId: thread.id,
          scope: turnScope(targetTurnId),
          type: "item/completed",
          data: {
            providerThreadId: PROVIDER_THREAD_ID,
            item: {
              type: "commandExecution",
              id: "command-target",
              command: "pnpm test",
              cwd: "/tmp/plugin-helper-jobs-project",
              status: "completed",
              approvalStatus: null,
              aggregatedOutput: "tool output",
              exitCode: 0,
              durationMs: 1,
            },
          },
        });
        db.$client
          .prepare(
            `INSERT INTO events (
            id, thread_id, environment_id, scope_kind, turn_id,
            provider_thread_id, sequence, type, item_id, item_kind,
            parent_tool_call_id, data, created_at
          ) VALUES (?, ?, NULL, 'turn', ?, NULL, ?, 'item/completed', ?, 'agentMessage', NULL, ?, ?)`,
          )
          .run(
            "malformed-agent-message",
            thread.id,
            targetTurnId,
            6,
            "malformed-message",
            "{",
            Date.now(),
          );
        appendAgentMessage({
          db,
          text: firstFormalAnswer,
          threadId: thread.id,
          turnId: targetTurnId,
        });
        appendAgentMessage({
          db,
          text: unicodeBoundaryAnswer,
          threadId: thread.id,
          turnId: targetTurnId,
        });
        const completedSequence = appendStoredThreadEvent(db, noopNotifier, {
          threadId: thread.id,
          scope: turnScope(targetTurnId),
          type: "turn/completed",
          data: { providerThreadId: PROVIDER_THREAD_ID, status: "completed" },
        });
        appendAgentMessage({
          db,
          text: "answer after completion",
          threadId: thread.id,
          turnId: targetTurnId,
        });

        const preparedSql: string[] = [];
        const originalPrepare = db.$client.prepare.bind(db.$client);
        const prepareSpy = vi
          .spyOn(db.$client, "prepare")
          .mockImplementation((source) => {
            preparedSql.push(source);
            return originalPrepare(source);
          });
        try {
          expect(
            startFinalEnrichmentJob(createDeps(db), {
              acceptedSendId: requestId,
              completedSequence,
              nodeId: "node-final",
              pluginId: "plugin-final",
              providerTurnId: targetTurnId,
              threadId: thread.id,
            }),
          ).toBe("running");

          await vi.waitFor(() => {
            expect(inferenceMocks.complete).toHaveBeenCalledTimes(1);
            expect(
              getFinalEnrichmentJob(
                { db },
                {
                  acceptedSendId: requestId,
                  nodeId: "node-final",
                  pluginId: "plugin-final",
                },
              )?.state,
            ).toBe("succeeded");
          });
        } finally {
          prepareSpy.mockRestore();
        }

        const answerQuery = preparedSql.find(
          (source) =>
            source.toLowerCase().includes("json_extract") &&
            source.includes("'$.item.text'") &&
            source.toLowerCase().includes('from "events"'),
        );
        expect(answerQuery).toBeDefined();
        expect(answerQuery).toContain("json_extract(\"data\", '$.item.text')");
        expect(answerQuery).not.toMatch(/SELECT\s+"data"/iu);
        expect(answerQuery).toMatch(
          /INDEXED BY events_thread_turn_type_item_sequence_idx/iu,
        );
        expect(answerQuery).toMatch(/"events"\."thread_id" = \?/u);
        expect(answerQuery).toMatch(/"events"\."turn_id" = \?/u);
        expect(answerQuery).toMatch(/"events"\."type" = \?/u);
        expect(answerQuery).toMatch(/"events"\."item_kind" = \?/u);
        expect(answerQuery).toMatch(/"events"\."sequence" <= \?/u);

        const plan = db.$client
          .prepare(
            `EXPLAIN QUERY PLAN
           SELECT CASE WHEN json_valid(data) THEN json_extract(data, '$.item.text') END
           FROM events INDEXED BY events_thread_turn_type_item_sequence_idx
           WHERE thread_id = ? AND turn_id = ? AND type = ?
             AND item_kind = ? AND sequence <= ?
           ORDER BY sequence ASC`,
          )
          .all(
            thread.id,
            targetTurnId,
            "item/completed",
            "agentMessage",
            completedSequence,
          ) as Array<{ detail: string }>;
        expect(plan).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              detail: expect.stringContaining(
                "events_thread_turn_type_item_sequence_idx",
              ),
            }),
          ]),
        );
        expect(plan).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              detail: expect.stringContaining(
                "thread_id=? AND turn_id=? AND type=?",
              ),
            }),
          ]),
        );

        const [, inferenceArgs] = inferenceMocks.complete.mock.calls[0] ?? [];
        expect(inferenceArgs).toEqual(
          expect.objectContaining({
            prompt: expect.stringContaining(truncatedFormalAnswer),
            model:
              providerId === "grok" ? "grok/grok-4.6" : "codex/gpt-5.6-luna",
            fallbackModel:
              providerId === "grok" ? "grok/grok-4.5" : "codex/gpt-5.5",
          }),
        );
        expect(inferenceArgs.prompt).not.toContain("other turn answer");
        expect(inferenceArgs.prompt).not.toContain("tool output");
        expect(inferenceArgs.prompt).not.toContain("answer after completion");
      } finally {
        db.$client.close();
      }
    },
  );
});

describe("cancelPluginHelperJobsForNodes", () => {
  it.each(["codex", "grok"])(
    "cancels a %s Node without touching a sibling and ignores late results",
    async (providerId) => {
      const completionA = deferred<{
        model: string;
        usage: {
          cachedInputTokens: number | null;
          inputTokens: number | null;
          outputTokens: number | null;
          totalTokens: number | null;
        };
        value: { summary: string };
      }>();
      const completionB = deferred<{
        model: string;
        usage: {
          cachedInputTokens: number | null;
          inputTokens: number | null;
          outputTokens: number | null;
          totalTokens: number | null;
        };
        value: { summary: string };
      }>();
      inferenceMocks.complete
        .mockReturnValueOnce(completionA.promise)
        .mockReturnValueOnce(completionB.promise);

      const db = createConnection(":memory:");
      try {
        migrate(db);
        const thread = createHelperThread(db, providerId);
        const requestA = formatClientTurnRequestIdSuffix({
          suffix: "23456789aa",
        });
        const requestB = formatClientTurnRequestIdSuffix({
          suffix: "23456789bb",
        });
        appendAcceptedDirectTurn({
          db,
          text: "First helper prompt",
          threadId: thread.id,
          turnId: "turn-cancel-a",
          requestId: requestA,
        });
        appendAcceptedDirectTurn({
          db,
          text: "Second helper prompt",
          threadId: thread.id,
          turnId: "turn-cancel-b",
          requestId: requestB,
        });

        expect(
          startQuickSummaryJob(createDeps(db), {
            acceptedSendId: requestA,
            nodeId: "node-cancel-a",
            pluginId: "plugin-cancel",
            providerTurnId: "turn-cancel-a",
            threadId: thread.id,
          }),
        ).toBe("running");
        expect(
          startQuickSummaryJob(createDeps(db), {
            acceptedSendId: requestB,
            nodeId: "node-cancel-b",
            pluginId: "plugin-cancel",
            providerTurnId: "turn-cancel-b",
            threadId: thread.id,
          }),
        ).toBe("running");

        expect(
          inferenceMocks.complete.mock.calls.map((call) => call[1]),
        ).toEqual([
          expect.objectContaining({
            model:
              providerId === "grok" ? "grok/grok-4.6" : "codex/gpt-5.6-luna",
            fallbackModel:
              providerId === "grok" ? "grok/grok-4.5" : "codex/gpt-5.5",
          }),
          expect.objectContaining({
            model:
              providerId === "grok" ? "grok/grok-4.6" : "codex/gpt-5.6-luna",
          }),
        ]);
        const signalA = (
          inferenceMocks.complete.mock.calls[0]?.[1] as
            | { signal?: AbortSignal }
            | undefined
        )?.signal;
        const signalB = (
          inferenceMocks.complete.mock.calls[1]?.[1] as
            | { signal?: AbortSignal }
            | undefined
        )?.signal;
        expect(signalA?.aborted).toBe(false);
        expect(signalB?.aborted).toBe(false);

        const preservedUsageJson = JSON.stringify({
          cachedInputTokens: 4,
          inputTokens: 8,
          outputTokens: 2,
          totalTokens: 10,
        });
        db.update(pluginHelperJobs)
          .set({ usageJson: preservedUsageJson })
          .where(
            and(
              eq(pluginHelperJobs.pluginId, "plugin-cancel"),
              eq(pluginHelperJobs.nodeId, "node-cancel-a"),
            ),
          )
          .run();

        expect(
          cancelPluginHelperJobsForNodes(
            { db },
            {
              nodeIds: ["node-cancel-a", "node-cancel-a"],
              pluginId: "plugin-cancel",
              reason: "node-deleted",
            },
          ),
        ).toBe(1);
        expect(signalA?.aborted).toBe(true);
        expect(signalB?.aborted).toBe(false);

        completionA.resolve({
          model: "test/mock-model",
          usage: {
            cachedInputTokens: 1,
            inputTokens: 2,
            outputTokens: 3,
            totalTokens: 5,
          },
          value: { summary: "Late cancelled result" },
        });
        await vi.waitFor(() => {
          expect(
            getQuickSummaryJob(
              { db },
              {
                acceptedSendId: requestA,
                nodeId: "node-cancel-a",
                pluginId: "plugin-cancel",
              },
            )?.state,
          ).toBe("cancelled");
        });

        completionB.resolve({
          model: "test/mock-model",
          usage: {
            cachedInputTokens: 2,
            inputTokens: 4,
            outputTokens: 6,
            totalTokens: 10,
          },
          value: { summary: "Sibling result" },
        });
        await vi.waitFor(() => {
          expect(
            getQuickSummaryJob(
              { db },
              {
                acceptedSendId: requestB,
                nodeId: "node-cancel-b",
                pluginId: "plugin-cancel",
              },
            ),
          ).toMatchObject({
            state: "succeeded",
            summary: "Sibling result",
            usage: { totalTokens: 10 },
          });
        });

        expect(
          db
            .select({
              state: pluginHelperJobs.state,
              failureCode: pluginHelperJobs.failureCode,
              resultJson: pluginHelperJobs.resultJson,
              usageJson: pluginHelperJobs.usageJson,
            })
            .from(pluginHelperJobs)
            .where(
              and(
                eq(pluginHelperJobs.pluginId, "plugin-cancel"),
                eq(pluginHelperJobs.nodeId, "node-cancel-a"),
              ),
            )
            .get(),
        ).toMatchObject({
          state: "cancelled",
          failureCode: "node-deleted",
          resultJson: null,
          usageJson: preservedUsageJson,
        });
        expect(
          cancelPluginHelperJobsForNodes(
            { db },
            {
              nodeIds: ["node-cancel-a", "node-cancel-b"],
              pluginId: "plugin-cancel",
              reason: "node-deleted",
            },
          ),
        ).toBe(0);
      } finally {
        db.$client.close();
      }
    },
  );
});
