import type { ThreadEventTokenUsageBreakdown } from "@bb/domain";
import { z } from "zod";

const tokenCountSchema = z.number().int().nonnegative().safe();

const tokenUsageSchema = z
  .object({
    totalTokens: tokenCountSchema,
    inputTokens: tokenCountSchema,
    cachedReadTokens: tokenCountSchema,
    outputTokens: tokenCountSchema,
    reasoningTokens: tokenCountSchema,
    usageIsIncomplete: z.boolean().optional(),
  })
  .passthrough()
  .superRefine((usage, ctx) => {
    if (usage.usageIsIncomplete === true) {
      ctx.addIssue({ code: "custom", message: "usage is incomplete" });
    }
    if (usage.cachedReadTokens > usage.inputTokens) {
      ctx.addIssue({
        code: "custom",
        message: "cached read tokens exceed input tokens",
      });
    }
    if (usage.reasoningTokens > usage.outputTokens) {
      ctx.addIssue({
        code: "custom",
        message: "reasoning tokens exceed output tokens",
      });
    }
    if (usage.inputTokens + usage.outputTokens !== usage.totalTokens) {
      ctx.addIssue({
        code: "custom",
        message: "total tokens do not equal input plus output",
      });
    }
  });

const lastModelCallSchema = z
  .object({
    inputTokens: tokenCountSchema,
    outputTokens: tokenCountSchema,
    cachedReadTokens: tokenCountSchema,
    reasoningTokens: tokenCountSchema,
  })
  .passthrough()
  .superRefine((usage, ctx) => {
    if (usage.cachedReadTokens > usage.inputTokens) {
      ctx.addIssue({
        code: "custom",
        message: "cached read tokens exceed input tokens",
      });
    }
    if (usage.reasoningTokens > usage.outputTokens) {
      ctx.addIssue({
        code: "custom",
        message: "reasoning tokens exceed output tokens",
      });
    }
  });

const grokPromptResultSchema = z
  .object({
    _meta: z
      .object({
        usage: tokenUsageSchema,
        inputTokens: tokenCountSchema,
        outputTokens: tokenCountSchema,
        cachedReadTokens: tokenCountSchema,
        reasoningTokens: tokenCountSchema,
      })
      .passthrough(),
  })
  .passthrough();

export interface GrokPromptUsage {
  total: ThreadEventTokenUsageBreakdown;
  last: ThreadEventTokenUsageBreakdown;
}

function toTotal(
  usage: z.infer<typeof tokenUsageSchema>,
): ThreadEventTokenUsageBreakdown {
  return {
    totalTokens: usage.totalTokens,
    inputTokens: usage.inputTokens,
    cachedInputTokens: usage.cachedReadTokens,
    outputTokens: usage.outputTokens,
    reasoningOutputTokens: usage.reasoningTokens,
  };
}

function toLast(
  usage: z.infer<typeof lastModelCallSchema>,
): ThreadEventTokenUsageBreakdown | undefined {
  const totalTokens = usage.inputTokens + usage.outputTokens;
  if (!Number.isSafeInteger(totalTokens)) {
    return undefined;
  }
  return {
    totalTokens,
    inputTokens: usage.inputTokens,
    cachedInputTokens: usage.cachedReadTokens,
    outputTokens: usage.outputTokens,
    reasoningOutputTokens: usage.reasoningTokens,
  };
}

export function parseGrokPromptUsage(
  result: unknown,
): GrokPromptUsage | undefined {
  const parsed = grokPromptResultSchema.safeParse(result);
  if (!parsed.success) {
    return undefined;
  }
  const parsedLast = lastModelCallSchema.safeParse(parsed.data._meta);
  if (!parsedLast.success) {
    return undefined;
  }
  const last = toLast(parsedLast.data);
  if (last === undefined) {
    return undefined;
  }
  return { total: toTotal(parsed.data._meta.usage), last };
}

function addUsage(
  current: ThreadEventTokenUsageBreakdown,
  next: ThreadEventTokenUsageBreakdown,
): ThreadEventTokenUsageBreakdown | undefined {
  const totalTokens = current.totalTokens + next.totalTokens;
  const inputTokens = current.inputTokens + next.inputTokens;
  const cachedInputTokens = current.cachedInputTokens + next.cachedInputTokens;
  const outputTokens = current.outputTokens + next.outputTokens;
  const reasoningOutputTokens =
    current.reasoningOutputTokens + next.reasoningOutputTokens;
  if (
    !Number.isSafeInteger(totalTokens) ||
    !Number.isSafeInteger(inputTokens) ||
    !Number.isSafeInteger(cachedInputTokens) ||
    !Number.isSafeInteger(outputTokens) ||
    !Number.isSafeInteger(reasoningOutputTokens)
  ) {
    return undefined;
  }
  return {
    totalTokens,
    inputTokens,
    cachedInputTokens,
    outputTokens,
    reasoningOutputTokens,
  };
}

const EMPTY_USAGE: ThreadEventTokenUsageBreakdown = {
  totalTokens: 0,
  inputTokens: 0,
  cachedInputTokens: 0,
  outputTokens: 0,
  reasoningOutputTokens: 0,
};

export class GrokPromptUsageAccumulator {
  #complete = true;
  #last: ThreadEventTokenUsageBreakdown | undefined;
  #total = EMPTY_USAGE;

  add(result: unknown): void {
    if (!this.#complete) {
      return;
    }
    const usage = parseGrokPromptUsage(result);
    if (usage === undefined) {
      this.#complete = false;
      return;
    }
    const total = addUsage(this.#total, usage.total);
    if (total === undefined) {
      this.#complete = false;
      return;
    }
    this.#total = total;
    this.#last = usage.last;
  }

  markUnknown(): void {
    this.#complete = false;
  }

  snapshot(): GrokPromptUsage | undefined {
    if (!this.#complete || this.#last === undefined) {
      return undefined;
    }
    return { total: { ...this.#total }, last: { ...this.#last } };
  }
}
