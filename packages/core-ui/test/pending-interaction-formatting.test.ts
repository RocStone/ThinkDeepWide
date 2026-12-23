import { describe, expect, it } from "vitest";
import type {
  ComputerUsePendingInteraction,
  PendingInteraction,
  PendingInteractionPayload,
} from "@bb/domain";
import {
  buildPendingInteractionApprovalResolution,
  formatPendingInteractionApprovalResolutionOutcome,
  formatPendingInteractionSubjectDetailLines,
  summarizePendingInteractionRequestedPermissions,
} from "../src/index.js";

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
  const proposal = {
    kind: "scroll" as const,
    target: {
      appId: "com.apple.Safari",
      appDisplayName: "Safari",
    },
    elementIndex: "7",
    expectedElementText: "Research results",
    direction: "down" as const,
    pages: 0.25 as const,
  };
  return {
    id: "pint_computer_use",
    threadId: "thr_123",
    turnId: "turn_123",
    origin: {
      kind: "computer_use",
      actionId: "cua_123",
      runId: "cur_123",
    },
    status: "pending",
    payload: {
      kind: "approval",
      subject: {
        kind: "computer_use",
        actionId: "cua_123",
        runId: "cur_123",
        proposal,
      },
      reason: "Allow BB to scroll Safari?",
      availableDecisions: ["allow_once", "deny"],
    },
    resolution: null,
    statusReason: null,
    createdAt: 1,
    resolvedAt: null,
  };
}

describe("pending interaction formatting", () => {
  it("summarizes requested permissions consistently", () => {
    expect(
      summarizePendingInteractionRequestedPermissions({
        network: { enabled: true },
        fileSystem: {
          read: ["/tmp/read-a", "/tmp/read-b"],
          write: ["/tmp/write-a"],
        },
        macos: {
          preferences: "read_only",
          automations: "all",
          launchServices: true,
          accessibility: false,
          calendar: false,
          reminders: true,
          contacts: "none",
        },
      }),
    ).toEqual([
      "Network access",
      "Read 2 paths",
      "Write 1 path",
      "macOS launch services",
      "macOS reminders",
      "macOS preferences (read only)",
      "macOS automation (all apps)",
    ]);
  });

  it("formats approval outcomes consistently", () => {
    expect(
      formatPendingInteractionApprovalResolutionOutcome("allow_for_session"),
    ).toBe("approved for this session");
    expect(formatPendingInteractionApprovalResolutionOutcome("deny")).toBe(
      "denied",
    );
  });

  it("builds session approval resolutions with explicit command session grants", () => {
    const interaction = createInteraction({
      kind: "approval",
      subject: {
        kind: "command",
        itemId: "item_123",
        command: "curl https://example.com",
        cwd: "/tmp/project",
        actions: [{ type: "unknown", command: "curl https://example.com" }],
        sessionGrant: {
          network: { enabled: true },
          fileSystem: null,
        },
      },
      reason: "Needs network",
      availableDecisions: ["allow_once", "allow_for_session", "deny"],
    });

    expect(
      buildPendingInteractionApprovalResolution(
        interaction,
        "allow_for_session",
      ),
    ).toEqual({
      decision: "allow_for_session",
      grantedPermissions: {
        network: { enabled: true },
        fileSystem: null,
      },
    });

    expect(
      buildPendingInteractionApprovalResolution(interaction, "allow_once"),
    ).toEqual({
      decision: "allow_once",
      grantedPermissions: null,
    });

    expect(formatPendingInteractionSubjectDetailLines(interaction)).toEqual([
      "Command: curl https://example.com",
      "Cwd: /tmp/project",
      "Action: curl https://example.com",
      "Session grant: Network access",
    ]);
  });

  it("builds approval resolutions with explicit permission-grant permissions", () => {
    const interaction = createInteraction({
      kind: "approval",
      subject: {
        kind: "permission_grant",
        itemId: "item_123",
        toolName: "WebFetch",
        permissions: {
          network: { enabled: true },
          fileSystem: null,
        },
      },
      reason: "Needs network",
      availableDecisions: ["allow_once", "allow_for_session", "deny"],
    });

    expect(
      buildPendingInteractionApprovalResolution(interaction, "allow_once"),
    ).toEqual({
      decision: "allow_once",
      grantedPermissions: {
        network: { enabled: true },
        fileSystem: null,
      },
    });
  });

  it("shows the exact approved Computer Use target and grants no reusable permission", () => {
    const interaction = createComputerUseInteraction();

    expect(formatPendingInteractionSubjectDetailLines(interaction)).toEqual([
      "App: Safari (com.apple.Safari)",
      "Action: Scroll down by 0.25 page",
      "Target: [7] Research results",
    ]);
    expect(
      buildPendingInteractionApprovalResolution(interaction, "allow_once"),
    ).toEqual({
      decision: "allow_once",
      grantedPermissions: null,
    });
  });
});
