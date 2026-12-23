import { z } from "zod";
import { providerMaintenanceParamsSchema } from "./provider-maintenance.js";

export const providerMcpTargetSchema = providerMaintenanceParamsSchema.extend({
  threadId: z.string().min(1).optional(),
});

export const providerMcpListParamsSchema = providerMcpTargetSchema.extend({
  cursor: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(200).optional(),
});

export const providerMcpLoginParamsSchema = providerMcpTargetSchema.extend({
  name: z.string().min(1),
});

export const providerMcpOperationParamsSchema = providerMcpTargetSchema.extend({
  operationId: z.string().min(1),
});

export const providerMcpServerSchema = z.object({
  name: z.string().min(1),
  pluginId: z.string().nullable(),
  runtimeStatus: z
    .enum([
      "notStarted",
      "starting",
      "connected",
      "authenticationRequired",
      "failed",
      "cancelled",
      "disabled",
    ])
    .nullable(),
  authStatus: z.enum([
    "unknown",
    "unsupported",
    "notLoggedIn",
    "bearerToken",
    "oAuth",
  ]),
  toolNames: z.array(z.string()),
  resourceCount: z.number().int().nonnegative(),
  resourceTemplateCount: z.number().int().nonnegative(),
});

export const providerMcpOperationSchema = z.object({
  id: z.string().min(1),
  serverName: z.string().min(1),
  threadId: z.string().nullable(),
  state: z.enum(["pending", "succeeded", "failed", "cancelled", "interrupted"]),
  error: z.string().nullable(),
  startedAt: z.number().int(),
  completedAt: z.number().int().nullable(),
});

const unsupported = z.object({ supported: z.literal(false) });

export const providerMcpListResultSchema = z.discriminatedUnion("supported", [
  unsupported,
  z.object({
    supported: z.literal(true),
    servers: z.array(providerMcpServerSchema),
    nextCursor: z.string().nullable(),
    operations: z.array(providerMcpOperationSchema),
  }),
]);

export const providerMcpLoginResultSchema = z.discriminatedUnion("supported", [
  unsupported,
  z.object({
    supported: z.literal(true),
    authorizationUrl: z.string().url(),
    operation: providerMcpOperationSchema,
  }),
]);

export const providerMcpOperationResultSchema = z.discriminatedUnion(
  "supported",
  [
    unsupported,
    z.object({
      supported: z.literal(true),
      operation: providerMcpOperationSchema,
    }),
  ],
);

export const providerMcpReloadResultSchema = z.discriminatedUnion("supported", [
  unsupported,
  z.object({
    supported: z.literal(true),
    reloadedThreadCount: z.number().int().nonnegative(),
  }),
]);

export type ProviderMcpTarget = z.infer<typeof providerMcpTargetSchema>;
export type ProviderMcpListParams = z.infer<typeof providerMcpListParamsSchema>;
export type ProviderMcpLoginParams = z.infer<
  typeof providerMcpLoginParamsSchema
>;
export type ProviderMcpOperationParams = z.infer<
  typeof providerMcpOperationParamsSchema
>;
export type ProviderMcpServer = z.infer<typeof providerMcpServerSchema>;
export type ProviderMcpOperation = z.infer<typeof providerMcpOperationSchema>;
export type ProviderMcpListResult = z.infer<typeof providerMcpListResultSchema>;
export type ProviderMcpLoginResult = z.infer<
  typeof providerMcpLoginResultSchema
>;
export type ProviderMcpOperationResult = z.infer<
  typeof providerMcpOperationResultSchema
>;
export type ProviderMcpReloadResult = z.infer<
  typeof providerMcpReloadResultSchema
>;
