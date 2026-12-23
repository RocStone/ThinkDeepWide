import { z } from "zod";

export const sshConnectionStatusSchema = z.enum([
  "disconnected",
  "connecting",
  "connected",
  "error",
]);
export type SshConnectionStatus = z.infer<typeof sshConnectionStatusSchema>;

export const sshConnectionSchema = z
  .object({
    id: z.string().min(1),
    alias: z.string().min(1),
    hostId: z.string().min(1),
    enabled: z.boolean(),
    remoteTunnelPort: z.number().int().min(1).max(65535),
    remoteStartCommand: z.string().nullable(),
    status: sshConnectionStatusSchema,
    statusDetail: z.string().nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();
export type SshConnection = z.infer<typeof sshConnectionSchema>;

export const sshConnectionListResponseSchema = z
  .object({
    connections: z.array(sshConnectionSchema),
    availableAliases: z.array(z.string().min(1)),
  })
  .strict();
export type SshConnectionListResponse = z.infer<
  typeof sshConnectionListResponseSchema
>;

export const createSshConnectionRequestSchema = z
  .object({
    alias: z.string().trim().min(1).max(200),
    remoteTunnelPort: z.number().int().min(1024).max(65535).optional(),
    remoteStartCommand: z.string().trim().max(4_000).nullable().optional(),
  })
  .strict();
export type CreateSshConnectionRequest = z.infer<
  typeof createSshConnectionRequestSchema
>;

export const updateSshConnectionRequestSchema = z
  .object({
    enabled: z.boolean().optional(),
    remoteTunnelPort: z.number().int().min(1024).max(65535).optional(),
    remoteStartCommand: z.string().trim().max(4_000).nullable().optional(),
  })
  .strict();
export type UpdateSshConnectionRequest = z.infer<
  typeof updateSshConnectionRequestSchema
>;
