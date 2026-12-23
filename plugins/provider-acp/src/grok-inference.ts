import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { JsonValue } from "@get-bb/plugin-sdk";
import type {
  ExperimentalAiInferenceCompleteInput,
  ExperimentalAiInferenceCompleteOutput,
  ExperimentalAiInferenceUsage,
  ExperimentalAiServiceErrorCode,
} from "@get-bb/plugin-sdk/ai-services";
import { z } from "zod";
import { grokHelperClientVersion } from "./grok-helper-client-version.js";

export const GROK_HELPER_MODELS = ["grok-4.6", "grok-4.5"] as const;
const GROK_PROXY_BASE = "https://cli-chat-proxy.grok.com/v1";
const GROK_API_BASE = "https://api.x.ai/v1";
const GROK_TOKEN_AUTH_HEADER = "xai-grok-cli";
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_ERROR_BYTES = 4 * 1024;

type InferenceInput = ExperimentalAiInferenceCompleteInput;
type JsonObject = { [key: string]: JsonValue };
type InferenceSuccess = Extract<
  ExperimentalAiInferenceCompleteOutput,
  { ok: true }
>;

interface GrokCredentials {
  key: string;
  userId: string | null;
  email: string | null;
  expired: boolean;
  apiKey: boolean;
}

interface GrokResponseText {
  text: string;
  usage?: ExperimentalAiInferenceUsage;
}

export class GrokAiServiceFailure extends Error {
  readonly code: ExperimentalAiServiceErrorCode;
  readonly detailCode: string;

  constructor(
    code: ExperimentalAiServiceErrorCode,
    detailCode: string,
    message: string,
  ) {
    super(message);
    this.name = "GrokAiServiceFailure";
    this.code = code;
    this.detailCode = detailCode;
  }
}

export function toGrokAiServiceFailure(error: unknown): {
  ok: false;
  code: ExperimentalAiServiceErrorCode;
  message: string;
} {
  if (error instanceof GrokAiServiceFailure) {
    return { ok: false, code: error.code, message: error.message };
  }
  if (error instanceof Error && error.name === "AbortError") {
    return {
      ok: false,
      code: "timeout",
      message: "Grok helper request timed out.",
    };
  }
  return {
    ok: false,
    code: "request_failed",
    message: "Grok helper request failed.",
  };
}

const grokAuthEntrySchema = z
  .object({
    key: z.string().min(1),
    user_id: z.string().optional(),
    email: z.string().email().nullable().optional(),
    expires_at: z.string().nullable().optional(),
    auth_mode: z.string().optional(),
  })
  .passthrough();

const grokAuthStoreSchema = z.record(z.string(), grokAuthEntrySchema);

function grokHome(env: NodeJS.ProcessEnv): string {
  const configured = env.GROK_HOME?.trim();
  return configured || path.join(os.homedir(), ".grok");
}

function expired(expiresAt: string | null | undefined): boolean {
  if (!expiresAt) return false;
  const timestamp = Date.parse(expiresAt);
  return Number.isFinite(timestamp) && timestamp <= Date.now();
}

async function readGrokCredentials(
  env: NodeJS.ProcessEnv = process.env,
): Promise<GrokCredentials | null> {
  let raw: string;
  try {
    raw = await fs.readFile(path.join(grokHome(env), "auth.json"), "utf8");
  } catch (error) {
    if (
      !(error instanceof Error && "code" in error && error.code === "ENOENT")
    ) {
      throw new GrokAiServiceFailure(
        "auth_required",
        "grok_auth_unavailable",
        "Grok credentials could not be read.",
      );
    }
    const environmentKey = env.XAI_API_KEY?.trim() || env.GROK_API_KEY?.trim();
    return environmentKey
      ? {
          key: environmentKey,
          userId: null,
          email: null,
          expired: false,
          apiKey: true,
        }
      : null;
  }

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new GrokAiServiceFailure(
      "auth_required",
      "grok_auth_unavailable",
      "Grok credentials could not be read.",
    );
  }
  const parsed = grokAuthStoreSchema.safeParse(value);
  if (!parsed.success) {
    throw new GrokAiServiceFailure(
      "auth_required",
      "grok_auth_unavailable",
      "Grok credentials could not be read.",
    );
  }
  const entry = Object.values(parsed.data).find((candidate) => candidate.key);
  if (entry === undefined) return null;
  const authMode = entry.auth_mode?.toLowerCase() ?? "";
  return {
    key: entry.key,
    userId: entry.user_id ?? null,
    email: entry.email ?? null,
    expired: expired(entry.expires_at),
    apiKey: authMode === "apikey" || authMode === "api_key",
  };
}

