import type { ServerRuntimeConfig } from "../../types.js";

export function helperModelsForProvider(
  config: Pick<
    ServerRuntimeConfig,
    "inferenceModel" | "inferenceFallbackModel"
  >,
  providerId: string | undefined,
) {
  return providerId === "grok"
    ? { model: "grok/grok-4.6", fallbackModel: "grok/grok-4.5" }
    : {
        model: config.inferenceModel,
        fallbackModel: config.inferenceFallbackModel,
      };
}
