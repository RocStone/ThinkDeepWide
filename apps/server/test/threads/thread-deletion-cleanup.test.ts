import {
  claimDueThreadDeletionCleanup,
  getProject,
  getThread,
  listIncompleteThreadDeletionCleanups,
  makeThreadDeletionCleanupsDueForHost,
} from "@bb/db";
import { threadScope } from "@bb/domain";
import {
  hostDaemonOnlineRpcResponseMessageSchema,
  hostDaemonServerWsMessageSchema,
} from "@bb/host-daemon-contract";
import { describe, expect, it, vi } from "vitest";
import {
  advanceProjectDeletion,
  beginProjectDeletion,
} from "../../src/services/projects/project-deletion.js";
import { onDaemonSocketOpen } from "../../src/ws/daemon-protocol.js";
import {
  runPeriodicSweeps,
  runStartupRecoverySweep,
} from "../../src/services/system/periodic-sweeps.js";
import {
  listQueuedThreadCommands,
  reportQueuedCommandError,
  reportQueuedCommandSuccess,
  waitForQueuedCommand,
} from "../helpers/commands.js";
import {
  seedEvent,
  seedThreadFixture,
  seedTurnStarted,
} from "../helpers/seed.js";
import { withTestHarness } from "../helpers/test-app.js";

async function deleteThread(
  app: {
    request: (path: string, init: RequestInit) => Promise<Response> | Response;
  },
  threadId: string,
  childThreadsConfirmed = false,
): Promise<Response> {
  return app.request(`/api/v1/threads/${threadId}`, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ childThreadsConfirmed }),
  });
}

