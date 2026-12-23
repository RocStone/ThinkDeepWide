import { createHash, randomUUID } from "node:crypto";
import { and, asc, eq, inArray, lte, or, sql } from "drizzle-orm";
import {
  events,
  getThread,
  getStoredTurnRequestEventForTurn,
  listStoredEventRowsInRange,
  pluginHelperJobs,
} from "@bb/db";
import { Type } from "@earendil-works/pi-ai";
import type { LoggedWorkSessionDeps } from "../../types.js";
import { inferenceCompleteWithUsage } from "./inference.js";
import type { InferenceUsage } from "./inference.js";
import { parseStoredTurnRequestEvent } from "../threads/thread-events.js";
import { helperModelsForProvider } from "./helper-models.js";

const QUICK_SUMMARY_KIND = "quick-summary";
const FINAL_ENRICHMENT_KIND = "final-enrichment";
const QUICK_SUMMARY_TIMEOUT_MS = 15_000;
const activeHelperJobAbortControllers = new Map<string, AbortController>();

function helperModels(deps: LoggedWorkSessionDeps, threadId: string) {
  const thread = getThread(deps.db, threadId);
  if (thread === null) throw new Error("Helper thread no longer exists.");
  return helperModelsForProvider(deps.config, thread.providerId);
}
const quickSummarySchema = Type.Object({
  summary: Type.String({ minLength: 1 }),
});
const finalEnrichmentSchema = Type.Object({
  detail: Type.Optional(Type.String({ maxLength: 2_000 })),
  labelCandidates: Type.Array(Type.String({ minLength: 1, maxLength: 80 }), {
    maxItems: 8,
  }),
  summary: Type.String({ minLength: 1, maxLength: 500 }),
});

export type PluginHelperJobState =
  | "pending"
  | "running"
  | "succeeded"
  | "failed"
  | "timed-out"
  | "skipped"
  | "cancelled";

export interface StartQuickSummaryJobArgs {
  acceptedSendId: string;
  nodeId: string;
  pluginId: string;
  providerTurnId: string;
  threadId: string;
}

export interface StartFinalEnrichmentJobArgs extends StartQuickSummaryJobArgs {
  completedSequence: number;
}

export interface QuickSummaryJobProjection {
  fallbackSummary: string | null;
  model: string | null;
  state: PluginHelperJobState;
  summary: string | null;
  usage: InferenceUsage;
}

export interface FinalEnrichmentJobProjection {
  detail: string | null;
  labelCandidates: string[];
  model: string | null;
  state: PluginHelperJobState;
  summary: string | null;
  usage: InferenceUsage;
}

interface AcceptedDirectRequest {
  requestId: string;
  text: string | null;
}

function acceptedDirectRequest(
  deps: Pick<LoggedWorkSessionDeps, "db">,
  args: {
    providerTurnId: string;
    threadId: string;
  },
): AcceptedDirectRequest | null {
  const row = getStoredTurnRequestEventForTurn(deps.db, {
    threadId: args.threadId,
    turnId: args.providerTurnId,
  });
  if (row === null) return null;
  const request = parseStoredTurnRequestEvent(row);
  if (request.initiator !== "user" || request.senderThreadId !== null) {
    return null;
  }
  const text = request.input
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");
  return { requestId: request.requestId, text: text.length > 0 ? text : null };
}

function requireAcceptedDirectText(
  deps: Pick<LoggedWorkSessionDeps, "db">,
  args: Pick<
    StartQuickSummaryJobArgs,
    "acceptedSendId" | "providerTurnId" | "threadId"
  >,
): string | null {
  const accepted = acceptedDirectRequest(deps, args);
  if (accepted === null || accepted.requestId !== args.acceptedSendId) {
    throw new Error(
      "Plugin helper jobs require the exact accepted direct user request.",
    );
  }
  return accepted.text;
}

