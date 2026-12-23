import { setTimeout as delay } from "node:timers/promises";
import { SERVER_DIRECT_AI_SERVICE_IDS } from "@get-bb/plugin-sdk/internal/host-policy";
import { jsonObjectSchema, type JsonObject, type JsonValue } from "@bb/domain";
import {
  parseProviderModelConfig,
  type ProviderModelInfo,
} from "@bb/config/inference-model";
import { validateToolCall } from "@earendil-works/pi-ai";
import type {
  Static,
  TSchema,
  Tool,
  ToolCall,
  Usage,
} from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import type { AppDeps, LoggedWorkSessionDeps } from "../../types.js";
import { ApiError } from "../../errors.js";
import { requireConnectedPrimaryHostId } from "../hosts/primary-host.js";
import { runtimeErrorLogFields } from "../lib/error-log-fields.js";
import {
  AI_SERVICE_ERROR_CODES,
  AiServiceCallError,
  isTransientAiServiceError,
} from "./ai-service-call.js";

type BaseInferenceDeps = Pick<AppDeps, "config" | "logger">;

type InferenceModels = ReturnType<typeof builtinModels>;

let inferenceModelsInstance: InferenceModels | undefined;

function getInferenceModels(): InferenceModels {
  inferenceModelsInstance ??= builtinModels();
  return inferenceModelsInstance;
}

export function isServerDirectAiServiceId(id: string): boolean {
  return SERVER_DIRECT_AI_SERVICE_IDS.includes(id);
}

function getInferenceModel(
  deps: BaseInferenceDeps,
  modelInfo: ProviderModelInfo,
): ReturnType<InferenceModels["getModel"]> | null {
  const model = getInferenceModels().getModel(
    modelInfo.provider,
    modelInfo.modelId,
  );
  if (!model) {
    deps.logger.warn(
      { provider: modelInfo.provider },
      "Unsupported inference provider",
    );
    return null;
  }
  return model;
}

const RESULT_TOOL_NAME = "result";
const DEFAULT_INFERENCE_TIMEOUT_MS = 30_000;

export const INFERENCE_POLICY = {
  hostRpcGraceMs: 1_000,
  commitMessage: { maxAttempts: 2, retryDelayMs: 0, timeoutMs: 5_000 },
  threadMetadata: { maxAttempts: 2, retryDelayMs: 250, timeoutMs: 5_000 },
  voiceTranscription: { maxAttempts: 2, retryDelayMs: 250, timeoutMs: 10_000 },
} as const;

interface InferenceCompleteArgs<T extends TSchema> {
  model?: string;
  prompt: string;
  schema: T;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface InferenceUsage {
  cachedInputTokens: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
}

export interface InferenceCompletion<T extends TSchema> {
  model: string | null;
  usage: InferenceUsage;
  value: Static<T> | null;
}

function unavailableInferenceUsage(): InferenceUsage {
  return {
    cachedInputTokens: null,
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
  };
}

function normalizeInferenceUsage(usage: InferenceUsage): InferenceUsage {
  if (usage.totalTokens !== null) return usage;
  const parts = [usage.inputTokens, usage.outputTokens].filter(
    (amount): amount is number => amount !== null,
  );
  if (parts.length === 0) return usage;
  return {
    ...usage,
    totalTokens: parts.reduce((sum, amount) => sum + amount, 0),
  };
}

function inferenceUsageFromService(
  usage:
    | {
        cachedInputTokens: number | null;
        inputTokens: number | null;
        outputTokens: number | null;
        totalTokens: number | null;
      }
    | undefined,
): InferenceUsage {
  if (usage === undefined) return unavailableInferenceUsage();
  return normalizeInferenceUsage({
    cachedInputTokens: usage.cachedInputTokens,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    totalTokens: usage.totalTokens,
  });
}

function inferenceUsageFromPiAi(usage: Usage): InferenceUsage {
  return normalizeInferenceUsage({
    cachedInputTokens: usage.cacheRead,
    inputTokens: usage.input,
    outputTokens: usage.output,
    totalTokens: usage.totalTokens,
  });
}

interface InferenceTimeoutErrorArgs {
  timeoutMs: number;
}

export class InferenceTimeoutError extends Error {
  readonly timeoutMs: number;

  constructor(args: InferenceTimeoutErrorArgs) {
    super(`Inference request timed out after ${args.timeoutMs}ms`);
    this.name = "InferenceTimeoutError";
    this.timeoutMs = args.timeoutMs;
  }
}

function toToolCallArguments(value: JsonValue): JsonObject {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Structured inference result must be a JSON object");
  }
  return value;
}

