import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const nativeExportProviderSchema = z.enum(["codex", "grok"]);
export type NativeExportProvider = z.infer<typeof nativeExportProviderSchema>;

export function isNativeExportProvider(
  providerId: string,
): providerId is NativeExportProvider {
  return nativeExportProviderSchema.safeParse(providerId).success;
}

export const nativeExportContract = defineRpcContract({
  exportConversation: {
    input: z
      .object({
        providerId: nativeExportProviderSchema,
        directoryPath: z.string().min(1),
        title: z.string().min(1).max(1_000),
        turns: z
          .array(
            z
              .object({
                prompt: z.string().min(1),
                response: z.string().min(1),
              })
              .strict(),
          )
          .min(1)
          .max(10_000),
      })
      .strict(),
    output: z.object({
      directoryPath: z.string(),
      sessionId: z.string(),
      providerId: nativeExportProviderSchema,
    }),
  },
});