describe("Thread deletion cleanup", () => {
  it("acknowledges a confirmed delete retry after the Thread has gone", async () => {
    await withTestHarness(async (harness) => {
      const fixture = seedThreadFixture(harness);

      expect(
        (await deleteThread(harness.app, fixture.thread.id, true)).status,
      ).toBe(200);
      expect(
        (await deleteThread(harness.app, fixture.thread.id, true)).status,
      ).toBe(200);
    });
  });

  it("snapshots provider identity before physical deletion and completes Host cleanup", async () => {
    await withTestHarness(async (harness) => {
      const fixture = seedThreadFixture(harness);
      seedTurnStarted(harness.deps, {
        environmentId: fixture.environment.id,
        providerThreadId: "provider-delete-idle",
        threadId: fixture.thread.id,
        turnId: "turn-delete-idle",
      });
      seedEvent(harness.deps, {
        data: {
          providerSessionId: "provider-session-delete-idle",
          providerThreadId: "provider-delete-idle",
        },
        environmentId: fixture.environment.id,
        providerThreadId: "provider-delete-idle",
        scope: threadScope(),
        sequence: 2,
        threadId: fixture.thread.id,
        type: "thread/identity",
      });

      const response = await deleteThread(harness.app, fixture.thread.id);

      expect(response.status).toBe(200);
      expect(getThread(harness.db, fixture.thread.id)).toBeNull();
      const cleanupCommand = await waitForQueuedCommand(
        harness,
        ({ command }) =>
          command.type === "thread.delete_cleanup" &&
          command.threadId === fixture.thread.id,
      );
      expect(cleanupCommand.command).toEqual({
        bridgeLaunch: expect.objectContaining({ pluginId: "provider-codex" }),
        type: "thread.delete_cleanup",
        environmentId: fixture.environment.id,
        providerId: "codex",
        providerSessionId: "provider-session-delete-idle",
        providerThreadId: "provider-delete-idle",
        threadId: fixture.thread.id,
      });
      expect(
        listIncompleteThreadDeletionCleanups(harness.db, {
          threadId: fixture.thread.id,
        }),
      ).toHaveLength(1);

      await reportQueuedCommandSuccess(harness, cleanupCommand, {
        disposition: "deleted",
      });
      await vi.waitFor(() => {
        expect(
          listIncompleteThreadDeletionCleanups(harness.db, {
            threadId: fixture.thread.id,
          }),
        ).toEqual([]);
      });
    });
  });

  it("keeps a retained ancestor durable until Project deletion can remove it", async () => {
    await withTestHarness(async (harness) => {
      const fixture = seedThreadFixture(harness);
      seedTurnStarted(harness.deps, {
        environmentId: fixture.environment.id,
        providerThreadId: "provider-retained-ancestor",
        threadId: fixture.thread.id,
        turnId: "turn-retained-ancestor",
      });

      expect((await deleteThread(harness.app, fixture.thread.id)).status).toBe(
        200,
      );
      const retainedCommand = await waitForQueuedCommand(
        harness,
        ({ command }) =>
          command.type === "thread.delete_cleanup" &&
          command.threadId === fixture.thread.id,
      );
      await reportQueuedCommandSuccess(harness, retainedCommand, {
        disposition: "retained",
      });
      await vi.waitFor(() => {
        expect(
          listIncompleteThreadDeletionCleanups(harness.db, {
            threadId: fixture.thread.id,
          })[0],
        ).toMatchObject({
          attemptCount: 1,
          claimToken: null,
          lastError: null,
        });
      });

      beginProjectDeletion(harness.deps, { projectId: fixture.project.id });
      await expect(
        advanceProjectDeletion(harness.deps, {
          projectId: fixture.project.id,
        }),
      ).resolves.toBe(false);
      const deletedCommand = await waitForQueuedCommand(
        harness,
        ({ command }) =>
          command.type === "thread.delete_cleanup" &&
          command.threadId === fixture.thread.id,
      );
      await reportQueuedCommandSuccess(harness, deletedCommand, {
        disposition: "deleted",
      });
      await vi.waitFor(() => {
        expect(
          listIncompleteThreadDeletionCleanups(harness.db, {
            threadId: fixture.thread.id,
          }),
        ).toEqual([]);
      });
      await expect(
        advanceProjectDeletion(harness.deps, {
          projectId: fixture.project.id,
        }),
      ).resolves.toBe(true);
      expect(getProject(harness.db, fixture.project.id)).toBeNull();
    });
  });

  it("keeps cleanup durable across a Host failure and retries it on reconnect", async () => {
    await withTestHarness(async (harness) => {
      const fixture = seedThreadFixture(harness, {
        thread: { providerId: "codex" },
      });
      const response = await deleteThread(harness.app, fixture.thread.id);
      expect(response.status).toBe(200);
      const firstCommand = await waitForQueuedCommand(
        harness,
        ({ command }) =>
          command.type === "thread.delete_cleanup" &&
          command.threadId === fixture.thread.id,
      );
      expect(firstCommand.command).toMatchObject({
        providerSessionId: null,
        providerThreadId: null,
      });

      await reportQueuedCommandError(harness, firstCommand, {
        errorCode: "host_unavailable",
        errorMessage: "Host disconnected",
      });
      await vi.waitFor(() => {
        expect(
          listIncompleteThreadDeletionCleanups(harness.db, {
            threadId: fixture.thread.id,
          })[0],
        ).toMatchObject({
          claimToken: null,
          lastError: "Host disconnected",
        });
      });
      harness.hub.unregisterDaemon(fixture.session.id);
      const retryCommands: unknown[] = [];
      onDaemonSocketOpen(harness.deps, {
        hostId: fixture.host.id,
        sessionId: fixture.session.id,
        socket: {
          close() {},
          send(data) {
            const message = hostDaemonServerWsMessageSchema.parse(
              JSON.parse(data),
            );
            if (message.type !== "host-rpc.request") {
              return;
            }
            retryCommands.push(message.command);
            harness.hub.recordHostOnlineRpcResponse({
              message: hostDaemonOnlineRpcResponseMessageSchema.parse({
                type: "host-rpc.response",
                requestId: message.requestId,
                commandType: "thread.delete_cleanup",
                ok: true,
                result: { disposition: "deleted" },
              }),
              sessionId: fixture.session.id,
            });
          },
        },
      });
      await vi.waitFor(() => {
        expect(retryCommands).toContainEqual({
          bridgeLaunch: expect.objectContaining({ pluginId: "provider-codex" }),
          type: "thread.delete_cleanup",
          environmentId: fixture.environment.id,
          providerId: "codex",
          providerSessionId: null,
          providerThreadId: null,
          threadId: fixture.thread.id,
        });
        expect(
          listIncompleteThreadDeletionCleanups(harness.db, {
            threadId: fixture.thread.id,
          }),
        ).toEqual([]);
      });
    });
  });

  it.each(["startup", "periodic"] as const)(
    "retries durable cleanup from the %s sweep",
    async (kind) => {
      await withTestHarness(async (harness) => {
        const fixture = seedThreadFixture(harness);
        expect(
          (await deleteThread(harness.app, fixture.thread.id)).status,
        ).toBe(200);
        const firstCommand = await waitForQueuedCommand(
          harness,
          ({ command }) =>
            command.type === "thread.delete_cleanup" &&
            command.threadId === fixture.thread.id,
        );
        await reportQueuedCommandError(harness, firstCommand, {
          errorCode: "host_unavailable",
          errorMessage: "Host disconnected",
        });
        await vi.waitFor(() =>
          expect(
            listIncompleteThreadDeletionCleanups(harness.db, {
              threadId: fixture.thread.id,
            })[0]?.claimToken,
          ).toBeNull(),
        );
        makeThreadDeletionCleanupsDueForHost(harness.db, {
          hostId: fixture.host.id,
          now: Date.now(),
        });
        if (kind === "startup") {
          expect(
            claimDueThreadDeletionCleanup(harness.db, {
              claimToken: "previous-process-claim",
              leaseMs: 300_000,
              now: Date.now(),
              threadId: fixture.thread.id,
            }),
          ).not.toBeNull();
          await runStartupRecoverySweep(harness.deps);
        } else {
          await runPeriodicSweeps({
            ...harness.deps,
            pluginSchedules: harness.pluginService,
            plugins: harness.pluginService,
          });
        }
        const retryCommand = await waitForQueuedCommand(
          harness,
          ({ command }) =>
            command.type === "thread.delete_cleanup" &&
            command.threadId === fixture.thread.id,
        );
        await reportQueuedCommandSuccess(harness, retryCommand, {
          disposition: "deleted",
        });
        await vi.waitFor(() =>
          expect(
            listIncompleteThreadDeletionCleanups(harness.db, {
              threadId: fixture.thread.id,
            }),
          ).toEqual([]),
        );
      });
    },
  );

  it("waits for an active runtime to stop before dispatching cleanup", async () => {
    await withTestHarness(async (harness) => {
      const fixture = seedThreadFixture(harness, {
        thread: { status: "active" },
      });
      seedTurnStarted(harness.deps, {
        environmentId: fixture.environment.id,
        providerThreadId: "provider-delete-active",
        threadId: fixture.thread.id,
        turnId: "turn-delete-active",
      });

      const response = await deleteThread(harness.app, fixture.thread.id);
      expect(response.status).toBe(200);
      expect(getThread(harness.db, fixture.thread.id)).toMatchObject({
        deletedAt: expect.any(Number),
        status: "stopping",
      });
      expect(
        listQueuedThreadCommands(
          harness,
          "thread.delete_cleanup",
          fixture.thread.id,
        ),
      ).toEqual([]);

      const stopCommand = await waitForQueuedCommand(
        harness,
        ({ command }) =>
          command.type === "thread.stop" &&
          command.threadId === fixture.thread.id,
      );
      await reportQueuedCommandSuccess(harness, stopCommand, {
        providerCheckpointId: null,
      });
      expect(getThread(harness.db, fixture.thread.id)).toBeNull();
      const cleanupCommand = await waitForQueuedCommand(
        harness,
        ({ command }) =>
          command.type === "thread.delete_cleanup" &&
          command.threadId === fixture.thread.id,
      );
      await reportQueuedCommandSuccess(harness, cleanupCommand, {
        disposition: "deleted",
      });
    });
  });

  it("keeps a deleted Project tombstone until every Thread cleanup succeeds", async () => {
    await withTestHarness(async (harness) => {
      const fixture = seedThreadFixture(harness);
      seedTurnStarted(harness.deps, {
        environmentId: fixture.environment.id,
        providerThreadId: "provider-project-delete",
        threadId: fixture.thread.id,
        turnId: "turn-project-delete",
      });
      beginProjectDeletion(harness.deps, { projectId: fixture.project.id });

      await expect(
        advanceProjectDeletion(harness.deps, {
          projectId: fixture.project.id,
        }),
      ).resolves.toBe(false);
      expect(getProject(harness.db, fixture.project.id)?.deletedAt).toEqual(
        expect.any(Number),
      );
      const cleanupCommand = await waitForQueuedCommand(
        harness,
        ({ command }) =>
          command.type === "thread.delete_cleanup" &&
          command.threadId === fixture.thread.id,
      );
      await reportQueuedCommandSuccess(harness, cleanupCommand, {
        disposition: "deleted",
      });
      await vi.waitFor(() => {
        expect(
          listIncompleteThreadDeletionCleanups(harness.db, {
            projectId: fixture.project.id,
          }),
        ).toEqual([]);
      });

      await expect(
        advanceProjectDeletion(harness.deps, {
          projectId: fixture.project.id,
        }),
      ).resolves.toBe(true);
      expect(getProject(harness.db, fixture.project.id)).toBeNull();
    });
  });
});