function validateStructuredResult<T extends TSchema>(
  schema: T,
  value: JsonValue,
): Static<T> {
  const tools: Tool<T>[] = [
    {
      name: RESULT_TOOL_NAME,
      description: "Return the result as structured JSON.",
      parameters: schema,
    },
  ];
  const toolCall: ToolCall = {
    type: "toolCall",
    id: "codex_result",
    name: RESULT_TOOL_NAME,
    arguments: toToolCallArguments(value),
  };

  return validateToolCall(tools, toolCall) as Static<T>;
}

function isUnavailableInferenceModel(error: unknown): boolean {
  return (
    error instanceof AiServiceCallError &&
    error.code === "request_failed" &&
    /\bmodel\b[^\n]*\b(?:unavailable|not found|not available|not supported|unsupported|does not exist|retired)\b/iu.test(
      error.message,
    )
  );
}

function isTransientInferenceError(error: Error): boolean {
  return (
    error instanceof InferenceTimeoutError || isTransientAiServiceError(error)
  );
}

interface InferenceCompleteWithFallbackArgs<T extends TSchema> {
  complete?: (
    model: string,
    prompt: string,
    timeoutMs: number,
  ) => Promise<Static<T> | null>;
  fallbackModel?: string;
  label: string;
  logContext?: JsonObject;
  maxAttempts: number;
  primaryModel?: string;
  prompt: string;
  retryDelayMs: number;
  schema: T;
  timeoutMs: number;
}

export async function inferenceCompleteWithFallback<T extends TSchema>(
  deps: LoggedWorkSessionDeps,
  args: InferenceCompleteWithFallbackArgs<T>,
): Promise<Static<T> | null> {
  const startedAt = Date.now();
  const maxAttempts = Math.max(1, args.maxAttempts);
  const primaryModel = args.primaryModel ?? deps.config.inferenceModel;
  const fallbackModel =
    args.fallbackModel ?? deps.config.inferenceFallbackModel;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const model = attempt === 1 ? primaryModel : fallbackModel;
    try {
      const value = args.complete
        ? await args.complete(model, args.prompt, args.timeoutMs)
        : await inferenceComplete(deps, {
            model,
            prompt: args.prompt,
            schema: args.schema,
            timeoutMs: args.timeoutMs,
          });
      if (attempt > 1) {
        deps.logger.info(
          {
            attempts: attempt,
            durationMs: Date.now() - startedAt,
            maxAttempts,
            model,
            reason: "transient-failure",
            timeoutMs: args.timeoutMs,
            ...args.logContext,
          },
          `${args.label} completed with fallback model`,
        );
      }
      if (value === null) {
        deps.logger.warn(
          {
            attempts: attempt,
            durationMs: Date.now() - startedAt,
            reason: "no-result",
            ...args.logContext,
          },
          `${args.label} returned no result`,
        );
      }
      return value;
    } catch (error) {
      const err =
        error instanceof Error
          ? error
          : new Error(`Non-Error thrown during ${args.label.toLowerCase()}`);
      const transient =
        isTransientInferenceError(err) || isUnavailableInferenceModel(err);
      if (transient && attempt < maxAttempts) {
        deps.logger.info(
          {
            attempt,
            errorCode:
              err instanceof ApiError
                ? err.body.code
                : err instanceof AiServiceCallError
                  ? AI_SERVICE_ERROR_CODES[err.code]
                  : "timeout",
            fallbackModel,
            maxAttempts,
            model,
            reason: "transient-failure",
            ...(err instanceof InferenceTimeoutError
              ? { timeoutMs: err.timeoutMs }
              : {}),
            ...args.logContext,
          },
          `${args.label} failed transiently; using fallback model`,
        );
        if (args.retryDelayMs > 0) {
          await delay(args.retryDelayMs);
        }
        continue;
      }
      const fields = {
        attempts: attempt,
        durationMs: Date.now() - startedAt,
        maxAttempts,
        model,
        ...args.logContext,
      };
      if (err instanceof InferenceTimeoutError) {
        deps.logger.info(
          { ...fields, reason: "timeout", timeoutMs: err.timeoutMs },
          `${args.label} timed out`,
        );
      } else {
        deps.logger.warn(
          {
            ...fields,
            ...runtimeErrorLogFields(deps.config, err),
            reason: "failed",
          },
          `${args.label} failed`,
        );
      }
      throw err;
    }
  }

  throw new Error("Inference fallback loop completed without an outcome");
}

