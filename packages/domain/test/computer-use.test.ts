import { describe, expect, it } from "vitest";
import {
  COMPUTER_USE_SCROLL_PAGES,
  computerUseActionProposalSchema,
  computerUseActionSchema,
  computerUseTimelineMetadataSchema,
  isActiveComputerUseRunStatus,
  isExecutingComputerUseActionStatus,
} from "../src/computer-use.js";

const proposal = {
  kind: "scroll",
  target: {
    appId: "com.apple.TextEdit",
    appDisplayName: "TextEdit",
  },
  elementIndex: "42",
  expectedElementText: "Scroll area: Document",
  direction: "down",
  pages: COMPUTER_USE_SCROLL_PAGES,
} as const;

describe("Computer Use contracts", () => {
  it("accepts only the bounded scroll proposal", () => {
    expect(computerUseActionProposalSchema.parse(proposal)).toEqual(proposal);
    expect(
      computerUseActionProposalSchema.safeParse({
        ...proposal,
        direction: "d",
      }).success,
    ).toBe(false);
    expect(
      computerUseActionProposalSchema.safeParse({
        ...proposal,
        pages: 1,
      }).success,
    ).toBe(false);
    expect(
      computerUseActionProposalSchema.safeParse({
        ...proposal,
        x: 100,
        y: 200,
      }).success,
    ).toBe(false);
    expect(
      computerUseActionProposalSchema.safeParse({
        ...proposal,
        javascript: "doAnything()",
      }).success,
    ).toBe(false);
  });

  it("requires a reversible risk classification for the first action", () => {
    const action = {
      id: "cua_1",
      runId: "cur_1",
      threadId: "thr_1",
      hostId: "host_1",
      providerTurnId: "turn_1",
      providerToolCallId: "call_1",
      kind: "scroll",
      risk: "reversible",
      status: "awaiting-confirmation",
      proposal,
      approvalInteractionId: null,
      verificationSummary: null,
      failureCode: null,
      failureMessage: null,
      createdAt: 1,
      startedAt: null,
      completedAt: null,
    } as const;
    expect(computerUseActionSchema.parse(action)).toEqual(action);
    expect(
      computerUseActionSchema.safeParse({
        ...action,
        risk: "consequential",
      }).success,
    ).toBe(false);
  });

  it("distinguishes resumable runs from active OS execution", () => {
    expect(isActiveComputerUseRunStatus("planning")).toBe(true);
    expect(isActiveComputerUseRunStatus("paused")).toBe(true);
    expect(isActiveComputerUseRunStatus("failed")).toBe(false);
    expect(isExecutingComputerUseActionStatus("executing")).toBe(true);
    expect(isExecutingComputerUseActionStatus("verifying")).toBe(true);
    expect(isExecutingComputerUseActionStatus("awaiting-confirmation")).toBe(
      false,
    );
  });

  it("keeps raw Accessibility trees and screenshots out of Timeline metadata", () => {
    const metadata = {
      actionId: "cua_1",
      runId: "cur_1",
      kind: "scroll",
      appId: proposal.target.appId,
      appDisplayName: proposal.target.appDisplayName,
      elementIndex: proposal.elementIndex,
      expectedElementText: proposal.expectedElementText,
      direction: proposal.direction,
      pages: proposal.pages,
      failureCode: null,
    } as const;
    expect(computerUseTimelineMetadataSchema.parse(metadata)).toEqual(metadata);
    expect(
      computerUseTimelineMetadataSchema.safeParse({
        ...metadata,
        screenshot: "data:image/png;base64,secret",
      }).success,
    ).toBe(false);
    expect(
      computerUseTimelineMetadataSchema.safeParse({
        ...metadata,
        accessibilityTree: "private window contents",
      }).success,
    ).toBe(false);
  });
});
