import { z } from "zod";
import { MailDeliveryError, sendMail } from "./mail";
import { HttpError, digest } from "./security";
import {
  oneClickUnsubscribeUrl,
  subscriptionUnsubscribeUrl,
} from "./subscriptions";
import type { Env } from "./types";

const DAY_MS = 86_400_000;
const LEASE_MS = 60_000;
const RETRY_MS = 60_000;
const CAMPAIGN_RECORD_KEY = "__campaign__";

const copySchema = z
  .object({
    subject: z.string().trim().min(1).max(200),
    text: z.string().trim().min(1).max(50_000),
    html: z.string().trim().min(1).max(100_000),
  })
  .strict();

export const prepareReleaseNoticeSchema = z
  .object({
    campaignId: z.uuid(),
    releaseVersion: z.string().trim().min(1).max(128),
    releaseUrl: z.string().max(2048),
    content: z.object({ en: copySchema, zh: copySchema }).strict(),
  })
  .strict();

const approveSchema = z
  .object({
    campaignId: z.uuid(),
    contentHash: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  })
  .strict();

const sendSchema = z
  .object({
    campaignId: z.uuid(),
    contentHash: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    maxRecipients: z.number().int().min(1).max(500),
  })
  .strict();

type ReleaseNoticeContent = z.infer<typeof prepareReleaseNoticeSchema>["content"];
type CampaignStatus = "prepared" | "running" | "paused" | "completed";
type MemberStatus =
  | "pending"
  | "sending"
  | "accepted"
  | "unknown"
  | "failed"
  | "skipped";

interface CampaignPayload {
  contentHash: string;
  releaseVersion: string;
  releaseUrl: string;
  content: ReleaseNoticeContent;
  preparedEligible: number;
  preparedExcluded: number;
  approvedAt: number | null;
  snapshotAt: number | null;
  dispatchExpiresAt: number;
}

interface DeliveryRow {
  campaign_id: string;
  status: string;
  payload_json: string;
  lease_token: string | null;
  lease_until: number;
  retry_at: number | null;
  created_at: number;
  updated_at: number;
}

export class ReleaseNoticeError extends Error {
  constructor(
    readonly code: "campaign_conflict" | "not_approved" | "invalid_release_url",
  ) {
    super(code);
    this.name = "ReleaseNoticeError";
  }
}

function validateReleaseUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ReleaseNoticeError("invalid_release_url");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.hash) {
    throw new ReleaseNoticeError("invalid_release_url");
  }
  return url.href;
}

function appendTextUnsubscribe(
  text: string,
  unsubscribeUrl: string,
  locale: "zh" | "en",
): string {
  if (text.includes("{{unsubscribe_url}}")) {
    return text.replaceAll("{{unsubscribe_url}}", unsubscribeUrl);
  }
  return `${text}\n\n${locale === "zh" ? "一键退订" : "Unsubscribe"}: ${unsubscribeUrl}`;
}

function appendHtmlUnsubscribe(
  html: string,
  unsubscribeUrl: string,
  locale: "zh" | "en",
): string {
  const safe = unsubscribeUrl
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  return `${html.replaceAll("{{unsubscribe_url}}", safe)}<p style="margin-top:24px;font-size:12px;color:#52625c;"><a href="${safe}">${locale === "zh" ? "一键退订" : "Unsubscribe"}</a></p>`;
}

async function getCampaignRow(env: Env, campaignId: string) {
  return env.DB.prepare(
    `SELECT campaign_id, status, payload_json, lease_token, lease_until, retry_at, created_at, updated_at
     FROM release_notice_deliveries
     WHERE campaign_id = ? AND record_key = ? AND record_type = 'campaign'`,
  )
    .bind(campaignId, CAMPAIGN_RECORD_KEY)
    .first<DeliveryRow>();
}

