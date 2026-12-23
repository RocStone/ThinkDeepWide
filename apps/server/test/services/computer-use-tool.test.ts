import { describe, expect, it, vi } from "vitest";
import {
  getAppSettings,
  setAppSettings,
  createComputerUseAction,
  createComputerUseRun,
  getComputerUseAction,
  getComputerUseRun,
  listEvents,
  updateComputerUseActionState,
  updateComputerUseRunState,
} from "@bb/db";
import { settleComputerUseActionExecuteResult } from "../../src/services/computer-use/computer-use-tool.js";
import { reconcileInterruptedComputerUseExecutions } from "../../src/services/computer-use/computer-use-reconciliation.js";
import type { AppDeps } from "../../src/types.js";
import {
  seedEnvironment,
  seedHostSession,
  seedProjectWithSource,
  seedThread,
  seedTurnStarted,
} from "../helpers/seed.js";
import { withTestHarness } from "../helpers/test-app.js";
import { registerHostRpcResponder } from "../helpers/host-rpc.js";
import { internalAuthHeaders } from "../helpers/commands.js";
import { readJson } from "../helpers/json.js";

function seedExecutingAction(deps: AppDeps, suffix: string) {
  const { host } = seedHostSession(deps, {
    id: `host-computer-use-settle-${suffix}`,
  });
  const { project } = seedProjectWithSource(deps, { hostId: host.id });
  const environment = seedEnvironment(deps, {
    hostId: host.id,
    projectId: project.id,
  });
  const thread = seedThread(deps, {
    projectId: project.id,
    environmentId: environment.id,
  });
  seedTurnStarted(deps, {
    threadId: thread.id,
    turnId: `turn-${suffix}`,
    providerThreadId: `provider-thread-${suffix}`,
  });
  const run = createComputerUseRun(deps.db, {
    threadId: thread.id,
    hostId: host.id,
    target: { appId: "com.apple.Safari", appDisplayName: "Safari" },
  });
  const action = createComputerUseAction(deps.db, {
    runId: run.id,
    threadId: thread.id,
    hostId: host.id,
    providerTurnId: `turn-${suffix}`,
    providerToolCallId: `call-${suffix}`,
    approvalInteractionId: null,
    proposal: {
      kind: "scroll",
      target: { appId: "com.apple.Safari", appDisplayName: "Safari" },
      elementIndex: "7",
      expectedElementText: "scroll area",
      direction: "down",
      pages: 0.25,
    },
  });
  updateComputerUseActionState(deps.db, {
    id: action.id,
    allowedCurrentStatuses: ["awaiting-confirmation"],
    status: "executing",
    startedAt: 100,
    completedAt: null,
    verificationSummary: null,
    failureCode: null,
    failureMessage: null,
  });
  updateComputerUseRunState(deps.db, {
    id: run.id,
    allowedCurrentStatuses: ["planning"],
    status: "executing",
    currentActionId: action.id,
    completedAt: null,
    failureCode: null,
    failureMessage: null,
  });
  return {
    action,
    command: {
      type: "computer_use.action.execute" as const,
      environmentId: environment.id,
      threadId: thread.id,
      runId: run.id,
      actionId: action.id,
      providerThreadId: `provider-thread-${suffix}`,
      providerTurnId: action.providerTurnId,
      providerToolCallId: action.providerToolCallId,
      proposal: action.proposal,
    },
    run,
  };
}

