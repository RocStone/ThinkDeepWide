import { z } from "zod";

export const COMPUTER_USE_APP_ID_MAX_LENGTH = 255;
export const COMPUTER_USE_DISPLAY_NAME_MAX_LENGTH = 160;
export const COMPUTER_USE_ELEMENT_TEXT_MAX_LENGTH = 500;
export const COMPUTER_USE_FAILURE_MESSAGE_MAX_LENGTH = 500;
export const COMPUTER_USE_SCROLL_PAGES = 0.25 as const;

export const computerUseCapabilityStateValues = [
  "unavailable",
  "permission-required",
  "ready",
  "permission-denied",
  "permission-revoked",
  "unsupported",
  "driver-failed",
] as const;
export const computerUseCapabilityStateSchema = z.enum(
  computerUseCapabilityStateValues,
);
export type ComputerUseCapabilityState = z.infer<
  typeof computerUseCapabilityStateSchema
>;

export const computerUseFailureCodeValues = [
  "host-offline",
  "unsupported-platform",
  "driver-missing",
  "driver-signature-invalid",
  "driver-startup-failed",
  "permission-required",
  "permission-denied",
  "permission-revoked",
  "screen-locked",
  "target-resolution-failed",
  "target-drift",
  "user-intervened",
  "cancelled",
  "unknown-effect",
  "host-disconnected",
  "server-restarted",
  "driver-failed",
  "not-enabled",
] as const;
export const computerUseFailureCodeSchema = z.enum(
  computerUseFailureCodeValues,
);
export type ComputerUseFailureCode = z.infer<
  typeof computerUseFailureCodeSchema
>;

export const computerUseSupportedActionSchema = z.literal("scroll");
export type ComputerUseSupportedAction = z.infer<
  typeof computerUseSupportedActionSchema
>;

export const computerUseCapabilitySchema = z
  .object({
    hostId: z.string().min(1),
    state: computerUseCapabilityStateSchema,
    supportedActions: z.array(computerUseSupportedActionSchema),
    reasonCode: computerUseFailureCodeSchema.nullable(),
    checkedAt: z.number().int().nonnegative(),
  })
  .strict();
export type ComputerUseCapability = z.infer<typeof computerUseCapabilitySchema>;

export const computerUseTargetSchema = z
  .object({
    /** Canonical id returned by the official `list_apps` tool. */
    appId: z.string().min(1).max(COMPUTER_USE_APP_ID_MAX_LENGTH),
    appDisplayName: z.string().min(1).max(COMPUTER_USE_DISPLAY_NAME_MAX_LENGTH),
  })
  .strict();
export type ComputerUseTarget = z.infer<typeof computerUseTargetSchema>;

export const computerUseScrollDirectionValues = [
  "up",
  "down",
  "left",
  "right",
] as const;
export const computerUseScrollDirectionSchema = z.enum(
  computerUseScrollDirectionValues,
);
export type ComputerUseScrollDirection = z.infer<
  typeof computerUseScrollDirectionSchema
>;

export const computerUseElementIndexSchema = z
  .string()
  .regex(/^(?:0|[1-9][0-9]*)$/u)
  .max(20);

export const computerUseScrollProposalSchema = z
  .object({
    kind: z.literal("scroll"),
    target: computerUseTargetSchema,
    elementIndex: computerUseElementIndexSchema,
    expectedElementText: z
      .string()
      .trim()
      .min(1)
      .max(COMPUTER_USE_ELEMENT_TEXT_MAX_LENGTH),
    direction: computerUseScrollDirectionSchema,
    pages: z.literal(COMPUTER_USE_SCROLL_PAGES),
  })
  .strict();
export const computerUseActionProposalSchema = computerUseScrollProposalSchema;
export type ComputerUseActionProposal = z.infer<
  typeof computerUseActionProposalSchema
>;

