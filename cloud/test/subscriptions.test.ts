import { describe, expect, it } from "vitest";
import {
  TEST_API_ORIGIN,
  TEST_WEB_ORIGIN,
  createCloudTestEnv,
  extractTokenFromMail,
} from "./helpers";

describe("subscriptions Worker (Miniflare + D1 + in-memory mailer)", () => {
  it("exposes /health and enforces strict CORS allowlist", async () => {
    const env = await createCloudTestEnv();
    try {
      const health = await env.mf.dispatchFetch(`${TEST_API_ORIGIN}/health`);
      expect(health.status).toBe(200);
      expect(await health.json()).toEqual({ status: "ok" });

      const allowedPreflight = await env.mf.dispatchFetch(
        `${TEST_API_ORIGIN}/api/subscriptions`,
        {
          method: "OPTIONS",
          headers: { Origin: TEST_WEB_ORIGIN },
        },
      );
      expect(allowedPreflight.status).toBe(204);
      expect(allowedPreflight.headers.get("access-control-allow-origin")).toBe(
        TEST_WEB_ORIGIN,
      );

      const deniedPreflight = await env.mf.dispatchFetch(
        `${TEST_API_ORIGIN}/api/subscriptions`,
        {
          method: "OPTIONS",
          headers: { Origin: "https://untrusted.example.com" },
        },
      );
      expect(deniedPreflight.status).toBe(403);
      expect(deniedPreflight.headers.get("access-control-allow-origin")).toBeNull();
    } finally {
      await env.dispose();
    }
  });

  it("enforces double opt-in, anti-enumeration, honeypot, RFC 8058 headers, and replay protection", async () => {
    const env = await createCloudTestEnv();
    try {
      // Honeypot bot submission returns neutral response and writes zero rows or emails.
      const bot = await env.mf.dispatchFetch(`${TEST_API_ORIGIN}/api/subscriptions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: TEST_WEB_ORIGIN,
        },
        body: JSON.stringify({
          email: "bot@example.com",
          locale: "en",
          consent: true,
          website: "https://spam.example",
        }),
      });
      expect(bot.status).toBe(200);
      expect(await bot.json()).toEqual({ status: "check_email" });
      expect(env.sentEmails).toHaveLength(0);

      // Valid Chinese subscription creates pending record and sends confirmation email with RFC 8058 headers.
      const subRes = await env.mf.dispatchFetch(`${TEST_API_ORIGIN}/api/subscriptions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: TEST_WEB_ORIGIN,
        },
        body: JSON.stringify({
          email: "Reader@Example.com",
          locale: "zh",
          consent: true,
          website: "",
        }),
      });
      expect(subRes.status).toBe(200);
      expect(await subRes.json()).toEqual({ status: "check_email" });
      expect(env.sentEmails).toHaveLength(1);

      const confirmMail = env.sentEmails[0];
      expect(confirmMail.Destination.ToAddresses).toEqual(["reader@example.com"]);
      expect(confirmMail.Content.Simple.Subject.Data).toContain("ThinkDeepWide");
      expect(confirmMail.Content.Simple.Body.Text.Data).toContain("/zh/#subscribe-confirm=");
      expect(confirmMail.Content.Simple.Headers).toEqual(
        expect.arrayContaining([
          { Name: "List-Unsubscribe-Post", Value: "List-Unsubscribe=One-Click" },
        ]),
      );

      const confirmToken = extractTokenFromMail(confirmMail, "confirm");
      const stopToken = extractTokenFromMail(confirmMail, "unsubscribe");

      // Confirm transitions to subscribed.
      const confirmRes = await env.mf.dispatchFetch(
        `${TEST_API_ORIGIN}/api/subscriptions/confirm`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token: confirmToken }),
        },
      );
      expect(confirmRes.status).toBe(200);
      expect(await confirmRes.json()).toEqual({ status: "subscribed" });

      // Immediate repeat within 60s cooldown returns 429 regardless of subscription state (anti-enumeration).
      const cooldownRes = await env.mf.dispatchFetch(`${TEST_API_ORIGIN}/api/subscriptions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "reader@example.com",
          locale: "zh",
          consent: true,
          website: "",
        }),
      });
      expect(cooldownRes.status).toBe(429);
      expect(env.sentEmails).toHaveLength(1);

      // After the 60s cooldown window clears, duplicate signup stays neutral with zero extra email.
      await env.db
        .prepare("DELETE FROM mail_usage_events WHERE event_type = 'rate_limit'")
        .run();
      const dupRes = await env.mf.dispatchFetch(`${TEST_API_ORIGIN}/api/subscriptions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "reader@example.com",
          locale: "zh",
          consent: true,
          website: "",
        }),
      });
      expect(dupRes.status).toBe(200);
      expect(await dupRes.json()).toEqual({ status: "check_email" });
      expect(env.sentEmails).toHaveLength(1);

      // Replaying consumed confirmation token returns 410.
      const replay = await env.mf.dispatchFetch(
        `${TEST_API_ORIGIN}/api/subscriptions/confirm`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token: confirmToken }),
        },
      );
      expect(replay.status).toBe(410);

      // RFC 8058 one-click POST form unsubscribe works without JSON.
      const listUnsubHeader = confirmMail.Content.Simple.Headers?.find(
        (h) => h.Name === "List-Unsubscribe",
      )?.Value;
      expect(listUnsubHeader).toBeTruthy();
      const oneClickUrl = listUnsubHeader!.slice(1, -1);
      const unsubRes = await env.mf.dispatchFetch(oneClickUrl, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "List-Unsubscribe=One-Click",
      });
      expect(unsubRes.status).toBe(200);
      expect(await unsubRes.json()).toEqual({ status: "unsubscribed" });

      const row = await env.db
        .prepare("SELECT status FROM release_subscriptions WHERE email = ?")
        .bind("reader@example.com")
        .first<{ status: string }>();
      expect(row?.status).toBe("unsubscribed");

      // Repeating unsubscribe for any syntactically valid token stays neutral.
      const repeatUnsub = await env.mf.dispatchFetch(
        `${TEST_API_ORIGIN}/api/subscriptions/unsubscribe`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token: stopToken }),
        },
      );
      expect(repeatUnsub.status).toBe(200);
      expect(await repeatUnsub.json()).toEqual({ status: "unsubscribed" });
    } finally {
      await env.dispose();
    }
  });

  it("blocks confirmation replay after unsubscribe and silently skips suppressed addresses", async () => {
    const env = await createCloudTestEnv();
    try {
      await env.mf.dispatchFetch(`${TEST_API_ORIGIN}/api/subscriptions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "alice@example.com",
          locale: "en",
          consent: true,
          website: "",
        }),
      });
      const confirmToken = extractTokenFromMail(env.sentEmails[0], "confirm");
      const stopToken = extractTokenFromMail(env.sentEmails[0], "unsubscribe");

      // Unsubscribe before confirming invalidates the pending confirmation token.
      await env.mf.dispatchFetch(`${TEST_API_ORIGIN}/api/subscriptions/unsubscribe`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: stopToken }),
      });
      const lateConfirm = await env.mf.dispatchFetch(
        `${TEST_API_ORIGIN}/api/subscriptions/confirm`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token: confirmToken }),
        },
      );
      expect(lateConfirm.status).toBe(410);

      // Suppressed address gets neutral check_email without sending any mail.
      await env.db
        .prepare(
          "INSERT INTO email_suppressions(email, reason, first_reported_at, last_reported_at, feedback_id) VALUES (?, 'bounce', 1, 1, 'fb-1')",
        )
        .bind("bounced@example.com")
        .run();
      const supRes = await env.mf.dispatchFetch(`${TEST_API_ORIGIN}/api/subscriptions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "bounced@example.com",
          locale: "en",
          consent: true,
          website: "",
        }),
      });
      expect(supRes.status).toBe(200);
      expect(await supRes.json()).toEqual({ status: "check_email" });
      expect(env.sentEmails).toHaveLength(1);

      // Immediate repeat for a suppressed address also hits 429 (matches non-suppressed timing/status).
      const supCooldownRes = await env.mf.dispatchFetch(`${TEST_API_ORIGIN}/api/subscriptions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "bounced@example.com",
          locale: "en",
          consent: true,
          website: "",
        }),
      });
      expect(supCooldownRes.status).toBe(429);
      expect(env.sentEmails).toHaveLength(1);

      // Confirming a pending token for an address suppressed after signup returns 410 (not 503).
      await env.mf.dispatchFetch(`${TEST_API_ORIGIN}/api/subscriptions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "suppressed-later@example.com",
          locale: "en",
          consent: true,
          website: "",
        }),
      });
      const laterToken = extractTokenFromMail(env.sentEmails[1], "confirm");
      await env.db
        .prepare(
          "INSERT INTO email_suppressions(email, reason, first_reported_at, last_reported_at, feedback_id) VALUES (?, 'complaint', 2, 2, 'fb-2')",
        )
        .bind("suppressed-later@example.com")
        .run();
      const supConfirmRes = await env.mf.dispatchFetch(
        `${TEST_API_ORIGIN}/api/subscriptions/confirm`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token: laterToken }),
        },
      );
      expect(supConfirmRes.status).toBe(410);
    } finally {
      await env.dispose();
    }
  });

  it("applies fixed-window rate limits stored strictly as digests in mail_usage_events", async () => {
    const env = await createCloudTestEnv();
    try {
      for (let i = 0; i < 10; i++) {
        const res = await env.mf.dispatchFetch(`${TEST_API_ORIGIN}/api/subscriptions`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "cf-connecting-ip": "203.0.113.10",
          },
          body: JSON.stringify({
            email: `user${i}@example.com`,
            locale: "en",
            consent: true,
            website: "",
          }),
        });
        expect(res.status).toBe(200);
      }
      const blocked = await env.mf.dispatchFetch(`${TEST_API_ORIGIN}/api/subscriptions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": "203.0.113.10",
        },
        body: JSON.stringify({
          email: "user11@example.com",
          locale: "en",
          consent: true,
          website: "",
        }),
      });
      expect(blocked.status).toBe(429);

      const rows = await env.db
        .prepare("SELECT id, scope_key FROM mail_usage_events WHERE event_type = 'rate_limit'")
        .all<{ id: string; scope_key: string }>();
      expect(rows.results.length).toBeGreaterThan(0);
      for (const row of rows.results) {
        expect(row.scope_key).not.toContain("@");
        expect(row.scope_key).not.toContain("203.0.113.10");
      }
    } finally {
      await env.dispose();
    }
  });
});
