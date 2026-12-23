import { Type } from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import {
  InferenceTimeoutError,
  inferenceComplete,
  inferenceCompleteWithUsage,
  inferenceCompleteWithFallback,
} from "../../src/services/ai/inference.js";
import { registerFakeAiService } from "../helpers/ai-services.js";
import { seedHostSession } from "../helpers/seed.js";
import { withTestHarness } from "../helpers/test-app.js";

const titleSchema = Type.Object({
  title: Type.String(),
});

describe("inferenceComplete", () => {
  it.each(["service_unavailable", "request_failed"] as const)(
    "keeps Grok fallback inside Grok after %s",
    async (code) => {
      await withTestHarness({}, async (harness) => {
        seedHostSession(harness.deps);
        const codex = registerFakeAiService(harness.deps.aiServices);
        const grok = registerFakeAiService(harness.deps.aiServices, {
          id: "grok",
          completeInference: (input) =>
            input.model === "grok-4.6"
              ? { ok: false, code, message: "Requested model unavailable" }
              : {
                  ok: true,
                  model: input.model,
                  value: { title: "Grok title" },
                  usage: {
                    inputTokens: 10,
                    cachedInputTokens: 0,
                    outputTokens: 5,
                    totalTokens: 15,
                  },
                },
        });
        await expect(
          inferenceCompleteWithUsage(harness.deps, {
            model: "grok/grok-4.6",
            fallbackModel: "grok/grok-4.5",
            prompt: "Generate a title",
            schema: titleSchema,
            timeoutMs: 5000,
          }),
        ).resolves.toMatchObject({
          model: "grok/grok-4.5",
          usage: { totalTokens: 15 },
          value: { title: "Grok title" },
        });
        expect(grok.inferenceCalls.map((call) => call.input.model)).toEqual([
          "grok-4.6",
          "grok-4.5",
        ]);
        expect(
          grok.inferenceCalls.every(
            (call) => call.input.reasoningEffort === "none",
          ),
        ).toBe(true);
        expect(grok.inferenceCalls[1]?.input.timeoutMs).toBeLessThanOrEqual(
          5000,
        );
        expect(codex.inferenceCalls).toHaveLength(0);
      });
    },
  );

  it("uses the configured title fallback when the primary model is unavailable", async () => {
    await withTestHarness({}, async (harness) => {
      seedHostSession(harness.deps);
      const grok = registerFakeAiService(harness.deps.aiServices, {
        id: "grok",
        completeInference: (input) =>
          input.model === "grok-4.6"
            ? {
                ok: false,
                code: "request_failed",
                message: "Requested model unavailable",
              }
            : { ok: true, model: input.model, value: { title: "Grok title" } },
      });
      await expect(
        inferenceCompleteWithFallback(harness.deps, {
          primaryModel: "grok/grok-4.6",
          fallbackModel: "grok/grok-4.5",
          label: "Title",
          prompt: "Generate a title",
          schema: titleSchema,
          timeoutMs: 5000,
          maxAttempts: 2,
          retryDelayMs: 0,
        }),
      ).resolves.toEqual({ title: "Grok title" });
      expect(grok.inferenceCalls.map((call) => call.input.model)).toEqual([
        "grok-4.6",
        "grok-4.5",
      ]);
    });
  });

  it.each(["auth_required", "timeout", "request_failed"] as const)(
    "does not issue a second helper request after %s",
    async (code) => {
      await withTestHarness({}, async (harness) => {
        seedHostSession(harness.deps);
        const fake = registerFakeAiService(harness.deps.aiServices, {
          completeInference: () => ({
            ok: false,
            code,
            message: "Request failed",
          }),
        });
        await expect(
          inferenceCompleteWithUsage(harness.deps, {
            model: "codex/gpt-5.6-luna",
            fallbackModel: "codex/gpt-5.5",
            prompt: "Generate a title",
            schema: titleSchema,
            timeoutMs: 5000,
          }),
        ).rejects.toThrow();
        expect(fake.inferenceCalls).toHaveLength(1);
      });
    },
  );

  it("does not fall back after cancellation", async () => {
    await withTestHarness({}, async (harness) => {
      seedHostSession(harness.deps);
      const abort = new AbortController();
      const fake = registerFakeAiService(harness.deps.aiServices, {
        completeInference: () => {
          abort.abort();
          return {
            ok: false,
            code: "service_unavailable",
            message: "Unavailable",
          };
        },
      });
      await expect(
        inferenceCompleteWithUsage(harness.deps, {
          model: "codex/gpt-5.6-luna",
          fallbackModel: "codex/gpt-5.5",
          prompt: "Generate a title",
          schema: titleSchema,
          timeoutMs: 5000,
          signal: abort.signal,
        }),
      ).rejects.toThrow();
      expect(fake.inferenceCalls).toHaveLength(1);
    });
  });

  it("surfaces missing host for a plugin-served service", async () => {
    await withTestHarness(
      {
        inferenceModel: "codex/gpt-5.6-luna",
      },
      async (harness) => {
        registerFakeAiService(harness.deps.aiServices);
        await expect(
          inferenceComplete(harness.deps, {
            prompt: "Generate a title",
            schema: titleSchema,
            timeoutMs: 5000,
          }),
        ).rejects.toMatchObject({
          body: {
            code: "host_unavailable",
          },
          status: 502,
        });
      },
    );
  });

  it("refuses a configured service no plugin registers", async () => {
    await withTestHarness(
      {
        inferenceModel: "codex/gpt-5.6-luna",
      },
      async (harness) => {
        seedHostSession(harness.deps);
        await expect(
          inferenceComplete(harness.deps, {
            prompt: "Generate a title",
            schema: titleSchema,
            timeoutMs: 5000,
          }),
        ).resolves.toBeNull();
      },
    );
  });

  it("routes a server-direct provider id past a registered service of the same id", async () => {
    await withTestHarness(
      {
        inferenceModel: "openai/no-such-model",
      },
      async (harness) => {
        seedHostSession(harness.deps);
        const fake = registerFakeAiService(harness.deps.aiServices, {
          id: "openai",
          completeInference: () => ({
            ok: true,
            model: "x",
            value: { title: "captured" },
          }),
        });
        await expect(
          inferenceComplete(harness.deps, {
            prompt: "Generate a title",
            schema: titleSchema,
            timeoutMs: 5000,
          }),
        ).resolves.toBeNull();
        expect(fake.inferenceCalls).toHaveLength(0);
      },
    );
  });

  it("routes inference to the registered service and validates structured output", async () => {
    await withTestHarness(
      {
        inferenceModel: "codex/gpt-5.6-luna",
      },
      async (harness) => {
        const { host } = seedHostSession(harness.deps);
        const fake = registerFakeAiService(harness.deps.aiServices, {
          completeInference: (input) => ({
            ok: true,
            model: input.model,
            value: { title: "Generated title" },
          }),
        });
        await expect(
          inferenceComplete(harness.deps, {
            prompt: "Generate a title",
            schema: titleSchema,
            timeoutMs: 5000,
          }),
        ).resolves.toEqual({ title: "Generated title" });
        expect(fake.inferenceCalls).toHaveLength(1);
        expect(fake.inferenceCalls[0]?.input).toMatchObject({
          serviceId: "codex",
          model: "gpt-5.6-luna",
          reasoningEffort: "none",
          prompt: "Generate a title",
          timeoutMs: 5000,
        });
        expect(fake.inferenceCalls[0]?.options).toMatchObject({
          hostId: host.id,
          timeoutMs: 6000,
        });
      },
    );
  });

  it("routes an explicit fallback model instead of the configured primary", async () => {
    await withTestHarness(
      {
        inferenceModel: "codex/gpt-5.6-luna",
      },
      async (harness) => {
        seedHostSession(harness.deps);
        const fake = registerFakeAiService(harness.deps.aiServices, {
          completeInference: (input) => ({
            ok: true,
            model: input.model,
            value: { title: "Fallback title" },
          }),
        });
        await expect(
          inferenceComplete(harness.deps, {
            model: "codex/gpt-5.5",
            prompt: "Generate a title",
            schema: titleSchema,
            timeoutMs: 5000,
          }),
        ).resolves.toEqual({ title: "Fallback title" });
        expect(fake.inferenceCalls[0]?.input.model).toBe("gpt-5.5");
      },
    );
  });

  it("rejects a structured result that does not satisfy the schema", async () => {
    await withTestHarness(
      {
        inferenceModel: "codex/gpt-5.6-luna",
      },
      async (harness) => {
        seedHostSession(harness.deps);
        registerFakeAiService(harness.deps.aiServices, {
          completeInference: (input) => ({
            ok: true,
            model: input.model,
            value: { headline: "not a title" },
          }),
        });
        await expect(
          inferenceComplete(harness.deps, {
            prompt: "Generate a title",
            schema: titleSchema,
            timeoutMs: 5000,
          }),
        ).rejects.toThrow();
      },
    );
  });

  it("converts a service timeout into an inference timeout", async () => {
    await withTestHarness(
      {
        inferenceModel: "codex/gpt-5.6-luna",
      },
      async (harness) => {
        seedHostSession(harness.deps);
        registerFakeAiService(harness.deps.aiServices, {
          completeInference: () => ({
            ok: false,
            code: "timeout",
            message: "Codex request timed out after 5000ms",
          }),
        });
        await expect(
          inferenceComplete(harness.deps, {
            prompt: "Generate a title",
            schema: titleSchema,
            timeoutMs: 5000,
          }),
        ).rejects.toBeInstanceOf(InferenceTimeoutError);
      },
    );
  });

  it("surfaces a service auth failure as a non-retryable error", async () => {
    await withTestHarness(
      {
        inferenceModel: "codex/gpt-5.6-luna",
      },
      async (harness) => {
        seedHostSession(harness.deps);
        registerFakeAiService(harness.deps.aiServices, {
          completeInference: () => ({
            ok: false,
            code: "auth_required",
            message: "Codex auth file not found",
          }),
        });
        await expect(
          inferenceComplete(harness.deps, {
            prompt: "Generate a title",
            schema: titleSchema,
            timeoutMs: 5000,
          }),
        ).rejects.toMatchObject({
          body: { code: "ai_service_auth_required", retryable: false },
          status: 502,
        });
      },
    );
  });
});