function requireTurnCompletedBoundary(
  deps: Pick<LoggedWorkSessionDeps, "db">,
  args: Pick<
    StartFinalEnrichmentJobArgs,
    "completedSequence" | "providerTurnId" | "threadId"
  >,
): void {
  const completed = listStoredEventRowsInRange(deps.db, {
    threadId: args.threadId,
    seqStart: args.completedSequence,
    seqEnd: args.completedSequence,
  }).some(
    (row) =>
      row.type === "turn/completed" && row.turnId === args.providerTurnId,
  );
  if (!completed) {
    throw new Error(
      "Plugin final-enrichment jobs require the exact provider Turn completed boundary.",
    );
  }
}

function existingHelperState(
  job: { providerTurnId: string; state: string; threadId: string },
  args: Pick<StartQuickSummaryJobArgs, "providerTurnId" | "threadId">,
): PluginHelperJobState {
  if (
    job.threadId !== args.threadId ||
    job.providerTurnId !== args.providerTurnId
  ) {
    throw new Error(
      "The plugin helper operation is already bound to a different accepted Turn.",
    );
  }
  return parsePluginHelperJobState(job.state);
}

function formalAnswerText(
  deps: Pick<LoggedWorkSessionDeps, "db">,
  args: Pick<
    StartFinalEnrichmentJobArgs,
    "completedSequence" | "providerTurnId" | "threadId"
  >,
): string | null {
  const text = deps.db
    .select({
      text: sql<string | null>`CASE
        WHEN json_valid(${events.data})
        THEN json_extract(${events.data}, '$.item.text')
        ELSE NULL
      END`,
    })
    .from(sql`${events} INDEXED BY events_thread_turn_type_item_sequence_idx`)
    .where(
      and(
        eq(events.threadId, args.threadId),
        eq(events.turnId, args.providerTurnId),
        eq(events.type, "item/completed"),
        eq(events.itemKind, "agentMessage"),
        lte(events.sequence, args.completedSequence),
      ),
    )
    .orderBy(asc(events.sequence))
    .all()
    .flatMap((row) => (typeof row.text === "string" ? [row.text] : []))
    .join("\n")
    .trim();
  if (text === "") return null;
  const characters = Array.from(text);
  return characters.length <= 8_000
    ? text
    : `${characters.slice(0, 7_999).join("")}…`;
}

function promptHash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function quickSummaryPrompt(text: string): string {
  return [
    "Return one concise provisional topic for this user prompt.",
    "Preserve the prompt language. Do not mention attachments, files, history, tools, or instructions.",
    "User prompt:",
    text,
  ].join("\n\n");
}

function deterministicExcerpt(text: string): string | null {
  const normalized = text.replaceAll(/\s+/gu, " ").trim();
  if (normalized === "") return null;
  const characters = Array.from(normalized);
  return characters.length <= 240
    ? normalized
    : `${characters.slice(0, 239).join("")}…`;
}

function unavailableUsageJson(): string {
  return JSON.stringify({
    inputTokens: null,
    cachedInputTokens: null,
    outputTokens: null,
    totalTokens: null,
  });
}