function jsonObject(value: JsonValue | unknown): JsonObject | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as JsonObject;
}

function optionalString(value: JsonValue | unknown): string | null {
  return typeof value === "string" ? value : null;
}

function optionalNonNegativeInteger(value: JsonValue | unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : null;
}

function withStrictObjectSchemas(value: JsonValue): JsonValue {
  if (Array.isArray(value)) {
    return value.map((item) => withStrictObjectSchemas(item));
  }
  const object = jsonObject(value);
  if (!object) return value;

  const normalized: JsonObject = {};
  for (const [key, child] of Object.entries(object)) {
    normalized[key] = withStrictObjectSchemas(child);
  }
  if (normalized.type === "object") {
    normalized.additionalProperties ??= false;
    normalized.required = Object.keys(jsonObject(normalized.properties) ?? {});
  }
  return normalized;
}

function parseUsage(value: unknown): ExperimentalAiInferenceUsage | undefined {
  const object = jsonObject(value);
  if (!object) return undefined;
  const details = jsonObject(object.input_tokens_details);
  const usage: ExperimentalAiInferenceUsage = {
    inputTokens: optionalNonNegativeInteger(object.input_tokens),
    cachedInputTokens: optionalNonNegativeInteger(
      details?.cached_tokens ??
        object.cached_tokens ??
        object.cached_input_tokens,
    ),
    outputTokens: optionalNonNegativeInteger(object.output_tokens),
    totalTokens: optionalNonNegativeInteger(object.total_tokens),
  };
  return Object.values(usage).some((entry) => entry !== null)
    ? usage
    : undefined;
}

function outputText(response: JsonObject): string | null {
  const direct = optionalString(response.output_text);
  if (direct !== null) return direct;
  const output = Array.isArray(response.output) ? response.output : [];
  for (const itemValue of output) {
    const item = jsonObject(itemValue);
    if (!item) continue;
    const content = Array.isArray(item.content) ? item.content : [];
    for (const contentValue of content) {
      const contentItem = jsonObject(contentValue);
      if (!contentItem) continue;
      const text =
        optionalString(contentItem.text) ??
        optionalString(contentItem.output_text);
      const type = optionalString(contentItem.type);
      if (
        text !== null &&
        (type === null || type === "text" || type === "output_text")
      ) {
        return text;
      }
    }
  }
  return null;
}

function streamEventText(event: JsonObject): {
  text: string;
  final: boolean;
  terminal: boolean;
  usage?: ExperimentalAiInferenceUsage;
} {
  const type = optionalString(event.type);
  if (type === "response.output_text.delta") {
    return {
      text: optionalString(event.delta) ?? "",
      final: false,
      terminal: false,
    };
  }
  if (type === "response.output_text.done") {
    return {
      text: optionalString(event.text) ?? "",
      final: true,
      terminal: false,
    };
  }
  if (type === "response.completed" || type === "response.done") {
    const response = jsonObject(event.response);
    const status =
      optionalString(response?.status) ?? optionalString(event.status);
    if (status === "failed" || status === "incomplete") {
      throw new GrokAiServiceFailure(
        "request_failed",
        "grok_request_incomplete",
        "Grok helper response did not complete.",
      );
    }
    return {
      text: response ? (outputText(response) ?? "") : "",
      final: true,
      terminal: true,
      usage: parseUsage(response?.usage ?? event.usage),
    };
  }
  if (type === "response.failed" || type === "error") {
    throw new GrokAiServiceFailure(
      "request_failed",
      "grok_request_failed",
      "Grok helper request failed.",
    );
  }
  return { text: "", final: false, terminal: false };
}

