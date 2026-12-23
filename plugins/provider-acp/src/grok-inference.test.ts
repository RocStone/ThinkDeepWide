import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ExperimentalAiInferenceCompleteInput } from "@get-bb/plugin-sdk/ai-services";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  completeGrokInference,
  toGrokAiServiceFailure,
} from "./grok-inference.js";

vi.mock("./grok-helper-client-version.js", () => ({
  grokHelperClientVersion: async () => "1.0.16",
}));

const tempDirs: string[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await Promise.all(
    tempDirs
      .splice(0)
      .map((directory) => fs.rm(directory, { force: true, recursive: true })),
  );
});

async function setupAuth(authMode = "Oidc"): Promise<string> {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "bb-grok-helper-"));
  tempDirs.push(home);
  await fs.writeFile(
    path.join(home, "auth.json"),
    JSON.stringify({
      "https://accounts.x.ai/sign-in": {
        key: "test-token",
        user_id: "test-user",
        email: "test@example.com",
        auth_mode: authMode,
      },
    }),
  );
  vi.stubEnv("GROK_HOME", home);
  vi.stubEnv("GROK_CLI_CHAT_PROXY_BASE_URL", "https://proxy.test/v1/");
  vi.stubEnv("GROK_XAI_API_BASE_URL", "https://api.test/v1/");
  return home;
}

function command(model: string): ExperimentalAiInferenceCompleteInput {
  return {
    serviceId: "grok",
    model,
    reasoningEffort: "none",
    prompt: "Return the requested object.",
    outputSchema: {
      type: "object",
      properties: { answer: { type: "string" } },
    },
    timeoutMs: 1_000,
  };
}

function responseEvents(value: object, usage = true): Response {
  const response = {
    type: "response.completed",
    response: {
      output: [
        {
          type: "message",
          content: [{ type: "output_text", text: JSON.stringify(value) }],
        },
      ],
      ...(usage
        ? {
            usage: {
              input_tokens: 12,
              output_tokens: 4,
              total_tokens: 16,
              input_tokens_details: { cached_tokens: 8 },
            },
          }
        : {}),
    },
  };
  return new Response(`data: ${JSON.stringify(response)}\n\ndata: [DONE]\n\n`, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

describe("Grok helper inference", () => {
  it("uses the session proxy with no session/history/tools and preserves none", async () => {
    await setupAuth();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(responseEvents({ answer: "ok" }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await completeGrokInference(command("grok-4.6"));

    expect(result).toMatchObject({
      ok: true,
      model: "grok-4.6",
      value: { answer: "ok" },
      usage: {
        inputTokens: 12,
        outputTokens: 4,
        totalTokens: 16,
        cachedInputTokens: 8,
      },
    });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://proxy.test/v1/responses");
    expect(init?.headers).toBeInstanceOf(Headers);
    const headers = init?.headers as Headers;
    expect(headers.get("authorization")).toBe("Bearer test-token");
    expect(headers.get("x-xai-token-auth")).toBe("xai-grok-cli");
    expect(headers.get("x-grok-client-version")).toBe("1.0.16");
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(body.model).toBe("grok-4.6");
    expect(body.reasoning).toEqual({ effort: "none" });
    expect(body.store).toBe(false);
    expect(body.stream).toBe(true);
    expect(body).not.toHaveProperty("tools");
    expect(body).not.toHaveProperty("session_id");
  });

  it("accepts the configured 4.5 slug without substituting another model", async () => {
    await setupAuth("apikey");
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(responseEvents({ answer: "ok" }, false));
    vi.stubGlobal("fetch", fetchMock);

    await completeGrokInference(command("grok-4.5"));

    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://api.test/v1/responses");
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as {
      model: string;
    };
    expect(body.model).toBe("grok-4.5");
  });

  it("classifies an unsupported helper model without making a request", async () => {
    await setupAuth();
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      completeGrokInference(command("gpt-5.5")),
    ).rejects.toMatchObject({
      code: "request_failed",
      detailCode: "grok_model_unavailable",
      message: "Grok helper model unavailable.",
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(
      toGrokAiServiceFailure(new Error("unrelated internal detail")),
    ).toEqual({
      ok: false,
      code: "request_failed",
      message: "Grok helper request failed.",
    });
  });

  it("only retries low when the service explicitly says none is unsupported", async () => {
    await setupAuth();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              message:
                "This model does not support `reasoning_effort` value `none`.",
            },
          }),
          { status: 400 },
        ),
      )
      .mockResolvedValueOnce(responseEvents({ answer: "ok" }));
    vi.stubGlobal("fetch", fetchMock);

    await completeGrokInference(command("grok-4.6"));

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstBody = JSON.parse(
      String(fetchMock.mock.calls[0]?.[1]?.body),
    ) as {
      reasoning: { effort: string };
    };
    const secondBody = JSON.parse(
      String(fetchMock.mock.calls[1]?.[1]?.body),
    ) as {
      reasoning: { effort: string };
    };
    expect(firstBody.reasoning.effort).toBe("none");
    expect(secondBody.reasoning.effort).toBe("low");
    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBe(
      fetchMock.mock.calls[1]?.[1]?.signal,
    );
  });
});

describe("Grok helper response boundaries", () => {
  it("does not accept an interrupted stream", async () => {
    await setupAuth();
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          new Response(
            'data: {"type":"response.output_text.delta","delta":"{}"}\n\n',
          ),
        ),
    );
    await expect(
      completeGrokInference(command("grok-4.6")),
    ).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("times out while reading the response body", async () => {
    await setupAuth();
    const controller = new AbortController();
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValue(controller.signal);
    const cancel = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation(async () => {
        setTimeout(() => controller.abort(), 0);
        return new Response(new ReadableStream({ cancel }));
      }),
    );
    try {
      await expect(
        completeGrokInference(command("grok-4.6")),
      ).rejects.toMatchObject({ code: "timeout" });
      expect(cancel).toHaveBeenCalledOnce();
    } finally {
      timeout.mockRestore();
    }
  });

  it("does not classify an authentication failure as a model fallback", async () => {
    await setupAuth();
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          new Response("model unavailable for this account", { status: 403 }),
        ),
    );
    await expect(
      completeGrokInference(command("grok-4.6")),
    ).rejects.toMatchObject({ code: "auth_required" });
  });

  it("rejects an oversized response while reading it", async () => {
    await setupAuth();
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response("x".repeat(2 * 1024 * 1024 + 1))),
    );
    await expect(
      completeGrokInference(command("grok-4.6")),
    ).rejects.toMatchObject({
      code: "invalid_response",
      detailCode: "grok_response_too_large",
    });
  });

  it.each([
    "invalid request",
    "reasoning effort none invalid; low is not supported",
  ])(
    "does not retry an unrelated or unsupported-low error: %s",
    async (message) => {
      await setupAuth();
      const mock = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(message, { status: 400 }));
      vi.stubGlobal("fetch", mock);
      await expect(
        completeGrokInference(command("grok-4.6")),
      ).rejects.toMatchObject({ code: "request_failed" });
      expect(mock).toHaveBeenCalledOnce();
    },
  );
});

it("does not mark a lost response as safe to replay", async () => {
  await setupAuth();
  const mock = vi
    .fn<typeof fetch>()
    .mockRejectedValue(new TypeError("socket closed"));
  vi.stubGlobal("fetch", mock);
  await expect(
    completeGrokInference(command("grok-4.6")),
  ).rejects.toMatchObject({
    code: "request_failed",
    detailCode: "grok_transport_failed",
  });
  expect(mock).toHaveBeenCalledOnce();
});