async function countAudience(env: Env) {
  const row = await env.DB.prepare(
    `SELECT
       COUNT(*) AS total,
       SUM(CASE WHEN s.status = 'subscribed' AND NOT EXISTS (
         SELECT 1 FROM email_suppressions e WHERE e.email = s.email
       ) THEN 1 ELSE 0 END) AS eligible
     FROM release_subscriptions s`,
  ).first<{ total: number; eligible: number | null }>();
  const eligible = Number(row?.eligible ?? 0);
  const total = Number(row?.total ?? 0);
  return { eligible, excluded: Math.max(0, total - eligible) };
}

async function recipientCounts(env: Env, campaignId: string) {
  const rows = await env.DB.prepare(
    `SELECT status, COUNT(*) AS count
     FROM release_notice_deliveries
     WHERE campaign_id = ? AND record_type = 'recipient'
     GROUP BY status`,
  )
    .bind(campaignId)
    .all<{ status: MemberStatus; count: number }>();
  const counts: Record<MemberStatus, number> = {
    pending: 0,
    sending: 0,
    accepted: 0,
    unknown: 0,
    failed: 0,
    skipped: 0,
  };
  for (const row of rows.results) {
    counts[row.status] = Number(row.count);
  }
  return counts;
}

export async function prepareReleaseNotice(
  env: Env,
  raw: unknown,
  now = Date.now(),
) {
  const input = prepareReleaseNoticeSchema.parse(raw);
  const releaseUrl = validateReleaseUrl(input.releaseUrl);
  const canonical = JSON.stringify({
    releaseVersion: input.releaseVersion,
    releaseUrl,
    content: input.content,
  });
  const contentHash = digest(env, "release-notice-content-v1", canonical);
  const audience = await countAudience(env);
  const payload: CampaignPayload = {
    contentHash,
    releaseVersion: input.releaseVersion,
    releaseUrl,
    content: input.content,
    preparedEligible: audience.eligible,
    preparedExcluded: audience.excluded,
    approvedAt: null,
    snapshotAt: null,
    dispatchExpiresAt: now + 7 * DAY_MS,
  };

  const inserted = await env.DB.prepare(
    `INSERT INTO release_notice_deliveries(
       campaign_id, record_key, record_type, status, payload_json, created_at, updated_at
     )
     VALUES (?, ?, 'campaign', 'prepared', ?, ?, ?)
     ON CONFLICT(campaign_id, record_key) DO NOTHING
     RETURNING campaign_id`,
  )
    .bind(input.campaignId, CAMPAIGN_RECORD_KEY, JSON.stringify(payload), now, now)
    .first();

  if (!inserted) {
    const existing = await getCampaignRow(env, input.campaignId);
    if (!existing) throw new ReleaseNoticeError("campaign_conflict");
    const existingPayload = JSON.parse(existing.payload_json) as CampaignPayload;
    if (existingPayload.contentHash !== contentHash) {
      throw new ReleaseNoticeError("campaign_conflict");
    }
    return {
      campaignId: input.campaignId,
      contentHash,
      status: existing.status as CampaignStatus,
      counts: {
        eligible: existingPayload.preparedEligible,
        excluded: existingPayload.preparedExcluded,
      },
      preparedAt: existing.created_at,
    };
  }

  return {
    campaignId: input.campaignId,
    contentHash,
    status: "prepared" as const,
    counts: audience,
    preparedAt: now,
  };
}

export async function dryRunReleaseNotice(env: Env, raw: unknown) {
  const input = prepareReleaseNoticeSchema.parse(raw);
  const releaseUrl = validateReleaseUrl(input.releaseUrl);
  const audience = await countAudience(env);
  const localeRows = await env.DB.prepare(
    `SELECT s.locale, COUNT(*) AS count
     FROM release_subscriptions s
     WHERE s.status = 'subscribed'
       AND NOT EXISTS (
         SELECT 1 FROM email_suppressions e WHERE e.email = s.email
       )
     GROUP BY s.locale`,
  ).all<{ locale: "zh" | "en"; count: number }>();

  const byLocale = { en: 0, zh: 0 };
  for (const row of localeRows.results) {
    byLocale[row.locale] = Number(row.count);
  }
  const canonical = JSON.stringify({
    releaseVersion: input.releaseVersion,
    releaseUrl,
    content: input.content,
  });
  return {
    dryRun: true as const,
    campaignId: input.campaignId,
    releaseVersion: input.releaseVersion,
    releaseUrl,
    contentHash: digest(env, "release-notice-content-v1", canonical),
    eligible: audience.eligible,
    excluded: audience.excluded,
    byLocale,
  };
}

