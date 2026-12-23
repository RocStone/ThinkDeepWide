import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  codexAccountHostContract,
  codexAccountHostSignals,
  codexAccountLoginStartOutputSchema,
  codexAccountSchema,
  codexPendingLoginSchema,
} from "./account-contract.js";

export const CODEX_ACCOUNT_CHANGED_CHANNEL = "codex-account-changed";

const hostSummarySchema = z
  .object({
    id: z.string().min(1),
    name: z.string(),
    status: z.enum(["connected", "disconnected"]),
  })
  .strict();

const accountSettingsStatusSchema = z
  .object({
    hosts: z.array(hostSummarySchema),
    selectedHostId: z.string().nullable(),
    selectedHost: hostSummarySchema.nullable(),
    account: codexAccountSchema.nullable(),
    requiresOpenaiAuth: z.boolean(),
    pendingLogin: codexPendingLoginSchema.nullable(),
    error: z.string().nullable(),
  })
  .strict();

export const codexAccountRpcContract = defineRpcContract({
  "status.get": {
    input: z.object({ hostId: z.string().min(1).nullable() }).strict(),
    output: accountSettingsStatusSchema,
  },
  "host.select": {
    input: z.object({ hostId: z.string().min(1) }).strict(),
    output: accountSettingsStatusSchema,
  },
  "account.login.start": {
    input: z.object({ hostId: z.string().min(1) }).strict(),
    output: z
      .object({
        hostId: z.string().min(1),
        login: codexAccountLoginStartOutputSchema,
      })
      .strict(),
  },
  "account.login.cancel": {
    input: z
      .object({ hostId: z.string().min(1), loginId: z.string().min(1) })
      .strict(),
    output: z
      .object({
        hostId: z.string().min(1),
        status: z.enum(["canceled", "notFound"]),
      })
      .strict(),
  },
  "account.logout": {
    input: z.object({ hostId: z.string().min(1) }).strict(),
    output: accountSettingsStatusSchema,
  },
});

export { codexAccountHostContract, codexAccountHostSignals };
export type CodexAccountSettingsStatus = z.infer<
  typeof accountSettingsStatusSchema
>;
export type CodexAccountHostSummary = z.infer<typeof hostSummarySchema>;
