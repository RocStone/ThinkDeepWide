import { describe, expect, it, vi } from "vitest";
import { COMPUTER_USE_SCROLL_PAGES } from "@bb/domain";
import { createConnection } from "../../src/connection.js";
import {
  createComputerUseAction,
  createComputerUseRun,
  failInterruptedComputerUseExecutions,
  getActiveComputerUseRunForThread,
  getComputerUseAction,
  getLatestComputerUseRunForThread,
  listComputerUseActionsForRun,
  listComputerUseActionsForThread,
  updateComputerUseActionState,
  updateComputerUseRunState,
} from "../../src/data/computer-use.js";
import { createEnvironment } from "../../src/data/environments.js";
import { upsertHost } from "../../src/data/hosts.js";
import { createProject } from "../../src/data/projects.js";
import { createThread } from "../../src/data/threads.js";
import { migrate } from "../../src/migrate.js";
import { noopNotifier } from "../../src/notifier.js";

function setup() {
  const db = createConnection(":memory:");
  migrate(db);
  const host = upsertHost(db, noopNotifier, {
    name: "test-host",
    type: "persistent",
  });
  const { project } = createProject(db, noopNotifier, {
    name: "test-project",
    source: {
      type: "local_path",
      hostId: host.id,
      path: "/tmp/test-project",
    },
  });
  const environment = createEnvironment(db, noopNotifier, {
    projectId: project.id,
    hostId: host.id,
    workspaceProvisionType: "unmanaged",
    status: "ready",
  });
  const thread = createThread(db, noopNotifier, {
    projectId: project.id,
    environmentId: environment.id,
    providerId: "codex",
  });
  const siblingThread = createThread(db, noopNotifier, {
    projectId: project.id,
    environmentId: environment.id,
    providerId: "codex",
  });
  return { db, host, siblingThread, thread };
}

const target = {
  appId: "com.apple.TextEdit",
  appDisplayName: "TextEdit",
} as const;

const proposal = {
  kind: "scroll",
  target,
  elementIndex: "42",
  expectedElementText: "Scroll area: Document",
  direction: "down",
  pages: COMPUTER_USE_SCROLL_PAGES,
} as const;

