import { z } from "zod";
export type {
  ProviderMcpListResult,
  ProviderMcpLoginResult,
  ProviderMcpOperationResult,
  ProviderMcpReloadResult,
  ProviderMcpOperation,
  ProviderMcpServer,
} from "@bb/provider-bridge-protocol";

export const systemMcpTargetSchema = z
  .object({
    hostId: z.string().min(1),
    providerId: z.string().min(1),
    threadId: z.string().min(1).optional(),
  })
  .strict();

export const systemMcpListQuerySchema = systemMcpTargetSchema.extend({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});
export const systemMcpLoginRequestSchema = systemMcpTargetSchema.extend({
  name: z.string().min(1),
});
export const systemMcpCancelRequestSchema = systemMcpTargetSchema.extend({
  operationId: z.string().min(1),
});
export type SystemMcpTarget = z.infer<typeof systemMcpTargetSchema>;
export type SystemMcpListQuery = z.infer<typeof systemMcpListQuerySchema>;
export type SystemMcpLoginRequest = z.infer<typeof systemMcpLoginRequestSchema>;
export type SystemMcpCancelRequest = z.infer<
  typeof systemMcpCancelRequestSchema
>;
