import {
  getAppSettings,
  setAppSettings,
  createComputerUseAction,
  createComputerUseRun,
  getComputerUseAction,
  getComputerUseRun,
  updateComputerUseActionState,
  updateComputerUseRunState,
} from "@bb/db";
import { describe, expect, it } from "vitest";
import { registerHostRpcResponder } from "../helpers/host-rpc.js";
import { readJson } from "../helpers/json.js";
import {
  seedEnvironment,
  seedHostSession,
  seedProjectWithSource,
  seedThread,
  seedTurnStarted,
} from "../helpers/seed.js";
import { withTestHarness, type TestAppHarness } from "../helpers/test-app.js";

function seedComputerUseFixture(
  harness: TestAppHarness,
  suffix: string,
  providerId = "codex",
) {
  const { host, session } = seedHostSession(harness.deps, {
    id: `host-computer-use-public-${suffix}`,
  });
  const { project } = seedProjectWithSource(harness.deps, {
    hostId: host.id,
  });
  const environment = seedEnvironment(harness.deps, {
    hostId: host.id,
    projectId: project.id,
  });
  const thread = seedThread(harness.deps, {
    environmentId: environment.id,
    projectId: project.id,
    providerId,
  });
  seedTurnStarted(harness.deps, {
    environmentId: environment.id,
    providerThreadId: `provider-thread-${suffix}`,
    threadId: thread.id,
    turnId: `turn-${suffix}`,
  });
  return { environment, host, project, session, thread };
}

function createAction(
  harness: TestAppHarness,
  fixture: ReturnType<typeof seedComputerUseFixture>,
  suffix: string,
) {
  const run = createComputerUseRun(harness.db, {
    hostId: fixture.host.id,
    target: { appId: "com.apple.Safari", appDisplayName: "Safari" },
    threadId: fixture.thread.id,
  });
  const action = createComputerUseAction(harness.db, {
    approvalInteractionId: null,
    hostId: fixture.host.id,
    proposal: {
      kind: "scroll",
      target: { appId: "com.apple.Safari", appDisplayName: "Safari" },
      elementIndex: "7",
      expectedElementText: `scroll area ${suffix}`,
      direction: "down",
      pages: 0.25,
    },
    providerToolCallId: `call-${suffix}`,
    providerTurnId: `turn-${suffix}`,
    runId: run.id,
    threadId: fixture.thread.id,
  });
  return { action, run };
}