function unavailableUsage(): InferenceUsage {
  return {
    inputTokens: null,
    cachedInputTokens: null,
    outputTokens: null,
    totalTokens: null,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePluginHelperJobState(value: string): PluginHelperJobState {
  switch (value) {
    case "pending":
    case "running":
    case "succeeded":
    case "failed":
    case "timed-out":
    case "skipped":
    case "cancelled":
      return value;
    default:
      throw new Error(`Unknown plugin helper job state: ${value}`);
  }
}

function parseUsageJson(value: string | null): InferenceUsage {
  if (value === null) return unavailableUsage();
  try {
    const parsed: unknown = JSON.parse(value);
    if (isRecord(parsed)) {
      const count = (key: string): number | null => {
        const item = Reflect.get(parsed, key);
        return typeof item === "number" && Number.isInteger(item) && item >= 0
          ? item
          : null;
      };
      return {
        inputTokens: count("inputTokens"),
        cachedInputTokens: count("cachedInputTokens"),
        outputTokens: count("outputTokens"),
        totalTokens: count("totalTokens"),
      };
    }
  } catch {
    // Corrupt accounting is unavailable; it must never become a false zero.
  }
  return unavailableUsage();
}

function parseSummaryJson(value: string | null): string | null {
  if (value === null) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (isRecord(parsed)) {
      const summary = Reflect.get(parsed, "summary");
      return typeof summary === "string" && summary.trim() ? summary : null;
    }
  } catch {
    // A corrupt result is treated as unavailable rather than projected.
  }
  return null;
}

export function getQuickSummaryJob(
  deps: Pick<LoggedWorkSessionDeps, "db">,
  args: Omit<StartQuickSummaryJobArgs, "providerTurnId" | "threadId">,
): QuickSummaryJobProjection | null {
  const job = deps.db
    .select()
    .from(pluginHelperJobs)
    .where(
      and(
        eq(pluginHelperJobs.pluginId, args.pluginId),
        eq(pluginHelperJobs.nodeId, args.nodeId),
        eq(pluginHelperJobs.acceptedSendId, args.acceptedSendId),
        eq(pluginHelperJobs.helperKind, QUICK_SUMMARY_KIND),
      ),
    )
    .get();
  if (job === undefined) return null;
  return {
    fallbackSummary: deterministicExcerpt(
      acceptedDirectRequest(deps, {
        threadId: job.threadId,
        providerTurnId: job.providerTurnId,
      })?.text ?? "",
    ),
    state: parsePluginHelperJobState(job.state),
    model: job.model,
    summary: parseSummaryJson(job.resultJson),
    usage: parseUsageJson(job.usageJson),
  };
}

/**
 * A process restart cannot prove whether an in-flight helper reached the
 * provider. Mark it terminal rather than replaying a possibly billed request.
 */
export function markUnfinishedPluginHelperJobsTimedOut(
  deps: Pick<LoggedWorkSessionDeps, "db">,
): number {
  const now = Date.now();
  return deps.db
    .update(pluginHelperJobs)
    .set({
      state: "timed-out",
      failureCode: "interrupted-before-completion",
      finishedAt: now,
      updatedAt: now,
    })
    .where(
      or(
        eq(pluginHelperJobs.state, "pending"),
        eq(pluginHelperJobs.state, "running"),
      ),
    )
    .run().changes;
}

function cancelHelperJobs(
  deps: Pick<LoggedWorkSessionDeps, "db">,
  where: ReturnType<typeof and>,
  reason?: string,
): number {
  const jobs = deps.db
    .select({ id: pluginHelperJobs.id })
    .from(pluginHelperJobs)
    .where(where)
    .all();
  for (const job of jobs) {
    const controller = activeHelperJobAbortControllers.get(job.id);
    if (controller !== undefined) {
      controller.abort(reason);
      activeHelperJobAbortControllers.delete(job.id);
    }
  }
  const now = Date.now();
  const update =
    reason === undefined
      ? { state: "cancelled" as const, finishedAt: now, updatedAt: now }
      : {
          state: "cancelled" as const,
          failureCode: reason,
          finishedAt: now,
          updatedAt: now,
        };
  return deps.db.update(pluginHelperJobs).set(update).where(where).run()
    .changes;
}

/** Stops projecting any in-flight helper result after its product thread is deleted. */
export function cancelQuickSummaryJobsForThread(
  deps: Pick<LoggedWorkSessionDeps, "db">,
  args: { pluginId: string; threadId: string },
): number {
  return cancelHelperJobs(
    deps,
    and(
      eq(pluginHelperJobs.pluginId, args.pluginId),
      eq(pluginHelperJobs.threadId, args.threadId),
      or(
        eq(pluginHelperJobs.state, "pending"),
        eq(pluginHelperJobs.state, "running"),
      ),
    ),
  );
}

export function cancelPluginHelperJobsForNodes(
  deps: Pick<LoggedWorkSessionDeps, "db">,
  args: { nodeIds: readonly string[]; pluginId: string; reason: string },
): number {
  const nodeIds = [...new Set(args.nodeIds)];
  if (nodeIds.length === 0) return 0;
  const reason = args.reason.trim();
  if (reason.length === 0) {
    throw new Error("Plugin helper job cancellation requires a reason.");
  }
  return cancelHelperJobs(
    deps,
    and(
      eq(pluginHelperJobs.pluginId, args.pluginId),
      inArray(pluginHelperJobs.nodeId, nodeIds),
      or(
        eq(pluginHelperJobs.state, "pending"),
        eq(pluginHelperJobs.state, "running"),
      ),
    ),
    reason.slice(0, 200),
  );
}

/**
 * Creates one Server-owned quick-summary operation after a plugin has already
 * persisted its Node. An existing operation is never dispatched again: a
 * process crash while running is handled as uncertain by recovery, rather
 * than risking a second billed request.
 */
export function startQuickSummaryJob(
  deps: LoggedWorkSessionDeps,
  args: StartQuickSummaryJobArgs,
): PluginHelperJobState {
  const text = requireAcceptedDirectText(deps, args);
  const existing = deps.db
    .select({
      providerTurnId: pluginHelperJobs.providerTurnId,
      state: pluginHelperJobs.state,
      threadId: pluginHelperJobs.threadId,
    })
    .from(pluginHelperJobs)
    .where(
      and(
        eq(pluginHelperJobs.pluginId, args.pluginId),
        eq(pluginHelperJobs.nodeId, args.nodeId),
        eq(pluginHelperJobs.acceptedSendId, args.acceptedSendId),
        eq(pluginHelperJobs.helperKind, QUICK_SUMMARY_KIND),
      ),
    )
    .get();
  if (existing !== undefined) return existingHelperState(existing, args);
  const now = Date.now();

  const id = randomUUID();
  const initialState: PluginHelperJobState =
    text === null ? "skipped" : "pending";
  const inserted = deps.db
    .insert(pluginHelperJobs)
    .values({
      id,
      pluginId: args.pluginId,
      nodeId: args.nodeId,
      acceptedSendId: args.acceptedSendId,
      helperKind: QUICK_SUMMARY_KIND,
      threadId: args.threadId,
      providerTurnId: args.providerTurnId,
      promptHash: text === null ? "" : promptHash(text),
      state: initialState,
      usageJson: unavailableUsageJson(),
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing()
    .run();
  if (inserted.changes === 0) {
    const concurrent = deps.db
      .select({
        providerTurnId: pluginHelperJobs.providerTurnId,
        state: pluginHelperJobs.state,
        threadId: pluginHelperJobs.threadId,
      })
      .from(pluginHelperJobs)
      .where(
        and(
          eq(pluginHelperJobs.pluginId, args.pluginId),
          eq(pluginHelperJobs.nodeId, args.nodeId),
          eq(pluginHelperJobs.acceptedSendId, args.acceptedSendId),
          eq(pluginHelperJobs.helperKind, QUICK_SUMMARY_KIND),
        ),
      )
      .get();
    if (concurrent === undefined) {
      throw new Error("Quick-summary operation was not persisted.");
    }
    return existingHelperState(concurrent, args);
  }
  if (text === null) return initialState;

  deps.db
    .update(pluginHelperJobs)
    .set({ state: "running", startedAt: now, updatedAt: now })
    .where(eq(pluginHelperJobs.id, id))
    .run();
  const abortController = new AbortController();
  activeHelperJobAbortControllers.set(id, abortController);
  void inferenceCompleteWithUsage(deps, {
    ...helperModels(deps, args.threadId),
    prompt: quickSummaryPrompt(text),
    schema: quickSummarySchema,
    signal: abortController.signal,
    timeoutMs: QUICK_SUMMARY_TIMEOUT_MS,
  })
    .then((completion) => {
      const finishedAt = Date.now();
      const state: PluginHelperJobState =
        completion.value === null ? "failed" : "succeeded";
      deps.db
        .update(pluginHelperJobs)
        .set({
          state,
          model: completion.model,
          resultJson:
            completion.value === null ? null : JSON.stringify(completion.value),
          usageJson: JSON.stringify(completion.usage),
          finishedAt,
          updatedAt: finishedAt,
        })
        .where(
          and(
            eq(pluginHelperJobs.id, id),
            eq(pluginHelperJobs.state, "running"),
          ),
        )
        .run();
    })
    .catch((error: unknown) => {
      const finishedAt = Date.now();
      const message = error instanceof Error ? error.message : String(error);
      deps.db
        .update(pluginHelperJobs)
        .set({
          state: message.includes("timed out") ? "timed-out" : "failed",
          failureCode: message.slice(0, 200),
          finishedAt,
          updatedAt: finishedAt,
        })
        .where(
          and(
            eq(pluginHelperJobs.id, id),
            eq(pluginHelperJobs.state, "running"),
          ),
        )
        .run();
    })
    .finally(() => {
      if (activeHelperJobAbortControllers.get(id) === abortController) {
        activeHelperJobAbortControllers.delete(id);
      }
    });

  return "running";
}

function finalEnrichmentPrompt(prompt: string, answer: string): string {
  return [
    "Return a concise final summary of the assistant's completed outcome and optional detail.",
    'Write summary as a direct, natural outcome headline in the accepted user prompt\'s language. State the completed action and its object; for example, English: "Explained transaction embeddings." Chinese: "解释了交易嵌入。"',
    'Ground summary, detail, and label candidates only in the formal assistant answer. Do not use rubric or meta phrasing such as "the highest-impact action is", "最高影响行动是", or equivalent wording. Do not write an exhaustive list or claim work the answer does not support.',
    "Return zero or more concise label candidates. They are suggestions, not user labels.",
    "Accepted user prompt:",
    prompt,
    "Formal assistant answer:",
    answer,
  ].join("\n\n");
}

function parseFinalEnrichmentJson(
  value: string | null,
): Omit<FinalEnrichmentJobProjection, "model" | "state" | "usage"> {
  if (value === null)
    return { detail: null, labelCandidates: [], summary: null };
  try {
    const parsed: unknown = JSON.parse(value);
    if (!isRecord(parsed)) {
      return { detail: null, labelCandidates: [], summary: null };
    }
    const summary = Reflect.get(parsed, "summary");
    const detail = Reflect.get(parsed, "detail");
    const candidates = Reflect.get(parsed, "labelCandidates");
    return {
      summary: typeof summary === "string" && summary.trim() ? summary : null,
      detail: typeof detail === "string" && detail.trim() ? detail : null,
      labelCandidates: Array.isArray(candidates)
        ? Array.from(
            new Set(
              candidates
                .filter(
                  (candidate): candidate is string =>
                    typeof candidate === "string" &&
                    candidate.trim().length > 0 &&
                    candidate.trim().length <= 80,
                )
                .map((candidate) => candidate.trim()),
            ),
          ).slice(0, 8)
        : [],
    };
  } catch {
    return { detail: null, labelCandidates: [], summary: null };
  }
}

export function getFinalEnrichmentJob(
  deps: Pick<LoggedWorkSessionDeps, "db">,
  args: Omit<StartQuickSummaryJobArgs, "providerTurnId" | "threadId">,
): FinalEnrichmentJobProjection | null {
  const job = deps.db
    .select()
    .from(pluginHelperJobs)
    .where(
      and(
        eq(pluginHelperJobs.pluginId, args.pluginId),
        eq(pluginHelperJobs.nodeId, args.nodeId),
        eq(pluginHelperJobs.acceptedSendId, args.acceptedSendId),
        eq(pluginHelperJobs.helperKind, FINAL_ENRICHMENT_KIND),
      ),
    )
    .get();
  if (job === undefined) return null;
  return {
    ...parseFinalEnrichmentJson(job.resultJson),
    model: job.model,
    state: parsePluginHelperJobState(job.state),
    usage: parseUsageJson(job.usageJson),
  };
}

export function startFinalEnrichmentJob(
  deps: LoggedWorkSessionDeps,
  args: StartFinalEnrichmentJobArgs,
): PluginHelperJobState {
  const prompt = requireAcceptedDirectText(deps, args);
  requireTurnCompletedBoundary(deps, args);
  const lookup = () =>
    deps.db
      .select({
        providerTurnId: pluginHelperJobs.providerTurnId,
        state: pluginHelperJobs.state,
        threadId: pluginHelperJobs.threadId,
      })
      .from(pluginHelperJobs)
      .where(
        and(
          eq(pluginHelperJobs.pluginId, args.pluginId),
          eq(pluginHelperJobs.nodeId, args.nodeId),
          eq(pluginHelperJobs.acceptedSendId, args.acceptedSendId),
          eq(pluginHelperJobs.helperKind, FINAL_ENRICHMENT_KIND),
        ),
      )
      .get();
  const existing = lookup();
  if (existing !== undefined) return existingHelperState(existing, args);

  const answer = formalAnswerText(deps, args);
  const now = Date.now();
  if (prompt === null || answer === null) {
    const inserted = deps.db
      .insert(pluginHelperJobs)
      .values({
        id: randomUUID(),
        pluginId: args.pluginId,
        nodeId: args.nodeId,
        acceptedSendId: args.acceptedSendId,
        helperKind: FINAL_ENRICHMENT_KIND,
        threadId: args.threadId,
        providerTurnId: args.providerTurnId,
        promptHash: "",
        state: "skipped",
        usageJson: unavailableUsageJson(),
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .run();
    if (inserted.changes === 0) {
      const concurrent = lookup();
      if (concurrent === undefined) {
        throw new Error("Final-enrichment operation was not persisted.");
      }
      return existingHelperState(concurrent, args);
    }
    return "skipped";
  }
  const id = randomUUID();
  const inserted = deps.db
    .insert(pluginHelperJobs)
    .values({
      id,
      pluginId: args.pluginId,
      nodeId: args.nodeId,
      acceptedSendId: args.acceptedSendId,
      helperKind: FINAL_ENRICHMENT_KIND,
      threadId: args.threadId,
      providerTurnId: args.providerTurnId,
      promptHash: promptHash(`${prompt}\n${answer}`),
      state: "pending",
      usageJson: unavailableUsageJson(),
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing()
    .run();
  if (inserted.changes === 0) {
    const concurrent = lookup();
    if (concurrent === undefined) {
      throw new Error("Final-enrichment operation was not persisted.");
    }
    return existingHelperState(concurrent, args);
  }
  deps.db
    .update(pluginHelperJobs)
    .set({ state: "running", startedAt: now, updatedAt: now })
    .where(eq(pluginHelperJobs.id, id))
    .run();
  const abortController = new AbortController();
  activeHelperJobAbortControllers.set(id, abortController);
  void inferenceCompleteWithUsage(deps, {
    ...helperModels(deps, args.threadId),
    prompt: finalEnrichmentPrompt(prompt, answer),
    schema: finalEnrichmentSchema,
    signal: abortController.signal,
    timeoutMs: QUICK_SUMMARY_TIMEOUT_MS,
  })
    .then((completion) => {
      const finishedAt = Date.now();
      deps.db
        .update(pluginHelperJobs)
        .set({
          state: completion.value === null ? "failed" : "succeeded",
          model: completion.model,
          resultJson:
            completion.value === null ? null : JSON.stringify(completion.value),
          usageJson: JSON.stringify(completion.usage),
          finishedAt,
          updatedAt: finishedAt,
        })
        .where(
          and(
            eq(pluginHelperJobs.id, id),
            eq(pluginHelperJobs.state, "running"),
          ),
        )
        .run();
    })
    .catch((error: unknown) => {
      const finishedAt = Date.now();
      const message = error instanceof Error ? error.message : String(error);
      deps.db
        .update(pluginHelperJobs)
        .set({
          state: message.includes("timed out") ? "timed-out" : "failed",
          failureCode: message.slice(0, 200),
          finishedAt,
          updatedAt: finishedAt,
        })
        .where(
          and(
            eq(pluginHelperJobs.id, id),
            eq(pluginHelperJobs.state, "running"),
          ),
        )
        .run();
    })
    .finally(() => {
      if (activeHelperJobAbortControllers.get(id) === abortController) {
        activeHelperJobAbortControllers.delete(id);
      }
    });
  return "running";
}
