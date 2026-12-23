import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

/**
 * The subset of the native Codex account protocol used by the Settings
 * surface.  The host entry owns the native process; the server only forwards
 * these typed requests to the selected Host.
 */

const accountPlanTypeSchema = z.string().min(1);

export const codexAccountSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("apiKey") }).passthrough(),
  z
    .object({
      type: z.literal("chatgpt"),
      email: z.string().nullable(),
      planType: accountPlanTypeSchema,
    })
    .passthrough(),
  z
    .object({
      type: z.literal("amazonBedrock"),
      usesCodexManagedCredentials: z.boolean().optional(),
    })
    .passthrough(),
]);

export const CODEX_ACCOUNT_LOGIN_TTL_MS = 10 * 60_000;
export const codexPendingLoginSchema = z
  .object({
    loginId: z.string().min(1),
    authUrl: z.string().min(1),
    expiresAt: z.number(),
  })
  .strict();

export const codexAccountReadOutputSchema = z
  .object({
    account: codexAccountSchema.nullable().optional(),
    requiresOpenaiAuth: z.boolean(),
    pendingLogin: codexPendingLoginSchema.optional(),
  })
  .passthrough();

export const codexAccountLoginStartOutputSchema = z
  .object({
    type: z.literal("chatgpt"),
    authUrl: z.string().min(1),
    loginId: z.string().min(1),
  })
  .passthrough();

export const codexAccountLoginCompletedSchema = z
  .object({
    loginId: z.string().nullable().optional(),
    success: z.boolean(),
    error: z.string().nullable().optional(),
    onboardingEntrypoint: z.string().nullable().optional(),
  })
  .passthrough();

export const codexAccountUpdatedSchema = z
  .object({
    authMode: z.string().nullable().optional(),
    planType: z.string().nullable().optional(),
    reason: z.string().nullable().optional(),
  })
  .passthrough();

export const codexAccountHostContract = defineRpcContract({
  "account/read": {
    input: z.object({ refreshToken: z.boolean().optional() }).strict(),
    output: codexAccountReadOutputSchema,
  },
  "account/login/start": {
    input: z.object({ type: z.literal("chatgpt") }).strict(),
    output: codexAccountLoginStartOutputSchema,
  },
  "account/login/cancel": {
    input: z.object({ loginId: z.string().min(1) }).strict(),
    output: z.object({ status: z.enum(["canceled", "notFound"]) }).strict(),
  },
  "account/logout": {
    input: z.null(),
    output: z.object({}).strict(),
  },
});

export const codexAccountHostSignals = {
  "account/login/completed": {
    payload: codexAccountLoginCompletedSchema,
  },
  "account/updated": {
    payload: codexAccountUpdatedSchema,
  },
} as const;

export type CodexAccount = z.infer<typeof codexAccountSchema>;
export type CodexAccountReadOutput = z.infer<
  typeof codexAccountReadOutputSchema
>;
export type CodexAccountLoginStartOutput = z.infer<
  typeof codexAccountLoginStartOutputSchema
>;