describe("public Computer Use routes", () => {
  it("keeps Computer Use disabled by default without contacting its Host", async () => {
    await withTestHarness(async (harness) => {
      const fixture = seedComputerUseFixture(harness, "disabled");
      const responder = registerHostRpcResponder(harness, {
        hostId: fixture.host.id,
        sessionId: fixture.session.id,
        handle: () => {
          throw new Error("Disabled Computer Use must not query its Host");
        },
      });
      const response = await harness.app.request(
        `/api/v1/threads/${fixture.thread.id}/computer-use`,
      );
      expect(response.status).toBe(200);
      expect(await readJson(response)).toMatchObject({
        capability: {
          state: "unavailable",
          supportedActions: [],
          reasonCode: "not-enabled",
        },
      });
      expect(responder.requests).toHaveLength(0);
    });
  });

  it("reports unsupported for a non-Codex Thread without contacting its Host", async () => {
    await withTestHarness(async (harness) => {
      setAppSettings(harness.db, {
        ...getAppSettings(harness.db),
        computerUseEnabled: true,
      });
      const fixture = seedComputerUseFixture(
        harness,
        "unsupported",
        "claude-code",
      );

      const response = await harness.app.request(
        `/api/v1/threads/${fixture.thread.id}/computer-use`,
      );
      expect(response.status).toBe(200);
      expect(await readJson(response)).toMatchObject({
        capability: {
          hostId: fixture.host.id,
          state: "unsupported",
          supportedActions: [],
          reasonCode: null,
        },
        run: null,
        currentAction: null,
        userActionRequired: null,
      });
    });
  });

  it("reports a connected Host RPC timeout as a driver failure", async () => {
    await withTestHarness(async (harness) => {
      setAppSettings(harness.db, {
        ...getAppSettings(harness.db),
        computerUseEnabled: true,
      });
      const fixture = seedComputerUseFixture(harness, "capability-timeout");
      registerHostRpcResponder(harness, {
        hostId: fixture.host.id,
        sessionId: fixture.session.id,
        handle: () => ({
          ok: false,
          errorCode: "command_timeout",
          errorMessage: "Timed out waiting for command result",
        }),
      });

      const response = await harness.app.request(
        `/api/v1/threads/${fixture.thread.id}/computer-use`,
      );

      expect(response.status).toBe(200);
      expect(await readJson(response)).toMatchObject({
        capability: {
          hostId: fixture.host.id,
          state: "driver-failed",
          supportedActions: [],
          reasonCode: "driver-failed",
        },
      });
    });
  });

  it("reports a disconnected Host as offline", async () => {
    await withTestHarness(async (harness) => {
      setAppSettings(harness.db, {
        ...getAppSettings(harness.db),
        computerUseEnabled: true,
      });
      const fixture = seedComputerUseFixture(harness, "capability-offline");
      harness.hub.unregisterDaemon(fixture.session.id);

      const response = await harness.app.request(
        `/api/v1/threads/${fixture.thread.id}/computer-use`,
      );

      expect(response.status).toBe(200);
      expect(await readJson(response)).toMatchObject({
        capability: {
          hostId: fixture.host.id,
          state: "unavailable",
          supportedActions: [],
          reasonCode: "host-offline",
        },
      });
    });
  });

  it("projects capability and approval state, pages the Thread audit, and pauses only that Thread", async () => {
    await withTestHarness(async (harness) => {
      setAppSettings(harness.db, {
        ...getAppSettings(harness.db),
        computerUseEnabled: true,
      });
      const fixture = seedComputerUseFixture(harness, "status");
      const other = seedComputerUseFixture(harness, "other");
      const historical = createAction(harness, fixture, "historical");
      updateComputerUseActionState(harness.db, {
        id: historical.action.id,
        allowedCurrentStatuses: ["awaiting-confirmation"],
        status: "verified",
        startedAt: 10,
        completedAt: 20,
        verificationSummary: "Historical scroll verified",
        failureCode: null,
        failureMessage: null,
      });
      updateComputerUseRunState(harness.db, {
        id: historical.run.id,
        allowedCurrentStatuses: ["planning"],
        status: "succeeded",
        currentActionId: null,
        completedAt: 20,
        failureCode: null,
        failureMessage: null,
      });
      await new Promise((resolve) => setTimeout(resolve, 2));
      const { action, run } = createAction(harness, fixture, "status");
      createAction(harness, other, "other");
      const approval =
        harness.deps.pendingInteractions.requestComputerUseActionApproval({
          action,
          timeoutMs: 60_000,
        });
      const responder = registerHostRpcResponder(harness, {
        hostId: fixture.host.id,
        sessionId: fixture.session.id,
        handle: ({ command }) => {
          if (command.type !== "computer_use.capability.read") {
            throw new Error(`Unexpected command ${command.type}`);
          }
          return {
            ok: true,
            result: {
              state: "ready",
              supportedActions: ["scroll"],
              reasonCode: null,
              checkedAt: 123,
            },
          };
        },
      });

      const statusResponse = await harness.app.request(
        `/api/v1/threads/${fixture.thread.id}/computer-use`,
      );
      expect(statusResponse.status).toBe(200);
      expect(await readJson(statusResponse)).toMatchObject({
        capability: {
          hostId: fixture.host.id,
          state: "ready",
          supportedActions: ["scroll"],
        },
        run: { id: run.id, status: "awaiting-action-confirmation" },
        currentAction: {
          id: action.id,
          status: "awaiting-confirmation",
        },
        userActionRequired: {
          kind: "user_action_required",
          reason: "action-approval",
          interactionId: approval.interaction.id,
          actionId: action.id,
        },
      });
      expect(responder.requests).toHaveLength(1);

      const auditResponse = await harness.app.request(
        `/api/v1/threads/${fixture.thread.id}/computer-use/actions?limit=1&offset=0`,
      );
      expect(auditResponse.status).toBe(200);
      const firstAuditPage = (await readJson(auditResponse)) as {
        actions: Array<{ id: string; threadId: string }>;
        nextOffset: number | null;
      };
      expect(firstAuditPage.actions).toHaveLength(1);
      expect(firstAuditPage.actions[0]?.threadId).toBe(fixture.thread.id);
      expect(firstAuditPage.nextOffset).toBe(1);
      const secondAuditResponse = await harness.app.request(
        `/api/v1/threads/${fixture.thread.id}/computer-use/actions?limit=1&offset=1`,
      );
      const secondAuditPage = (await readJson(secondAuditResponse)) as {
        actions: Array<{ id: string; threadId: string }>;
        nextOffset: number | null;
      };
      expect(secondAuditPage.actions).toHaveLength(1);
      expect(secondAuditPage.nextOffset).toBeNull();
      expect(
        new Set([
          firstAuditPage.actions[0]?.id,
          secondAuditPage.actions[0]?.id,
        ]),
      ).toEqual(new Set([action.id, historical.action.id]));
      const otherAuditResponse = await harness.app.request(
        `/api/v1/threads/${other.thread.id}/computer-use/actions`,
      );
      const otherAudit = (await readJson(otherAuditResponse)) as {
        actions: Array<{ threadId: string }>;
      };
      expect(otherAudit.actions).toHaveLength(1);
      expect(otherAudit.actions[0]?.threadId).toBe(other.thread.id);

      const pauseResponse = await harness.app.request(
        `/api/v1/threads/${fixture.thread.id}/computer-use/pause`,
        { method: "POST" },
      );
      expect(pauseResponse.status).toBe(200);
      expect(await readJson(pauseResponse)).toMatchObject({
        outcome: "paused",
        run: { id: run.id, status: "paused" },
        currentAction: { id: action.id, status: "cancelled" },
      });
      await expect(approval.result).resolves.toEqual({
        outcome: "cancelled",
        reason: "run-paused",
      });
      expect(getComputerUseRun(harness.db, run.id)?.status).toBe("paused");
      expect(getComputerUseAction(harness.db, action.id)?.status).toBe(
        "cancelled",
      );
    });
  });

  it("cancels a dispatched action conservatively without replaying it", async () => {
    await withTestHarness(async (harness) => {
      const fixture = seedComputerUseFixture(harness, "cancel");
      const { action, run } = createAction(harness, fixture, "cancel");
      updateComputerUseActionState(harness.db, {
        id: action.id,
        allowedCurrentStatuses: ["awaiting-confirmation"],
        status: "executing",
        startedAt: 100,
        completedAt: null,
        verificationSummary: null,
        failureCode: null,
        failureMessage: null,
      });
      updateComputerUseRunState(harness.db, {
        id: run.id,
        allowedCurrentStatuses: ["planning"],
        status: "executing",
        currentActionId: action.id,
        completedAt: null,
        failureCode: null,
        failureMessage: null,
      });
      const responder = registerHostRpcResponder(harness, {
        hostId: fixture.host.id,
        sessionId: fixture.session.id,
        handle: ({ command }) => {
          expect(command).toEqual({
            type: "computer_use.action.cancel",
            actionId: action.id,
            threadId: fixture.thread.id,
          });
          return { ok: true, result: { cancelled: true } };
        },
      });

      const response = await harness.app.request(
        `/api/v1/threads/${fixture.thread.id}/computer-use/cancel`,
        { method: "POST" },
      );
      expect(response.status).toBe(200);
      expect(await readJson(response)).toMatchObject({
        outcome: "cancelled",
        run: {
          id: run.id,
          status: "cancelled",
          failureCode: "unknown-effect",
        },
        currentAction: {
          id: action.id,
          status: "failed",
          failureCode: "unknown-effect",
        },
      });
      expect(responder.requests).toHaveLength(1);
    });
  });

  it("keeps a verified action while cancelling its run when execution wins the race", async () => {
    await withTestHarness(async (harness) => {
      const fixture = seedComputerUseFixture(harness, "cancel-race");
      const { action, run } = createAction(harness, fixture, "cancel-race");
      updateComputerUseActionState(harness.db, {
        id: action.id,
        allowedCurrentStatuses: ["awaiting-confirmation"],
        status: "executing",
        startedAt: 100,
        completedAt: null,
        verificationSummary: null,
        failureCode: null,
        failureMessage: null,
      });
      updateComputerUseRunState(harness.db, {
        id: run.id,
        allowedCurrentStatuses: ["planning"],
        status: "executing",
        currentActionId: action.id,
        completedAt: null,
        failureCode: null,
        failureMessage: null,
      });
      registerHostRpcResponder(harness, {
        hostId: fixture.host.id,
        sessionId: fixture.session.id,
        handle: () => {
          updateComputerUseActionState(harness.db, {
            id: action.id,
            allowedCurrentStatuses: ["executing"],
            status: "verified",
            completedAt: 200,
            verificationSummary: "The scroll completed before cancellation",
            failureCode: null,
            failureMessage: null,
          });
          updateComputerUseRunState(harness.db, {
            id: run.id,
            allowedCurrentStatuses: ["executing"],
            status: "planning",
            currentActionId: null,
            completedAt: null,
            failureCode: null,
            failureMessage: null,
          });
          return { ok: true, result: { cancelled: false } };
        },
      });

      const response = await harness.app.request(
        `/api/v1/threads/${fixture.thread.id}/computer-use/cancel`,
        { method: "POST" },
      );
      expect(response.status).toBe(200);
      expect(await readJson(response)).toMatchObject({
        outcome: "cancelled",
        run: { id: run.id, status: "cancelled" },
        currentAction: {
          id: action.id,
          status: "verified",
          verificationSummary: "The scroll completed before cancellation",
        },
      });
    });
  });
});