export async function approveReleaseNotice(
  env: Env,
  raw: unknown,
  now = Date.now(),
) {
  const input = approveSchema.parse(raw);
  const existing = await getCampaignRow(env, input.campaignId);
  if (!existing) throw new ReleaseNoticeError("not_approved");
  const payload = JSON.parse(existing.payload_json) as CampaignPayload;
  if (payload.contentHash !== input.contentHash) {
    throw new ReleaseNoticeError("not_approved");
  }
  if (payload.approvedAt !== null) {
    return {
      campaignId: input.campaignId,
      contentHash: input.contentHash,
      approvedAt: payload.approvedAt,
      replayed: true,
    };
  }
  const updated = { ...payload, approvedAt: now };
  await env.DB.prepare(
    `UPDATE release_notice_deliveries
     SET payload_json = ?, updated_at = ?
     WHERE campaign_id = ? AND record_key = ? AND record_type = 'campaign'`,
  )
    .bind(JSON.stringify(updated), now, input.campaignId, CAMPAIGN_RECORD_KEY)
    .run();
  return {
    campaignId: input.campaignId,
    contentHash: input.contentHash,
    approvedAt: now,
    replayed: false,
  };
}

export async function getReleaseNoticeStatus(env: Env, campaignId: string) {
  const id = z.uuid().parse(campaignId);
  const row = await getCampaignRow(env, id);
  if (!row) throw new ReleaseNoticeError("campaign_conflict");
  const payload = JSON.parse(row.payload_json) as CampaignPayload;
  const counts = await recipientCounts(env, id);
  const eligible = Object.values(counts).reduce((sum, n) => sum + n, 0);
  const outstanding = await env.DB.prepare(
    `SELECT record_key
     FROM release_notice_deliveries
     WHERE campaign_id = ? AND record_type = 'recipient'
       AND status IN ('pending', 'failed') AND attempts < 3
     ORDER BY record_key LIMIT 1`,
  )
    .bind(id)
    .first<{ record_key: string }>();

  let status = row.status as CampaignStatus;
  if (
    payload.snapshotAt !== null &&
    !outstanding &&
    counts.sending === 0 &&
    counts.unknown === 0 &&
    counts.failed === 0
  ) {
    status = "completed";
  } else if (counts.unknown > 0 || counts.failed > 0 || row.retry_at !== null) {
    status = "paused";
  } else if (payload.snapshotAt !== null && status === "prepared") {
    status = "running";
  }

  return {
    campaignId: id,
    status,
    counts: {
      eligible,
      pending: counts.pending + counts.sending,
      accepted: counts.accepted,
      unknown: counts.unknown,
      failed: counts.failed,
      skipped: counts.skipped,
    },
    retryAt: status === "paused" ? row.retry_at : null,
  };
}

/**
 * Dispatches an approved release notice campaign in bounded batches.
 * Re-checks subscription status and suppression list right before every send,
 * pauses immediately on uncertain delivery, and never sends duplicate emails.
 */