function parseStructuredResult(rawText: string): JsonObject {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new GrokAiServiceFailure(
      "invalid_response",
      "grok_response_invalid",
      "Grok helper returned invalid structured output.",
    );
  }
  const object = jsonObject(parsed);
  if (!object) {
    throw new GrokAiServiceFailure(
      "invalid_response",
      "grok_response_invalid",
      "Grok helper returned structured output that was not a JSON object.",
    );
  }
  return object;
}

function parseResponseBody(rawBody: string): GrokResponseText {
  if (new TextEncoder().encode(rawBody).byteLength > MAX_RESPONSE_BYTES) {
    throw new GrokAiServiceFailure(
      "invalid_response",
      "grok_response_too_large",
      "Grok helper response exceeded the maximum supported size.",
    );
  }

  const blocks = rawBody.split(/\r?\n\r?\n/u);
  const hasSse = blocks.some((block) =>
    block.split(/\r?\n/u).some((line) => line.startsWith("data:")),
  );
  if (!hasSse) {
    let payload: unknown;
    try {
      payload = JSON.parse(rawBody) as unknown;
    } catch {
      throw new GrokAiServiceFailure(
        "invalid_response",
        "grok_response_invalid",
        "Grok helper returned an invalid response.",
      );
    }
    const response = jsonObject(payload);
    if (!response) {
      throw new GrokAiServiceFailure(
        "invalid_response",
        "grok_response_invalid",
        "Grok helper returned an invalid response.",
      );
    }
    const text = outputText(response);
    if (text === null || text.length === 0) {
      throw new GrokAiServiceFailure(
        "invalid_response",
        "grok_response_invalid",
        "Grok helper response did not include structured output text.",
      );
    }
    const usage = parseUsage(response.usage);
    return usage === undefined ? { text } : { text, usage };
  }

  let deltaText = "";
  let finalText: string | null = null;
  let usage: ExperimentalAiInferenceUsage | undefined;
  let sawTerminal = false;
  for (const block of blocks) {
    const eventData = block
      .split(/\r?\n/u)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice("data:".length).trim())
      .join("\n")
      .trim();
    if (!eventData || eventData === "[DONE]") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(eventData);
    } catch {
      throw new GrokAiServiceFailure(
        "invalid_response",
        "grok_response_invalid",
        "Grok helper returned an invalid stream event.",
      );
    }
    const event = jsonObject(parsed);
    if (!event) continue;
    const result = streamEventText(event);
    sawTerminal ||= result.terminal;
    if (result.final && result.text.length > 0) {
      finalText = result.text;
    } else {
      deltaText += result.text;
    }
    usage = result.usage ?? usage;
  }
  if (!sawTerminal) {
    throw new GrokAiServiceFailure(
      "invalid_response",
      "grok_response_incomplete",
      "Grok helper response ended before completion.",
    );
  }
  const text = finalText ?? deltaText;
  if (text.length === 0) {
    throw new GrokAiServiceFailure(
      "invalid_response",
      "grok_response_invalid",
      "Grok helper response did not include structured output text.",
    );
  }
  return usage === undefined ? { text } : { text, usage };
}

function helperModelUnavailableBody(rawBody: string): boolean {
  const normalized = rawBody.slice(0, MAX_ERROR_BYTES).toLowerCase();
  const mentionsModel =
    normalized.includes("model") && !normalized.includes("reasoning");
  return (
    mentionsModel &&
    /(?:not found|does not exist|unavailable|unsupported|invalid|unknown)/u.test(
      normalized,
    )
  );
}

function noneReasoningRejected(rawBody: string, status: number): boolean {
  if (status !== 400 && status !== 422) return false;
  const normalized = rawBody.slice(0, MAX_ERROR_BYTES).toLowerCase();
  const mentionsNone = /\bnone\b/u.test(normalized);
  const mentionsReasoning =
    normalized.includes("reasoning") || normalized.includes("effort");
  const rejectsNone =
    /(?:unsupported|not supported|does not support|invalid|unknown|unrecognized|not available)/u.test(
      normalized,
    );
  const rejectsLow =
    /\blow\b[^.!?]{0,120}\bnot\s+(?:supported|allowed|valid|accepted|available|permitted)\b/u.test(
      normalized,
    ) ||
    /\bnot\s+(?:supported|allowed|valid|accepted|available|permitted)\b[^.!?]{0,120}\blow\b/u.test(
      normalized,
    );
  return mentionsNone && mentionsReasoning && rejectsNone && !rejectsLow;
}