describe("Computer Use command settlement", () => {
  it("runs one approved tool call through Server state, Host wire, verification, and Timeline", async () => {
    await withTestHarness(async (harness) => {
      setAppSettings(harness.db, {
        ...getAppSettings(harness.db),
        computerUseEnabled: true,
      });
      const { host, session } = seedHostSession(harness.deps, {
        id: "host-computer-use-end-to-end",
      });
      const { project } = seedProjectWithSource(harness.deps, {
        hostId: host.id,
      });
      const environment = seedEnvironment(harness.deps, {
        hostId: host.id,
        projectId: project.id,
      });
      const thread = seedThread(harness.deps, {
        projectId: project.id,
        environmentId: environment.id,
        providerId: "codex",
        status: "active",
      });
      seedTurnStarted(harness.deps, {
        threadId: thread.id,
        turnId: "turn-computer-use-end-to-end",
        providerThreadId: "provider-computer-use-end-to-end",
      });
      const responder = registerHostRpcResponder(harness, {
        hostId: host.id,
        sessionId: session.id,
        handle: ({ command }) => {
          if (command.type !== "computer_use.action.execute") {
            throw new Error(`Unexpected command ${command.type}`);
          }
          return {
            ok: true,
            result: {
              outcome: "verified",
              verifiedAt: 200,
              verificationSummary: "Verified from the updated AX state",
            },
          };
        },
      });

      const responsePromise = harness.app.request(
        "/internal/session/tool-call",
        {
          method: "POST",
          headers: internalAuthHeaders(harness),
          body: JSON.stringify({
            sessionId: session.id,
            threadId: thread.id,
            providerThreadId: "provider-computer-use-end-to-end",
            turnId: "turn-computer-use-end-to-end",
            callId: "call-computer-use-end-to-end",
            tool: "computer_use_scroll",
            arguments: {
              kind: "scroll",
              target: {
                appId: "com.apple.Safari",
                appDisplayName: "Safari",
              },
              elementIndex: "7",
              expectedElementText: "scroll area",
              direction: "down",
              pages: 0.25,
            },
          }),
        },
      );

      await vi.waitFor(() => {
        expect(
          harness.deps.pendingInteractions.listPendingThreadInteractions(
            thread.id,
          ),
        ).toHaveLength(1);
      });
      const [interaction] =
        harness.deps.pendingInteractions.listPendingThreadInteractions(
          thread.id,
        );
      if (!interaction) throw new Error("Computer Use approval not found");
      harness.deps.pendingInteractions.resolvePendingInteraction({
        threadId: thread.id,
        interactionId: interaction.id,
        resolution: { decision: "allow_once", grantedPermissions: null },
      });

      const response = await responsePromise;
      const responseBody = await readJson(response);
      expect(response.status).toBe(200);
      expect(responseBody).toEqual({
        success: true,
        contentItems: [
          { type: "inputText", text: "Verified from the updated AX state" },
        ],
      });
      expect(responder.requests).toHaveLength(1);
      const command = responder.requests[0]?.command;
      if (command?.type !== "computer_use.action.execute") {
        throw new Error("Computer Use Host command not found");
      }
      expect(command).toMatchObject({
        providerThreadId: "provider-computer-use-end-to-end",
        providerToolCallId: "call-computer-use-end-to-end",
        providerTurnId: "turn-computer-use-end-to-end",
      });
      expect(getComputerUseAction(harness.db, command.actionId)).toMatchObject({
        status: "verified",
        approvalInteractionId: interaction.id,
      });
      expect(getComputerUseRun(harness.db, command.runId)).toMatchObject({
        status: "planning",
        currentActionId: null,
      });
      const actionOperations = listEvents(harness.db, { threadId: thread.id })
        .filter((event) => event.type === "system/operation")
        .map((event) => JSON.parse(event.data) as Record<string, unknown>)
        .filter((data) => data.operation === "computer_use");
      expect(actionOperations.map((data) => data.status)).toEqual([
        "awaiting-confirmation",
        "executing",
        "verified",
      ]);
      expect(new Set(actionOperations.map((data) => data.operationId))).toEqual(
        new Set([command.actionId]),
      );
    });
  });

  it("does not reuse an open Computer Use run owned by another Host", async () => {
    await withTestHarness(async (harness) => {
      setAppSettings(harness.db, {
        ...getAppSettings(harness.db),
        computerUseEnabled: true,
      });
      const { host: previousHost } = seedHostSession(harness.deps, {
        id: "host-computer-use-previous",
      });
      const { host: currentHost, session } = seedHostSession(harness.deps, {
        id: "host-computer-use-current",
      });
      const { project } = seedProjectWithSource(harness.deps, {
        hostId: currentHost.id,
      });
      const environment = seedEnvironment(harness.deps, {
        hostId: currentHost.id,
        projectId: project.id,
      });
      const thread = seedThread(harness.deps, {
        projectId: project.id,
        environmentId: environment.id,
        providerId: "codex",
        status: "active",
      });
      seedTurnStarted(harness.deps, {
        threadId: thread.id,
        turnId: "turn-computer-use-host-change",
        providerThreadId: "provider-computer-use-host-change",
      });
      createComputerUseRun(harness.db, {
        threadId: thread.id,
        hostId: previousHost.id,
        target: { appId: "com.apple.Safari", appDisplayName: "Safari" },
      });

      const response = await harness.app.request(
        "/internal/session/tool-call",
        {
          method: "POST",
          headers: internalAuthHeaders(harness, { hostId: currentHost.id }),
          body: JSON.stringify({
            sessionId: session.id,
            threadId: thread.id,
            providerThreadId: "provider-computer-use-host-change",
            turnId: "turn-computer-use-host-change",
            callId: "call-computer-use-host-change",
            tool: "computer_use_scroll",
            arguments: {
              kind: "scroll",
              target: {
                appId: "com.apple.Safari",
                appDisplayName: "Safari",
              },
              elementIndex: "7",
              expectedElementText: "scroll area",
              direction: "down",
              pages: 0.25,
            },
          }),
        },
      );

      const responseBody = await readJson(response);
      expect(responseBody).toEqual({
        success: false,
        contentItems: [
          {
            type: "inputText",
            text: "This Thread already has an open Computer Use run on another Host. Cancel or finish it before using Computer Use on this Host.",
          },
        ],
      });
      expect(response.status).toBe(200);
      expect(
        harness.deps.pendingInteractions.listPendingThreadInteractions(
          thread.id,
        ),
      ).toHaveLength(0);
    });
  });

  it("returns a verified action to planning after post-state verification", async () => {
    await withTestHarness(async (harness) => {
      const { action, command, run } = seedExecutingAction(
        harness.deps,
        "verified",
      );
      harness.db.transaction((tx) => {
        settleComputerUseActionExecuteResult({
          command,
          deps: { db: tx, hub: harness.hub },
          report: {
            type: command.type,
            ok: true,
            executionId: "exec-verified",
            completedAt: 200,
            result: {
              outcome: "verified",
              verifiedAt: 200,
              verificationSummary: "Scroll verified from the updated AX state",
            },
          },
        });
      });

      expect(getComputerUseAction(harness.db, action.id)).toMatchObject({
        status: "verified",
        verificationSummary: "Scroll verified from the updated AX state",
      });
      expect(getComputerUseRun(harness.db, run.id)).toMatchObject({
        status: "planning",
        currentActionId: null,
      });
    });
  });

  it("invalidates target drift without issuing or replaying an action", async () => {
    await withTestHarness(async (harness) => {
      const { action, command, run } = seedExecutingAction(
        harness.deps,
        "drift",
      );
      harness.db.transaction((tx) => {
        settleComputerUseActionExecuteResult({
          command,
          deps: { db: tx, hub: harness.hub },
          report: {
            type: command.type,
            ok: true,
            executionId: "exec-drift",
            completedAt: 200,
            result: {
              outcome: "not-executed",
              checkedAt: 200,
              failureCode: "target-drift",
              failureMessage: "The approved AX element changed",
            },
          },
        });
      });

      expect(getComputerUseAction(harness.db, action.id)).toMatchObject({
        status: "invalidated",
        failureCode: "target-drift",
      });
      expect(getComputerUseRun(harness.db, run.id)).toMatchObject({
        status: "paused",
        currentActionId: null,
      });
    });
  });

  it("marks a transport failure unknown and ignores duplicate settlement", async () => {
    await withTestHarness(async (harness) => {
      const { action, command, run } = seedExecutingAction(
        harness.deps,
        "unknown",
      );
      const report = {
        type: command.type,
        ok: false as const,
        executionId: "exec-unknown",
        completedAt: 200,
        errorCode: "host_disconnected",
        errorMessage: "Host disconnected",
      };
      harness.db.transaction((tx) => {
        settleComputerUseActionExecuteResult({
          command,
          deps: { db: tx, hub: harness.hub },
          report,
        });
        settleComputerUseActionExecuteResult({
          command,
          deps: { db: tx, hub: harness.hub },
          report,
        });
      });

      expect(getComputerUseAction(harness.db, action.id)).toMatchObject({
        status: "failed",
        failureCode: "unknown-effect",
      });
      expect(getComputerUseRun(harness.db, run.id)).toMatchObject({
        status: "failed",
        failureCode: "unknown-effect",
      });
    });
  });

  it("pauses a run when Host cancellation proves the scroll was not sent", async () => {
    await withTestHarness(async (harness) => {
      const { action, command, run } = seedExecutingAction(
        harness.deps,
        "cancelled",
      );
      harness.db.transaction((tx) => {
        settleComputerUseActionExecuteResult({
          command,
          deps: { db: tx, hub: harness.hub },
          report: {
            type: command.type,
            ok: true,
            executionId: "exec-cancelled",
            completedAt: 200,
            result: {
              outcome: "not-executed",
              checkedAt: 200,
              failureCode: "cancelled",
              failureMessage: "Cancelled before the scroll request was sent",
            },
          },
        });
      });

      expect(getComputerUseAction(harness.db, action.id)).toMatchObject({
        status: "cancelled",
        failureCode: "cancelled",
      });
      expect(getComputerUseRun(harness.db, run.id)).toMatchObject({
        status: "paused",
        currentActionId: null,
        failureCode: "cancelled",
      });
    });
  });

  it("marks only the disconnected Host's executing action unknown without replay", async () => {
    await withTestHarness(async (harness) => {
      const disconnected = seedExecutingAction(harness.deps, "disconnected");
      const unaffected = seedExecutingAction(harness.deps, "connected");

      reconcileInterruptedComputerUseExecutions(harness.deps, {
        hostId: disconnected.action.hostId,
        failureCode: "host-disconnected",
        failureMessage: "Host disconnected during Computer Use execution",
      });

      expect(
        getComputerUseAction(harness.db, disconnected.action.id),
      ).toMatchObject({
        status: "failed",
        failureCode: "host-disconnected",
      });
      expect(getComputerUseRun(harness.db, disconnected.run.id)).toMatchObject({
        status: "failed",
        failureCode: "host-disconnected",
      });
      expect(
        getComputerUseAction(harness.db, unaffected.action.id),
      ).toMatchObject({ status: "executing", failureCode: null });
      expect(getComputerUseRun(harness.db, unaffected.run.id)).toMatchObject({
        status: "executing",
        failureCode: null,
      });
    });
  });
});