export async function sendReleaseNoticeBatch(
  env: Env,
  raw: unknown,
  now = Date.now(),
) {
  const input = sendSchema.parse(raw);
  const existing = await getCampaignRow(env, input.campaignId);
  if (!existing) throw new ReleaseNoticeError("not_approved");
  const payload = JSON.parse(existing.payload_json) as CampaignPayload;
  if (payload.contentHash !== input.contentHash || payload.approvedAt === null) {
    throw new ReleaseNoticeError("not_approved");
  }
  if (existing.retry_at !== null && existing.retry_at > now) {
    return getReleaseNoticeStatus(env, input.campaignId);
  }

  const lease = crypto.randomUUID();
  const claimed = await env.DB.prepare(
    `UPDATE release_notice_deliveries
     SET status = 'running', retry_at = NULL, lease_token = ?, lease_until = ?, updated_at = ?
     WHERE campaign_id = ? AND record_key = ? AND record_type = 'campaign' AND lease_until <= ?
     RETURNING campaign_id`,
  )
    .bind(lease, now + LEASE_MS, now, input.campaignId, CAMPAIGN_RECORD_KEY, now)
    .first();
  if (!claimed) return getReleaseNoticeStatus(env, input.campaignId);

  const releaseCampaign = async (status: CampaignStatus, retryAt: number | null) => {
    await env.DB.prepare(
      `UPDATE release_notice_deliveries
       SET status = ?, retry_at = ?, lease_token = NULL, lease_until = 0, updated_at = ?
       WHERE campaign_id = ? AND record_key = ? AND lease_token = ?`,
    )
      .bind(status, retryAt, Date.now(), input.campaignId, CAMPAIGN_RECORD_KEY, lease)
      .run();
  };

  try {
    // Recover expired sending leases as unknown (never auto-retry uncertain mail).
    await env.DB.prepare(
      `UPDATE release_notice_deliveries
       SET status = 'unknown', lease_token = NULL, lease_until = 0, updated_at = ?
       WHERE campaign_id = ? AND record_type = 'recipient'
         AND status = 'sending' AND lease_until <= ?`,
    )
      .bind(now, input.campaignId, now)
      .run();

    if (payload.dispatchExpiresAt <= now) {
      await releaseCampaign("paused", null);
      return getReleaseNoticeStatus(env, input.campaignId);
    }

    if (payload.snapshotAt === null) {
      const subscribers = await env.DB.prepare(
        `SELECT s.email, s.locale
         FROM release_subscriptions s
         WHERE s.status = 'subscribed'
           AND NOT EXISTS (
             SELECT 1 FROM email_suppressions e WHERE e.email = s.email
           )
         ORDER BY s.email`,
      ).all<{ email: string; locale: "zh" | "en" }>();

      const updatedPayload: CampaignPayload = { ...payload, snapshotAt: now };
      await env.DB.batch([
        ...subscribers.results.map((sub) =>
          env.DB.prepare(
            `INSERT INTO release_notice_deliveries(
               campaign_id, record_key, record_type, status, recipient_email, locale, attempts, created_at, updated_at
             )
             VALUES (?, ?, 'recipient', 'pending', ?, ?, 0, ?, ?)
             ON CONFLICT(campaign_id, record_key) DO NOTHING`,
          ).bind(
            input.campaignId,
            digest(env, "release-notice-member-v1", sub.email),
            sub.email,
            sub.locale,
            now,
            now,
          ),
        ),
        env.DB.prepare(
          `UPDATE release_notice_deliveries
           SET payload_json = ?, updated_at = ?
           WHERE campaign_id = ? AND record_key = ? AND lease_token = ?`,
        ).bind(
          JSON.stringify(updatedPayload),
          now,
          input.campaignId,
          CAMPAIGN_RECORD_KEY,
          lease,
        ),
      ]);
    }

    for (let i = 0; i < input.maxRecipients; i++) {
      const stepNow = Date.now();
      const memberClaim = crypto.randomUUID();
      const member = await env.DB.prepare(
        `UPDATE release_notice_deliveries
         SET status = 'sending', attempts = attempts + 1, lease_token = ?, lease_until = ?, updated_at = ?
         WHERE campaign_id = ? AND record_type = 'recipient'
           AND record_key = (
             SELECT record_key FROM release_notice_deliveries
             WHERE campaign_id = ? AND record_type = 'recipient'
               AND status IN ('pending', 'failed') AND attempts < 3
             ORDER BY record_key LIMIT 1
           )
         RETURNING record_key, recipient_email, locale`,
      )
        .bind(
          memberClaim,
          stepNow + LEASE_MS,
          stepNow,
          input.campaignId,
          input.campaignId,
        )
        .first<{
          record_key: string;
          recipient_email: string;
          locale: "zh" | "en";
        }>();
      if (!member) break;

      // Recheck consent and suppression immediately before sending.
      const eligible = await env.DB.prepare(
        `SELECT s.email
         FROM release_subscriptions s
         WHERE s.email = ? AND s.status = 'subscribed'
           AND NOT EXISTS (
             SELECT 1 FROM email_suppressions e WHERE e.email = s.email
           )`,
      )
        .bind(member.recipient_email)
        .first<{ email: string }>();

      if (!eligible) {
        await env.DB.prepare(
          `UPDATE release_notice_deliveries
           SET status = 'skipped', lease_token = NULL, lease_until = 0, updated_at = ?
           WHERE campaign_id = ? AND record_key = ? AND lease_token = ?`,
        )
          .bind(Date.now(), input.campaignId, member.record_key, memberClaim)
          .run();
        continue;
      }

      const copy = payload.content[member.locale];
      const stopUrl = subscriptionUnsubscribeUrl(env, eligible.email, member.locale);
      const oneClickUrl = oneClickUnsubscribeUrl(env, eligible.email);

      try {
        await sendMail(
          env,
          eligible.email,
          copy.subject,
          appendTextUnsubscribe(copy.text, stopUrl, member.locale),
          {
            id: `release-notice:${input.campaignId}:${member.record_key}`,
            html: appendHtmlUnsubscribe(copy.html, stopUrl, member.locale),
            kind: "release",
            expiresAt: payload.dispatchExpiresAt,
            unsubscribeUrl: stopUrl,
            oneClickUnsubscribeUrl: oneClickUrl,
          },
        );
        await env.DB.prepare(
          `UPDATE release_notice_deliveries
           SET status = 'accepted', lease_token = NULL, lease_until = 0, updated_at = ?
           WHERE campaign_id = ? AND record_key = ? AND lease_token = ?`,
        )
          .bind(Date.now(), input.campaignId, member.record_key, memberClaim)
          .run();
      } catch (error) {
        if (error instanceof MailDeliveryError) {
          const nextStatus = error.certainty === "uncertain" ? "unknown" : "failed";
          await env.DB.prepare(
            `UPDATE release_notice_deliveries
             SET status = ?, lease_token = NULL, lease_until = 0, updated_at = ?
             WHERE campaign_id = ? AND record_key = ? AND lease_token = ?`,
          )
            .bind(nextStatus, Date.now(), input.campaignId, member.record_key, memberClaim)
            .run();
          await releaseCampaign(
            "paused",
            nextStatus === "unknown" ? null : Date.now() + RETRY_MS,
          );
          return getReleaseNoticeStatus(env, input.campaignId);
        }
        if (error instanceof HttpError) {
          await env.DB.prepare(
            `UPDATE release_notice_deliveries
             SET status = 'pending', attempts = MAX(0, attempts - 1), lease_token = NULL, lease_until = 0, updated_at = ?
             WHERE campaign_id = ? AND record_key = ? AND lease_token = ?`,
          )
            .bind(Date.now(), input.campaignId, member.record_key, memberClaim)
            .run();
          await releaseCampaign("paused", Math.max(error.retryAt ?? 0, Date.now() + RETRY_MS));
          return getReleaseNoticeStatus(env, input.campaignId);
        }
        await env.DB.prepare(
          `UPDATE release_notice_deliveries
           SET status = 'unknown', lease_token = NULL, lease_until = 0, updated_at = ?
           WHERE campaign_id = ? AND record_key = ? AND lease_token = ?`,
        )
          .bind(Date.now(), input.campaignId, member.record_key, memberClaim)
          .run();
        await releaseCampaign("paused", null);
        return getReleaseNoticeStatus(env, input.campaignId);
      }
    }

    const latest = await getReleaseNoticeStatus(env, input.campaignId);
    await releaseCampaign(latest.status, latest.retryAt);
    return latest;
  } catch (error) {
    await releaseCampaign("paused", null);
    throw error;
  }
}
