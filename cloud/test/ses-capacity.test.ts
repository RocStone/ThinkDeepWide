import { afterEach, describe, expect, it, vi } from "vitest";
import { Miniflare } from "miniflare";
import { assessMailCapacity, planMailCapacityAlert } from "../src/mail-capacity";
import { monitorSesCapacity } from "../src/ses-capacity";
import { assertQuotaOpen } from "../src/ses-mail";
import type { Env } from "../src/types";
import { TEST_API_ORIGIN, TEST_PEPPER, applyCloudMigrations } from "./helpers";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("rolling 40,000 SES quota monitor and circuit breaker", () => {
  it("alerts once when reaching 40,000, deduplicates while high, and rearms after dropping", async () => {
    const mf = new Miniflare({
      modules: true,
      script: "export default { fetch: () => new Response('ok') }",
      compatibilityDate: "2026-06-11",
      d1Databases: { DB: "capacity-test-db" },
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
      SES_CAPACITY_MONITOR: "true",
      SES_DAILY_ALERT_THRESHOLD: "40000",
      SES_SEND_RATE_PER_SECOND: "100",
      MAIL_ALERT_EMAIL: "ops@example.com",
    };

    try {
      let sentLast24h = 40_500;
      const alertSends: string[] = [];
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const req = input as Request;
        if (req.url.endsWith("/v2/email/account")) {
          return Response.json({
            ProductionAccessEnabled: true,
            SendingEnabled: true,
            SendQuota: {
              Max24HourSend: 50_000,
              MaxSendRate: 14,
              SentLast24Hours: sentLast24h,
            },
          });
        }
        const body = (await req.json()) as {
          Content: { Simple: { Subject: { Data: string } } };
        };
        alertSends.push(body.Content.Simple.Subject.Data);
        return Response.json({ MessageId: `alert-${alertSends.length}` });
      });

      const t0 = 1_800_000_000_000;
      await monitorSesCapacity(env, t0);
      expect(alertSends).toHaveLength(1);
      await expect(assertQuotaOpen(env, t0 + 1_000, "release")).rejects.toMatchObject({
        status: 503,
      });

      // Next poll window while still above 40k: breaker stays closed, no duplicate alert.
      await monitorSesCapacity(env, t0 + 6 * 60_000);
      expect(alertSends).toHaveLength(1);

      // Usage drops below 40k -> rearms and reopens breaker.
      sentLast24h = 12_000;
      await monitorSesCapacity(env, t0 + 12 * 60_000);
      await expect(assertQuotaOpen(env, t0 + 12 * 60_000, "release")).resolves.toBeUndefined();
      expect(alertSends).toHaveLength(1);

      // Spike above 40k more than 24h later triggers a fresh alert.
      sentLast24h = 41_000;
      await monitorSesCapacity(env, t0 + 25 * 60 * 60_000);
      expect(alertSends).toHaveLength(2);
    } finally {
      await mf.dispose();
    }
  });

  it("evaluates rolling quota snapshots and alert escalation policy accurately", () => {
    const now = 1_800_000_000_000;
    const assessed = assessMailCapacity(
      {
        provider: "ses",
        sampledAt: now - 10_000,
        limitRevision: "rev-1",
        pendingRecipients: 100,
        recentWindows: [{ durationMs: 3_600_000, attemptedRecipients: 2_000 }],
        buckets: [
          {
            scope: "daily",
            window: { kind: "rolling" },
            used: 36_500,
            limits: { kind: "capped", included: 40_000, stopAt: 40_000 },
          },
        ],
      },
      now,
    );
    expect(assessed.level).toBe("critical");
    const plan = planMailCapacityAlert(null, assessed, now);
    expect(plan.notify).toBe(true);
    const repeat = planMailCapacityAlert(plan.state, assessed, now + 60_000);
    expect(repeat.notify).toBe(false);
  });
});
