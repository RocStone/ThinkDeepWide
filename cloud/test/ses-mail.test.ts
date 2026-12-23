import { afterEach, describe, expect, it, vi } from "vitest";
import { Miniflare } from "miniflare";
import { sendSesMail } from "../src/ses-mail";
import type { Env } from "../src/types";
import { TEST_API_ORIGIN, TEST_PEPPER, applyCloudMigrations } from "./helpers";

afterEach(() => {
  vi.restoreAllMocks();
});

async function makeSesEnv(overrides: Partial<Env> = {}) {
  const mf = new Miniflare({
    modules: true,
    script: "export default { fetch: () => new Response('ok') }",
    compatibilityDate: "2026-06-11",
    d1Databases: { DB: "ses-test-db" },
  });
  const db = await mf.getD1Database("DB");
  await applyCloudMigrations(db);
  const env: Env = {
    DB: db,
    ENVIRONMENT: "production",
    API_ORIGIN: TEST_API_ORIGIN,
    EMAIL_MODE: "ses",
    TOKEN_PEPPER: TEST_PEPPER,
    AWS_REGION: "ap-southeast-1",
    AWS_ACCESS_KEY_ID: "test-local-access-key-placeholder",
    AWS_SECRET_ACCESS_KEY: "test-local-signing-value-placeholder",
    SES_FROM_ADDRESS: "releases@example.com",
    SES_CONFIGURATION_SET: "tdw-release-events",
    SES_SEND_RATE_PER_SECOND: "100",
    SES_DAILY_ALERT_THRESHOLD: "40000",
    ...overrides,
  };
  return { mf, db, env };
}

describe("sendSesMail (AWS SES v2 SigV4 + idempotency + quota breaker)", () => {
  it("signs ap-southeast-1 SES v2 requests with RFC 8058 headers and deduplicates replays", async () => {
    const { mf, env } = await makeSesEnv();
    try {
      const seen: Array<{ url: string; auth: string; body: Record<string, unknown> }> = [];
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const req = input as Request;
        seen.push({
          url: req.url,
          auth: req.headers.get("authorization") ?? "",
          body: (await req.json()) as Record<string, unknown>,
        });
        return Response.json({ MessageId: "010e0190-test-message-id" });
      });

      const opts = {
        id: "confirm-1",
        kind: "subscription" as const,
        html: "<p>Confirm</p>",
        unsubscribeUrl: "https://thinkdeepwide.example.com/#subscribe-unsubscribe=" + "a".repeat(43),
        oneClickUnsubscribeUrl:
          "https://updates.example.com/api/subscriptions/unsubscribe?token=" + "a".repeat(43),
      };

      await sendSesMail(env, "reader@example.com", "Confirm", "Confirm body", opts);
      await sendSesMail(env, "reader@example.com", "Confirm", "Confirm body", opts);

      expect(seen).toHaveLength(1);
      expect(seen[0].url).toBe(
        "https://email.ap-southeast-1.amazonaws.com/v2/email/outbound-emails",
      );
      expect(seen[0].auth).toContain("AWS4-HMAC-SHA256");
      expect(seen[0].auth).toContain("/ap-southeast-1/ses/aws4_request");
      expect(seen[0].body.ConfigurationSetName).toBe("tdw-release-events");
      const content = seen[0].body.Content as {
        Simple: { Headers: Array<{ Name: string; Value: string }> };
      };
      expect(content.Simple.Headers).toEqual([
        { Name: "List-Unsubscribe", Value: `<${opts.oneClickUnsubscribeUrl}>` },
        { Name: "List-Unsubscribe-Post", Value: "List-Unsubscribe=One-Click" },
      ]);
    } finally {
      await mf.dispose();
    }
  });

  it("never retries an uncertain delivery after a 5xx response", async () => {
    const { mf, env } = await makeSesEnv();
    try {
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(new Response("server error", { status: 500 }));

      await expect(
        sendSesMail(env, "reader@example.com", "Subject", "Body", { id: "uncertain-1" }),
      ).rejects.toMatchObject({ certainty: "uncertain" });

      await expect(
        sendSesMail(env, "reader@example.com", "Subject", "Body", { id: "uncertain-1" }),
      ).rejects.toMatchObject({ certainty: "uncertain" });

      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      await mf.dispose();
    }
  });

  it("trips the 40,000 rolling quota breaker for subscription mail while allowing capacity alerts", async () => {
    const { mf, db, env } = await makeSesEnv();
    try {
      const now = Date.now();
      await db
        .prepare(
          `INSERT INTO mail_usage_events(id, event_type, scope_key, count, status, payload_json, created_at, updated_at)
           VALUES ('cap-state:ap-southeast-1', 'capacity_sample', 'ap-southeast-1', 40000, 'fresh', '{}', ?, ?)`,
        )
        .bind(now, now)
        .run();

      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(Response.json({ MessageId: "alert-msg-1" }));

      await expect(
        sendSesMail(env, "reader@example.com", "Release", "Body", { kind: "release" }),
      ).rejects.toMatchObject({ status: 503 });
      expect(fetchSpy).not.toHaveBeenCalled();

      await sendSesMail(env, "ops@example.com", "Quota alert", "Body", {
        kind: "capacity",
      });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      await mf.dispose();
    }
  });
});