export const computerUseRunStatusValues = [
  "planning",
  "awaiting-action-confirmation",
  "executing",
  "verifying",
  "paused",
  "cancelled",
  "succeeded",
  "failed",
] as const;
export const computerUseRunStatusSchema = z.enum(computerUseRunStatusValues);
export type ComputerUseRunStatus = z.infer<typeof computerUseRunStatusSchema>;

export const computerUseActionStatusValues = [
  "awaiting-confirmation",
  "executing",
  "verifying",
  "verified",
  "rejected",
  "invalidated",
  "cancelled",
  "failed",
] as const;
export const computerUseActionStatusSchema = z.enum(
  computerUseActionStatusValues,
);
export type ComputerUseActionStatus = z.infer<
  typeof computerUseActionStatusSchema
>;

export const computerUseRunSchema = z
  .object({
    id: z.string().min(1),
    threadId: z.string().min(1),
    hostId: z.string().min(1),
    target: computerUseTargetSchema,
    status: computerUseRunStatusSchema,
    currentActionId: z.string().min(1).nullable(),
    failureCode: computerUseFailureCodeSchema.nullable(),
    failureMessage: z
      .string()
      .min(1)
      .max(COMPUTER_USE_FAILURE_MESSAGE_MAX_LENGTH)
      .nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    completedAt: z.number().int().nonnegative().nullable(),
  })
  .strict();
export type ComputerUseRun = z.infer<typeof computerUseRunSchema>;

export const computerUseActionSchema = z
  .object({
    id: z.string().min(1),
    runId: z.string().min(1),
    threadId: z.string().min(1),
    hostId: z.string().min(1),
    providerTurnId: z.string().min(1),
    providerToolCallId: z.string().min(1),
    kind: z.literal("scroll"),
    risk: z.literal("reversible"),
    status: computerUseActionStatusSchema,
    proposal: computerUseActionProposalSchema,
    approvalInteractionId: z.string().min(1).nullable(),
    verificationSummary: z
      .string()
      .min(1)
      .max(COMPUTER_USE_FAILURE_MESSAGE_MAX_LENGTH)
      .nullable(),
    failureCode: computerUseFailureCodeSchema.nullable(),
    failureMessage: z
      .string()
      .min(1)
      .max(COMPUTER_USE_FAILURE_MESSAGE_MAX_LENGTH)
      .nullable(),
    createdAt: z.number().int().nonnegative(),
    startedAt: z.number().int().nonnegative().nullable(),
    completedAt: z.number().int().nonnegative().nullable(),
  })
  .strict();
export type ComputerUseAction = z.infer<typeof computerUseActionSchema>;

export const computerUseTimelineMetadataSchema = z
  .object({
    actionId: z.string().min(1),
    runId: z.string().min(1),
    kind: z.literal("scroll"),
    appId: z.string().min(1).max(COMPUTER_USE_APP_ID_MAX_LENGTH),
    appDisplayName: z.string().min(1).max(COMPUTER_USE_DISPLAY_NAME_MAX_LENGTH),
    elementIndex: computerUseElementIndexSchema,
    expectedElementText: z
      .string()
      .min(1)
      .max(COMPUTER_USE_ELEMENT_TEXT_MAX_LENGTH),
    direction: computerUseScrollDirectionSchema,
    pages: z.literal(COMPUTER_USE_SCROLL_PAGES),
    failureCode: computerUseFailureCodeSchema.nullable(),
  })
  .strict();
export type ComputerUseTimelineMetadata = z.infer<
  typeof computerUseTimelineMetadataSchema
>;

const activeComputerUseRunStatuses = new Set<ComputerUseRunStatus>([
  "planning",
  "awaiting-action-confirmation",
  "executing",
  "verifying",
  "paused",
]);

export function isActiveComputerUseRunStatus(
  status: ComputerUseRunStatus,
): boolean {
  return activeComputerUseRunStatuses.has(status);
}

const activeComputerUseActionStatuses = new Set<ComputerUseActionStatus>([
  "executing",
  "verifying",
]);

export function isExecutingComputerUseActionStatus(
  status: ComputerUseActionStatus,
): boolean {
  return activeComputerUseActionStatuses.has(status);
}