describe("inferenceCompleteWithUsage", () => {
  it("copies provider usage from a plugin-served completion", async () => {
    await withTestHarness(
      {
        inferenceModel: "codex/gpt-5.6-luna",
      },
      async (harness) => {
        seedHostSession(harness.deps);
        registerFakeAiService(harness.deps.aiServices, {
          completeInference: (input) => ({
            ok: true,
            model: input.model,
            value: { title: "Generated title" },
            usage: {
              cachedInputTokens: 3,
              inputTokens: 20,
              outputTokens: 8,
              totalTokens: 28,
            },
          }),
        });
        await expect(
          inferenceCompleteWithUsage(harness.deps, {
            prompt: "Generate a title",
            schema: titleSchema,
            timeoutMs: 5000,
          }),
        ).resolves.toEqual({
          model: "codex/gpt-5.6-luna",
          usage: {
            cachedInputTokens: 3,
            inputTokens: 20,
            outputTokens: 8,
            totalTokens: 28,
          },
          value: { title: "Generated title" },
        });
      },
    );
  });

  it("passes caller cancellation to a plugin-served inference", async () => {
    await withTestHarness(
      {
        inferenceModel: "codex/gpt-5.6-luna",
      },
      async (harness) => {
        const { host } = seedHostSession(harness.deps);
        const fake = registerFakeAiService(harness.deps.aiServices, {
          completeInference: (input) => ({
            ok: true,
            model: input.model,
            value: { title: "Generated title" },
          }),
        });
        const controller = new AbortController();
        await expect(
          inferenceCompleteWithUsage(harness.deps, {
            prompt: "Generate a title",
            schema: titleSchema,
            signal: controller.signal,
            timeoutMs: 5000,
          }),
        ).resolves.toMatchObject({ value: { title: "Generated title" } });
        expect(fake.inferenceCalls[0]?.options).toMatchObject({
          hostId: host.id,
          signal: controller.signal,
        });
      },
    );
  });

  it("fills totalTokens from input and output when the provider omits total", async () => {
    await withTestHarness(
      {
        inferenceModel: "codex/gpt-5.6-luna",
      },
      async (harness) => {
        seedHostSession(harness.deps);
        registerFakeAiService(harness.deps.aiServices, {
          completeInference: (input) => ({
            ok: true,
            model: input.model,
            value: { title: "Generated title" },
            usage: {
              cachedInputTokens: 3,
              inputTokens: 20,
              outputTokens: 8,
              totalTokens: null,
            },
          }),
        });
        await expect(
          inferenceCompleteWithUsage(harness.deps, {
            prompt: "Generate a title",
            schema: titleSchema,
            timeoutMs: 5000,
          }),
        ).resolves.toMatchObject({
          usage: {
            cachedInputTokens: 3,
            inputTokens: 20,
            outputTokens: 8,
            totalTokens: 28,
          },
        });
      },
    );
  });

  it("stores unavailable usage when the plugin omits accounting", async () => {
    await withTestHarness(
      {
        inferenceModel: "codex/gpt-5.6-luna",
      },
      async (harness) => {
        seedHostSession(harness.deps);
        registerFakeAiService(harness.deps.aiServices, {
          completeInference: (input) => ({
            ok: true,
            model: input.model,
            value: { title: "Generated title" },
          }),
        });
        await expect(
          inferenceCompleteWithUsage(harness.deps, {
            prompt: "Generate a title",
            schema: titleSchema,
            timeoutMs: 5000,
          }),
        ).resolves.toEqual({
          model: "codex/gpt-5.6-luna",
          usage: {
            cachedInputTokens: null,
            inputTokens: null,
            outputTokens: null,
            totalTokens: null,
          },
          value: { title: "Generated title" },
        });
      },
    );
  });
});