function helperRequestBody(
  command: InferenceInput,
  reasoningEffort: "none" | "low",
): Record<string, unknown> {
  return {
    model: command.model,
    instructions:
      "Follow the user prompt and respond with structured JSON that matches the requested schema.",
    reasoning: { effort: reasoningEffort },
    store: false,
    stream: true,
    input: [
      {
        role: "user",
        content: [{ type: "input_text", text: command.prompt }],
      },
    ],
    text: {
      format: {
        type: "json_schema",
        name: "result",
        strict: true,
        schema: withStrictObjectSchemas(command.outputSchema),
      },
    },
  };
}

function helperBaseUrl(
  credentials: GrokCredentials,
  env: NodeJS.ProcessEnv,
): string {
  const configured = credentials.apiKey
    ? env.GROK_XAI_API_BASE_URL?.trim()
    : env.GROK_CLI_CHAT_PROXY_BASE_URL?.trim();
  return (
    configured || (credentials.apiKey ? GROK_API_BASE : GROK_PROXY_BASE)
  ).replace(/\/+$/u, "");
}

function helperHeaders(
  credentials: GrokCredentials,
  clientVersion: string | null,
): Headers {
  const headers = new Headers({
    Authorization: `Bearer ${credentials.key}`,
    Accept: "text/event-stream",
    "Content-Type": "application/json",
    "User-Agent": "ThinkDeepWide-helper",
  });
  if (clientVersion !== null)
    headers.set("x-grok-client-version", clientVersion);
  if (!credentials.apiKey) {
    headers.set("X-XAI-Token-Auth", GROK_TOKEN_AUTH_HEADER);
    if (credentials.userId !== null)
      headers.set("x-userid", credentials.userId);
  }
  return headers;
}

function responseFailure(
  response: Response,
  rawBody: string,
): GrokAiServiceFailure {
  if (response.status === 401 || response.status === 403) {
    return new GrokAiServiceFailure(
      "auth_required",
      "grok_auth_failed",
      "Grok authentication is required.",
    );
  }
  if (response.status === 429) {
    return new GrokAiServiceFailure(
      "rate_limited",
      "grok_rate_limited",
      "Grok helper is rate limited.",
    );
  }
  if (response.status >= 500) {
    return new GrokAiServiceFailure(
      "service_unavailable",
      "grok_service_unavailable",
      "Grok helper service is unavailable.",
    );
  }
  if (helperModelUnavailableBody(rawBody)) {
    return new GrokAiServiceFailure(
      "request_failed",
      "grok_model_unavailable",
      "Grok helper model unavailable.",
    );
  }
  return new GrokAiServiceFailure(
    "request_failed",
    "grok_request_failed",
    `Grok helper request failed (HTTP ${response.status}).`,
  );
}

async function fetchHelperResponse(
  command: InferenceInput,
  credentials: GrokCredentials,
  env: NodeJS.ProcessEnv,
  reasoningEffort: "none" | "low",
  signal: AbortSignal,
  clientVersion: string | null,
): Promise<Response> {
  try {
    return await fetch(`${helperBaseUrl(credentials, env)}/responses`, {
      method: "POST",
      headers: helperHeaders(credentials, clientVersion),
      body: JSON.stringify(helperRequestBody(command, reasoningEffort)),
      signal,
    });
  } catch (error) {
    if (signal.aborted) {
      throw new GrokAiServiceFailure(
        "timeout",
        "grok_request_timeout",
        "Grok helper request timed out.",
      );
    }
    throw new GrokAiServiceFailure(
      "request_failed",
      "grok_transport_failed",
      "Grok helper transport failed; the request outcome is unknown.",
    );
  }
}

