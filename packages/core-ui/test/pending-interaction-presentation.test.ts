import { describe, expect, it } from "vitest";
import type {
  ComputerUsePendingInteraction,
  PendingInteraction,
  PendingInteractionPayload,
} from "@bb/domain";
import { formatPendingInteractionSummary } from "../src/pending-interaction-presentation.js";

function createInteraction(
  payload: PendingInteractionPayload,
): PendingInteraction {
  const base = {
    id: "pint_123456789a",
    threadId: "thr_123",
    turnId: "turn_123",
    providerId: "codex",
    providerThreadId: "provider-thread-123",
    providerRequestId: "request-123",
    status: "pending" as const,
    resolution: null,
    statusReason: null,
    createdAt: 1,
    resolvedAt: null,
  };
  switch (payload.kind) {
    case "approval":
      return { ...base, payload };
    case "user_question":
      return { ...base, payload };
    default:
      return { ...base, payload };
  }
}

function createComputerUseInteraction(): ComputerUsePendingInteraction {
  const actionId = "cua_123";
  const runId = "cur_123";
  return {
    id: "pint_computer_use",
    threadId: "thr_123",
    turnId: "turn_123",
    origin: { kind: "computer_use", actionId, runId },
    status: "pending",
    payload: {
      kind: "approval",
      subject: {
        kind: "computer_use",
        actionId,
        runId,
        proposal: {
          kind: "scroll",
          target: {
            appId: "com.apple.Safari",
            appDisplayName: "Safari",
          },
          elementIndex: "7",
          expectedElementText: "Research results",
          direction: "down",
          pages: 0.25,
        },
      },
      reason: null,
      availableDecisions: ["allow_once", "deny"],
    },
    resolution: null,
    statusReason: null,
    createdAt: 1,
    resolvedAt: null,
  };
}

describe("pending interaction presentation", () => {
  it("formats command approval summaries differently per surface", () => {
    const interaction = createInteraction({
      kind: "approval",
      subject: {
        kind: "command",
        itemId: "item_123",
        command: "npm publish",
        cwd: "/tmp/project",
        actions: [],
        sessionGrant: null,
      },
      reason: "Needs approval to publish",
      availableDecisions: ["allow_once", "deny"],
    });

    expect(
      formatPendingInteractionSummary({
        interaction,
        surface: "app",
      }),
    ).toBe("Needs approval to publish");
    expect(
      formatPendingInteractionSummary({
        interaction,
        surface: "cli",
      }),
    ).toBe("Needs approval to publish");
  });

  it("formats permission request summaries differently per surface", () => {
    const interaction = createInteraction({
      kind: "approval",
      subject: {
        kind: "permission_grant",
        itemId: "item_123",
        toolName: "WebFetch",
        permissions: {
          network: { enabled: true },
          fileSystem: {
            read: ["/tmp/a", "/tmp/b"],
            write: [],
          },
        },
      },
      reason: null,
      availableDecisions: ["allow_once", "allow_for_session", "deny"],
    });

    expect(
      formatPendingInteractionSummary({
        interaction,
        surface: "app",
      }),
    ).toBe("Network access . Read 2 paths");
    expect(
      formatPendingInteractionSummary({
        interaction,
        surface: "cli",
      }),
    ).toBe("WebFetch");
  });

  it("summarizes the exact Computer Use application and direction", () => {
    const interaction = createComputerUseInteraction();

    expect(
      formatPendingInteractionSummary({ interaction, surface: "app" }),
    ).toBe("Scroll Safari down");
    expect(
      formatPendingInteractionSummary({ interaction, surface: "cli" }),
    ).toBe("Scroll Safari down");
  });
});
