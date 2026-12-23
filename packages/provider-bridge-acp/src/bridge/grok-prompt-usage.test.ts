import { describe, expect, it } from "vitest";
import {
  GrokPromptUsageAccumulator,
  parseGrokPromptUsage,
} from "./grok-prompt-usage.js";

function promptResult(args?: {
  last?: Partial<Record<string, unknown>>;
  usage?: Partial<Record<string, unknown>>;
}) {
  return {
    _meta: {
      inputTokens: 8,
      outputTokens: 3,
      cachedReadTokens: 5,
      reasoningTokens: 1,
      usage: {
        inputTokens: 20,
        outputTokens: 7,
        totalTokens: 27,
        cachedReadTokens: 12,
        reasoningTokens: 2,
        ...(args?.usage ?? {}),
      },
      ...(args?.last ?? {}),
    },
  };
}

describe("Grok prompt usage", () => {
  it("keeps whole-prompt totals distinct from the last model call", () => {
    expect(parseGrokPromptUsage(promptResult())).toEqual({
      total: {
        totalTokens: 27,
        inputTokens: 20,
        cachedInputTokens: 12,
        outputTokens: 7,
        reasoningOutputTokens: 2,
      },
      last: {
        totalTokens: 11,
        inputTokens: 8,
        cachedInputTokens: 5,
        outputTokens: 3,
        reasoningOutputTokens: 1,
      },
    });
  });

  it("preserves explicit zero token fields", () => {
    expect(
      parseGrokPromptUsage(
        promptResult({
          last: {
            inputTokens: 0,
            outputTokens: 0,
            cachedReadTokens: 0,
            reasoningTokens: 0,
          },
          usage: {
            inputTokens: 0,
            outputTokens: 0,
            totalTokens: 0,
            cachedReadTokens: 0,
            reasoningTokens: 0,
          },
        }),
      ),
    ).toEqual({
      total: {
        totalTokens: 0,
        inputTokens: 0,
        cachedInputTokens: 0,
        outputTokens: 0,
        reasoningOutputTokens: 0,
      },
      last: {
        totalTokens: 0,
        inputTokens: 0,
        cachedInputTokens: 0,
        outputTokens: 0,
        reasoningOutputTokens: 0,
      },
    });
  });

  it.each([
    promptResult({ usage: { totalTokens: 26 } }),
    promptResult({ usage: { cachedReadTokens: 21 } }),
    promptResult({ usage: { reasoningTokens: 8 } }),
    promptResult({ usage: { usageIsIncomplete: true } }),
    promptResult({ last: { cachedReadTokens: 9 } }),
    { _meta: { usage: {} } },
  ])("rejects missing, incomplete, or inconsistent data", (result) => {
    expect(parseGrokPromptUsage(result)).toBeUndefined();
  });

  it("accumulates prompts and fails closed after an unknown bill", () => {
    const accumulator = new GrokPromptUsageAccumulator();
    accumulator.add(promptResult());
    accumulator.add(
      promptResult({
        last: {
          inputTokens: 4,
          outputTokens: 2,
          cachedReadTokens: 1,
          reasoningTokens: 0,
        },
        usage: {
          inputTokens: 10,
          outputTokens: 4,
          totalTokens: 14,
          cachedReadTokens: 6,
          reasoningTokens: 1,
        },
      }),
    );
    expect(accumulator.snapshot()).toEqual({
      total: {
        totalTokens: 41,
        inputTokens: 30,
        cachedInputTokens: 18,
        outputTokens: 11,
        reasoningOutputTokens: 3,
      },
      last: {
        totalTokens: 6,
        inputTokens: 4,
        cachedInputTokens: 1,
        outputTokens: 2,
        reasoningOutputTokens: 0,
      },
    });
    accumulator.add({ _meta: {} });
    accumulator.add(promptResult());
    expect(accumulator.snapshot()).toBeUndefined();
  });
});
