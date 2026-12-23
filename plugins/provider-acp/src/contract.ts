import { defineRpcContract } from "@get-bb/plugin-sdk";
import { experimental_aiServicesHostContract } from "@get-bb/plugin-sdk/ai-services";
import { experimental_nativeRootsHostContract } from "@get-bb/plugin-sdk/host";
import {
  experimental_acpAgentProbeSchema,
  type AcpAgentProbe,
} from "@get-bb/plugin-sdk/provider-bridge/acp";
import { z } from "zod";

export type AcpProbeResult = AcpAgentProbe;

const emptyInput = z.object({}).strict();

export const grokAuthStateSchema = z.enum([
  "unknown",
  "authenticated",
  "unauthenticated",
  "authorizing",
  "error",
  "unavailable",
]);

export const grokAuthStatusSchema = z
  .object({
    state: grokAuthStateSchema,
    engineAvailable: z.boolean(),
    email: z.string().nullable(),
    authUrl: z.string().nullable(),
    mode: z.string().nullable(),
    requestSeq: z.number().int().positive().nullable(),
    message: z.string().nullable(),
  })
  .strict();

export const grokAuthHostSchema = z
  .object({
    id: z.string().min(1),
    name: z.string(),
    connection: z.enum(["connected", "disconnected"]),
    status: grokAuthStatusSchema,
  })
  .strict();

export const grokAuthViewSchema = z
  .object({ hosts: z.array(grokAuthHostSchema) })
  .strict();

export const grokAuthRpcContract = defineRpcContract({
  "grokAuth.get": {
    input: z.object({ hostId: z.string().min(1).nullable() }).strict(),
    output: grokAuthViewSchema,
  },
  "grokAuth.start": {
    input: z.object({ hostId: z.string().min(1) }).strict(),
    output: grokAuthViewSchema,
  },
  "grokAuth.submitCode": {
    input: z.object({ hostId: z.string().min(1), code: z.string() }).strict(),
    output: grokAuthViewSchema,
  },
  "grokAuth.cancel": {
    input: z.object({ hostId: z.string().min(1) }).strict(),
    output: grokAuthViewSchema,
  },
  "grokAuth.logout": {
    input: z.object({ hostId: z.string().min(1) }).strict(),
    output: grokAuthViewSchema,
  },
});

export const grokAuthHostContract = defineRpcContract({
  "grokAuth.status": {
    input: emptyInput,
    output: grokAuthStatusSchema,
  },
  "grokAuth.start": {
    input: z.object({ requestSeq: z.number().int().positive() }).strict(),
    output: grokAuthStatusSchema,
  },
  "grokAuth.submitCode": {
    input: z.object({ code: z.string() }).strict(),
    output: grokAuthStatusSchema,
  },
  "grokAuth.cancel": {
    input: emptyInput,
    output: grokAuthStatusSchema,
  },
  "grokAuth.logout": {
    input: emptyInput,
    output: grokAuthStatusSchema,
  },
});

export const acpHostContract = defineRpcContract({
  ...experimental_aiServicesHostContract,
  probeAgent: {
    input: z
      .object({
        command: z.string().min(1),
        args: z.array(z.string()),
        env: z.record(z.string(), z.string()),
      })
      .strict(),
    output: experimental_acpAgentProbeSchema,
  },
  ...grokAuthHostContract,
  ...experimental_nativeRootsHostContract,
});