async function completeWithAiService<T extends TSchema>(
  deps: LoggedWorkSessionDeps,
  modelInfo: ProviderModelInfo,
  args: InferenceCompleteArgs<T>,
): Promise<InferenceCompletion<T>> {
  const service = deps.aiServices.get(modelInfo.provider);
  if (service === null || !service.kinds.includes("inference")) {
    throw new ApiError(
      501,
      "not_configured",
      `No loaded plugin registers AI service "${modelInfo.provider}" for inference`,
    );
  }
  const hostId = requireConnectedPrimaryHostId(deps);
  const timeoutMs = args.timeoutMs ?? DEFAULT_INFERENCE_TIMEOUT_MS;
  const result = await service.completeInference(
    {
      serviceId: service.id,
      model: modelInfo.modelId,
      reasoningEffort: "none",
      prompt: args.prompt,
      outputSchema: jsonObjectSchema.parse(args.schema),
      timeoutMs,
    },
    {
      hostId,
      timeoutMs: timeoutMs + INFERENCE_POLICY.hostRpcGraceMs,
      ...(args.signal === undefined ? {} : { signal: args.signal }),
    },
  );
  if (!result.ok) {
    if (result.code === "timeout") {
      throw new InferenceTimeoutError({ timeoutMs });
    }
    throw new AiServiceCallError(service.id, result.code, result.message);
  }
  const value = validateStructuredResult(
    args.schema,
    jsonObjectSchema.parse(result.value),
  );
  return {
    model: args.model ?? deps.config.inferenceModel,
    usage: inferenceUsageFromService(result.usage),
    value,
  };
}

async function runInferenceComplete<T extends TSchema>(
  deps: LoggedWorkSessionDeps,
  args: InferenceCompleteArgs<T>,
): Promise<InferenceCompletion<T>> {
  const configuredModel = args.model ?? deps.config.inferenceModel;
  const modelInfo = parseProviderModelConfig({
    name:
      args.model === undefined ? "BB_INFERENCE" : "inference model override",
    value: configuredModel,
  });
  if (
    !isServerDirectAiServiceId(modelInfo.provider) &&
    deps.aiServices.get(modelInfo.provider) !== null
  ) {
    return completeWithAiService(deps, modelInfo, args);
  }

  const model = getInferenceModel(deps, modelInfo);
  if (!model) {
    return {
      model: null,
      usage: unavailableInferenceUsage(),
      value: null,
    };
  }

  const tools: Tool<T>[] = [
    {
      name: RESULT_TOOL_NAME,
      description: "Return the result as structured JSON.",
      parameters: args.schema,
    },
  ];

  const timeoutMs = args.timeoutMs;
  const abortController = timeoutMs ? new AbortController() : null;
  const signal =
    abortController === null
      ? args.signal
      : args.signal === undefined
        ? abortController.signal
        : AbortSignal.any([args.signal, abortController.signal]);
  const completionPromise = getInferenceModels().complete(
    model,
    {
      messages: [
        {
          role: "user",
          content: args.prompt,
          timestamp: Date.now(),
        },
      ],
      tools,
    },
    signal === undefined ? undefined : { signal },
  );

  let timer: ReturnType<typeof setTimeout> | null = null;
  const response = timeoutMs
    ? await Promise.race([
        completionPromise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new InferenceTimeoutError({ timeoutMs }));
            abortController?.abort();
          }, timeoutMs);
          timer.unref();
        }),
      ]).finally(() => {
        if (timer) {
          clearTimeout(timer);
        }
      })
    : await completionPromise;

  const toolCall = response.content.find(
    (item) => item.type === "toolCall" && item.name === RESULT_TOOL_NAME,
  );
  const value =
    !toolCall || toolCall.type !== "toolCall"
      ? null
      : (validateToolCall(tools, toolCall) as Static<T>);
  return {
    model: value === null ? null : configuredModel,
    usage: inferenceUsageFromPiAi(response.usage),
    value,
  };
}

export async function inferenceComplete<T extends TSchema>(
  deps: LoggedWorkSessionDeps,
  args: InferenceCompleteArgs<T>,
): Promise<Static<T> | null> {
  const completion = await runInferenceComplete(deps, args);
  return completion.value;
}

export async function inferenceCompleteWithUsage<T extends TSchema>(
  deps: LoggedWorkSessionDeps,
  args: InferenceCompleteArgs<T> & { fallbackModel?: string },
): Promise<InferenceCompletion<T>> {
  if (args.fallbackModel === undefined) return runInferenceComplete(deps, args);
  const timeoutMs = args.timeoutMs ?? DEFAULT_INFERENCE_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  const signal = AbortSignal.any([
    AbortSignal.timeout(timeoutMs),
    ...(args.signal === undefined ? [] : [args.signal]),
  ]);
  signal.throwIfAborted();
  try {
    return await runInferenceComplete(deps, {
      ...args,
      signal,
      timeoutMs,
    });
  } catch (error) {
    const remainingMs = deadline - Date.now();
    if (
      signal.aborted ||
      remainingMs <= 0 ||
      !(error instanceof Error) ||
      (!(error instanceof AiServiceCallError && error.transient) &&
        !isUnavailableInferenceModel(error))
    ) {
      throw error;
    }
    return runInferenceComplete(deps, {
      ...args,
      model: args.fallbackModel,
      signal,
      timeoutMs: remainingMs,
    });
  }
}
