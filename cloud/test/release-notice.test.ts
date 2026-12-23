import { describe, expect, it } from "vitest";
import {
  approveReleaseNotice,
  dryRunReleaseNotice,
  getReleaseNoticeStatus,
  prepareReleaseNotice,
  sendReleaseNoticeBatch,
} from "../src/release-notice";
import {
  TEST_API_ORIGIN,
  TEST_PEPPER,
  TEST_WEB_ORIGIN,
  type CapturedEmail,
  applyCloudMigrations,
} from "./helpers";
import type { Env } from "../src/types";
import { Miniflare } from "miniflare";
import { deriveUnsubscribeToken } from "../src/subscriptions";
import { digest } from "../src/security";

const CAMPAIGN = {
  campaignId: "99999999-9999-4999-8999-999999999999",
  releaseVersion: "1.0.0",
  releaseUrl: "https://github.com/RocStone/ThinkDeepWide/releases/tag/v1.0.0",
  content: {
    en: {
      subject: "ThinkDeepWide 1.0.0 is out",
      text: "Release notes: https://github.com/RocStone/ThinkDeepWide/releases/tag/v1.0.0",
      html: "<p>Release notes ready.</p>",
    },
    zh: {
      subject: "ThinkDeepWide 1.0.0 发布",
      text: "更新说明：https://github.com/RocStone/ThinkDeepWide/releases/tag/v1.0.0",
      html: "<p>更新说明已发布。</p>",
    },
  },
};

describe("release notice campaign pipeline", () => {
  it("supports dry-run preview, approval gating, localized sending, and skips unsubscribed/suppressed", async () => {
    const sent: CapturedEmail[] = [];
    const mf = new Miniflare({
      modules: true,
      script: "export default { fetch: () => new Response('ok') }",
      compatibilityDate: "2026-06-11",
      d1Databases: { DB: "release-notice-test-db" },
    });
    const db = await mf.getD1Database("DB");
    await applyCloudMigrations(db);
    const env: Env = {
      DB: db,
      ENVIRONMENT: "development",
      API_ORIGIN: TEST_API_ORIGIN,
      WEB_ORIGIN: TEST_WEB_ORIGIN,
      EMAIL_MODE: "test",
      TOKEN_PEPPER: TEST_PEPPER,
      SES_FROM_ADDRESS: "releases@example.com",
      TEST_MAILER: {
        fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
          const body = typeof init?.body === "string" ? init.body : "";
          sent.push(JSON.parse(body) as CapturedEmail);
          return new Response(null, { status: 202 });
        },
        connect: () => {
          throw new Error("not used");
        },
      } as unknown as Fetcher,
    };

    try {
      const now = Date.now();
      const seed = async (email: string, locale: "en" | "zh", status: string) => {
        const stopHash = digest(
          env,
          "subscription-unsubscribe",
          deriveUnsubscribeToken(env, email),
        );
        await db
          .prepare(
            `INSERT INTO release_subscriptions(
               email, locale, status, consent_version, unsubscribe_hash, requested_at, confirmed_at, updated_at
             ) VALUES (?, ?, ?, 'release-updates-v1', ?, ?, ?, ?)`,
          )
          .bind(email, locale, status, stopHash, now, now, now)
          .run();
      };
      await seed("en@example.com", "en", "subscribed");
      await seed("zh@example.com", "zh", "subscribed");
      await seed("stopped@example.com", "en", "unsubscribed");
      await seed("bounced@example.com", "en", "subscribed");
      await db
        .prepare(
          "INSERT INTO email_suppressions(email, reason, first_reported_at, last_reported_at, feedback_id) VALUES (?, 'bounce', ?, ?, 'fb-b')",
        )
        .bind("bounced@example.com", now, now)
        .run();

      const preview = await dryRunReleaseNotice(env, CAMPAIGN);
      expect(preview.eligible).toBe(2);
      expect(preview.excluded).toBe(2);
      expect(preview.byLocale).toEqual({ en: 1, zh: 1 });
      expect(sent).toHaveLength(0);

      const prepared = await prepareReleaseNotice(env, CAMPAIGN, now);
      await expect(
        sendReleaseNoticeBatch(env, {
          campaignId: CAMPAIGN.campaignId,
          contentHash: prepared.contentHash,
          maxRecipients: 10,
        }),
      ).rejects.toMatchObject({ code: "not_approved" });

      await approveReleaseNotice(
        env,
        { campaignId: CAMPAIGN.campaignId, contentHash: prepared.contentHash },
        now,
      );
      const status = await sendReleaseNoticeBatch(
        env,
        {
          campaignId: CAMPAIGN.campaignId,
          contentHash: prepared.contentHash,
          maxRecipients: 10,
        },
        now,
      );
      expect(status.status).toBe("completed");
      expect(status.counts.accepted).toBe(2);
      expect(sent).toHaveLength(2);
      expect(sent.find((m) => m.Destination.ToAddresses[0] === "zh@example.com")?.Content.Simple.Subject.Data).toContain("发布");
      expect(sent.find((m) => m.Destination.ToAddresses[0] === "en@example.com")?.Content.Simple.Subject.Data).toContain("is out");

      const again = await getReleaseNoticeStatus(env, CAMPAIGN.campaignId);
      expect(again.status).toBe("completed");
    } finally {
      await mf.dispose();
    }
  });
});