async function readResponseBody(
  response: Response,
  signal: AbortSignal,
  maxBytes: number,
  truncate: boolean,
): Promise<string> {
  if (response.body === null) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let totalBytes = 0;
  let text = "";
  try {
    while (true) {
      if (signal.aborted) {
        throw new GrokAiServiceFailure(
          "timeout",
          "grok_request_timeout",
          "Grok helper request timed out.",
        );
      }
      const read = await new Promise<ReadableStreamReadResult<Uint8Array>>(
        (resolve, reject) => {
          const onAbort = () => {
            void reader.cancel().catch(() => undefined);
            reject(
              new GrokAiServiceFailure(
                "timeout",
                "grok_request_timeout",
                "Grok helper request timed out.",
              ),
            );
          };
          signal.addEventListener("abort", onAbort, { once: true });
          void reader
            .read()
            .then(resolve, reject)
            .finally(() => {
              signal.removeEventListener("abort", onAbort);
            });
        },
      );
      if (read.done) {
        text += decoder.decode();
        return text;
      }
      const chunk = read.value;
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        if (!truncate) {
          await reader.cancel();
          throw new GrokAiServiceFailure(
            "invalid_response",
            "grok_response_too_large",
            "Grok helper response exceeded the maximum supported size.",
          );
        }
        const remaining = maxBytes - (totalBytes - chunk.byteLength);
        if (remaining > 0) {
          text += decoder.decode(chunk.subarray(0, remaining), {
            stream: true,
          });
        }
        await reader.cancel();
        return text + decoder.decode();
      }
      text += decoder.decode(chunk, { stream: true });
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    if (error instanceof GrokAiServiceFailure) throw error;
    if (signal.aborted) {
      throw new GrokAiServiceFailure(
        "timeout",
        "grok_request_timeout",
        "Grok helper request timed out.",
      );
    }
    throw new GrokAiServiceFailure(
      "invalid_response",
      "grok_response_invalid",
      "Grok helper response could not be read.",
    );
  } finally {
    reader.releaseLock();
  }
}

async function readErrorBody(
  response: Response,
  signal: AbortSignal,
): Promise<string> {
  return readResponseBody(response, signal, MAX_ERROR_BYTES, true);
}

export async function completeGrokInference(
  command: InferenceInput,
  env: NodeJS.ProcessEnv = process.env,
): Promise<InferenceSuccess> {
  if (!(GROK_HELPER_MODELS as readonly string[]).includes(command.model)) {
    throw new GrokAiServiceFailure(
      "request_failed",
      "grok_model_unavailable",
      "Grok helper model unavailable.",
    );
  }
  const signal = AbortSignal.timeout(command.timeoutMs);
  const credentials = await readGrokCredentials(env);
  if (credentials === null || (!credentials.apiKey && credentials.expired)) {
    throw new GrokAiServiceFailure(
      "auth_required",
      "grok_auth_required",
      "Grok authentication is required.",
    );
  }

  let clientVersion: string | null = null;
  if (!credentials.apiKey) {
    try {
      clientVersion = await grokHelperClientVersion(env);
    } catch {
      throw new GrokAiServiceFailure(
        "request_failed",
        "grok_engine_unavailable",
        "Grok helper could not read the installed Grok engine version.",
      );
    }
  }
  if (signal.aborted)
    throw new GrokAiServiceFailure(
      "timeout",
      "grok_request_timeout",
      "Grok helper request timed out.",
    );
  let response = await fetchHelperResponse(
    command,
    credentials,
    env,
    "none",
    signal,
    clientVersion,
  );
  let rawErrorBody: string | undefined;
  if (!response.ok) {
    rawErrorBody = await readErrorBody(response, signal);
    if (noneReasoningRejected(rawErrorBody, response.status)) {
      response = await fetchHelperResponse(
        command,
        credentials,
        env,
        "low",
        signal,
        clientVersion,
      );
      rawErrorBody = undefined;
    }
  }
  if (!response.ok) {
    throw responseFailure(
      response,
      rawErrorBody === undefined
        ? await readErrorBody(response, signal)
        : rawErrorBody,
    );
  }

  const responseText = await readResponseBody(
    response,
    signal,
    MAX_RESPONSE_BYTES,
    false,
  );
  const stream = parseResponseBody(responseText);
  return {
    ok: true,
    model: command.model,
    value: parseStructuredResult(stream.text),
    ...(stream.usage === undefined ? {} : { usage: stream.usage }),
  };
}