describe("Computer Use persistence", () => {
  it("stores bounded run and action audit data without screen contents", () => {
    const { db, host, thread } = setup();
    const run = createComputerUseRun(db, {
      hostId: host.id,
      target,
      threadId: thread.id,
    });
    const action = createComputerUseAction(db, {
      approvalInteractionId: "pint_approval",
      hostId: host.id,
      proposal,
      providerToolCallId: "tool-call-1",
      providerTurnId: "turn-1",
      runId: run.id,
      threadId: thread.id,
    });

    expect(getActiveComputerUseRunForThread(db, thread.id)).toEqual(run);
    expect(getComputerUseAction(db, action.id)).toEqual(action);
    expect(listComputerUseActionsForRun(db, run.id)).toEqual([action]);
    expect(listComputerUseActionsForRun(db, run.id, { limit: 1 })).toEqual([
      action,
    ]);
    expect(
      listComputerUseActionsForThread(db, thread.id, { limit: 1, offset: 0 }),
    ).toEqual([action]);
    expect(JSON.stringify(action)).not.toContain("screenshot");
    expect(JSON.stringify(action)).not.toContain("dataBase64");
  });

  it("allows only one open run per thread", () => {
    const { db, host, thread } = setup();
    const run = createComputerUseRun(db, {
      hostId: host.id,
      target,
      threadId: thread.id,
    });
    expect(() =>
      createComputerUseRun(db, {
        hostId: host.id,
        target,
        threadId: thread.id,
      }),
    ).toThrow();

    expect(
      updateComputerUseRunState(db, {
        allowedCurrentStatuses: ["planning"],
        completedAt: Date.now(),
        currentActionId: null,
        failureCode: null,
        failureMessage: null,
        id: run.id,
        status: "succeeded",
      })?.status,
    ).toBe("succeeded");
    expect(getLatestComputerUseRunForThread(db, thread.id)?.status).toBe(
      "succeeded",
    );
    expect(() =>
      createComputerUseRun(db, {
        hostId: host.id,
        target,
        threadId: thread.id,
      }),
    ).not.toThrow();
  });

  it("keeps active-run lookup and equal-timestamp audit pages deterministic", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-14T00:00:00.000Z"));
    try {
      const { db, host, thread } = setup();
      const completedRun = createComputerUseRun(db, {
        hostId: host.id,
        target,
        threadId: thread.id,
      });
      const firstAction = createComputerUseAction(db, {
        approvalInteractionId: "pint_first",
        hostId: host.id,
        proposal,
        providerToolCallId: "call-first",
        providerTurnId: "turn-first",
        runId: completedRun.id,
        threadId: thread.id,
      });
      const secondAction = createComputerUseAction(db, {
        approvalInteractionId: "pint_second",
        hostId: host.id,
        proposal,
        providerToolCallId: "call-second",
        providerTurnId: "turn-second",
        runId: completedRun.id,
        threadId: thread.id,
      });
      updateComputerUseRunState(db, {
        allowedCurrentStatuses: ["planning"],
        completedAt: Date.now(),
        currentActionId: null,
        failureCode: null,
        failureMessage: null,
        id: completedRun.id,
        status: "succeeded",
      });
      const activeRun = createComputerUseRun(db, {
        hostId: host.id,
        target,
        threadId: thread.id,
      });

      expect(getLatestComputerUseRunForThread(db, thread.id)?.id).toBe(
        activeRun.id,
      );
      const expectedActionIds = [firstAction.id, secondAction.id].sort((a, b) =>
        b.localeCompare(a),
      );
      expect(
        listComputerUseActionsForRun(db, completedRun.id, {
          limit: 2,
          offset: 0,
        }).map((action) => action.id),
      ).toEqual(expectedActionIds);
      expect(
        listComputerUseActionsForThread(db, thread.id, {
          limit: 1,
          offset: 0,
        }).map((action) => action.id),
      ).toEqual(expectedActionIds.slice(0, 1));
      expect(
        listComputerUseActionsForThread(db, thread.id, {
          limit: 1,
          offset: 1,
        }).map((action) => action.id),
      ).toEqual(expectedActionIds.slice(1, 2));
    } finally {
      vi.useRealTimers();
    }
  });

  it("prevents two sibling threads from executing UI actions on one host", () => {
    const { db, host, siblingThread, thread } = setup();
    const firstRun = createComputerUseRun(db, {
      hostId: host.id,
      target,
      threadId: thread.id,
    });
    const secondRun = createComputerUseRun(db, {
      hostId: host.id,
      target,
      threadId: siblingThread.id,
    });
    const firstAction = createComputerUseAction(db, {
      approvalInteractionId: "pint_first",
      hostId: host.id,
      proposal,
      providerToolCallId: "call-first",
      providerTurnId: "turn-first",
      runId: firstRun.id,
      threadId: thread.id,
    });
    const secondAction = createComputerUseAction(db, {
      approvalInteractionId: "pint_second",
      hostId: host.id,
      proposal,
      providerToolCallId: "call-second",
      providerTurnId: "turn-second",
      runId: secondRun.id,
      threadId: siblingThread.id,
    });

    expect(
      updateComputerUseActionState(db, {
        allowedCurrentStatuses: ["awaiting-confirmation"],
        completedAt: null,
        failureCode: null,
        failureMessage: null,
        id: firstAction.id,
        startedAt: Date.now(),
        status: "executing",
        verificationSummary: null,
      })?.status,
    ).toBe("executing");
    expect(() =>
      updateComputerUseActionState(db, {
        allowedCurrentStatuses: ["awaiting-confirmation"],
        completedAt: null,
        failureCode: null,
        failureMessage: null,
        id: secondAction.id,
        startedAt: Date.now(),
        status: "executing",
        verificationSummary: null,
      }),
    ).toThrow();
  });

  it("fails interrupted execution instead of making it retryable", () => {
    const { db, host, thread } = setup();
    const run = createComputerUseRun(db, {
      hostId: host.id,
      target,
      threadId: thread.id,
    });
    const action = createComputerUseAction(db, {
      approvalInteractionId: "pint_approval",
      hostId: host.id,
      proposal,
      providerToolCallId: "tool-call-1",
      providerTurnId: "turn-1",
      runId: run.id,
      threadId: thread.id,
    });
    updateComputerUseActionState(db, {
      allowedCurrentStatuses: ["awaiting-confirmation"],
      completedAt: null,
      failureCode: null,
      failureMessage: null,
      id: action.id,
      startedAt: Date.now(),
      status: "executing",
      verificationSummary: null,
    });
    updateComputerUseRunState(db, {
      allowedCurrentStatuses: ["planning"],
      completedAt: null,
      currentActionId: action.id,
      failureCode: null,
      failureMessage: null,
      id: run.id,
      status: "executing",
    });

    expect(
      failInterruptedComputerUseExecutions(db, {
        failureCode: "server-restarted",
        failureMessage: "Server restarted during Computer Use execution.",
      }),
    ).toEqual({ actionCount: 1, runCount: 1 });
    expect(getComputerUseAction(db, action.id)).toMatchObject({
      status: "failed",
      failureCode: "server-restarted",
    });
    expect(getActiveComputerUseRunForThread(db, thread.id)).toBeNull();
  });
});
