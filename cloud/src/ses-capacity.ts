import { AwsClient } from "aws4fetch";
import { z } from "zod";
import { MailDeliveryError } from "./mail-errors";
import { dailyAlertThreshold, sendSesMail } from "./ses-mail";
import type { Env } from "./types";

const POLL_MS = 5 * 60_000;
const LEASE_MS = 60_000;
const COOLDOWN_MS = 24 * 60 * 60_000;
const ALERT_LIFETIME_MS = 60 * 60_000;
const MAX_ATTEMPTS = 3;

const accountSchema = z.object({
  ProductionAccessEnabled: z.boolean(),
  SendingEnabled: z.boolean(),
  SendQuota: z.object({
    Max24HourSend: z.number().finite().positive(),
    MaxSendRate: z.number().finite().positive(),
    SentLast24Hours: z.number().finite().nonnegative(),
  }),
});

const snapshotSchema = z.object({
  region: z.string().regex(/^[a-z]{2}(?:-[a-z]+)+-\d$/),
  sampledAt: z.number().int().nonnegative(),
  threshold: z.number().int().positive(),
  account: accountSchema,
});
type Snapshot = z.infer<typeof snapshotSchema>;

interface CapacityStatePayload {
  lease_token: string | null;
  lease_until: number;
  next_poll_at: number;
  armed: number;
  last_alert_at: number | null;
  max_24h_send?: number;
  max_send_rate?: number;
  production_access?: boolean;
  sending_enabled?: boolean;
  last_error?: string | null;
  last_error_at?: number | null;
}

interface CapacityAlertPayload {
  region: string;
  snapshot: Snapshot;
  expires_at: number;
  next_attempt_at: number;
  claim_token: string | null;
}

class ObservationError extends Error {
  constructor(readonly category: string) {
    super(category);
  }
}

async function readAccountQuota(env: Env): Promise<z.infer<typeof accountSchema>> {
  const client = new AwsClient({
    accessKeyId: env.AWS_ACCESS_KEY_ID!,
    secretAccessKey: env.AWS_SECRET_ACCESS_KEY!,
    sessionToken: env.AWS_SESSION_TOKEN,
    region: env.AWS_REGION,
    service: "ses",
    retries: 0,
  });
  const signed = await client.sign(
    `https://email.${env.AWS_REGION}.amazonaws.com/v2/email/account`,
    { method: "GET" },
  );
  const response = await fetch(signed, {
    redirect: "manual",
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new ObservationError(`http_${response.status}`);
  }
  if (!response.body) throw new ObservationError("invalid_response");
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 32_768) {
        await reader.cancel();
        throw new ObservationError("response_too_large");
      }
      parts.push(chunk.value);
    }
  } finally {
    reader.releaseLock();
  }
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    throw new ObservationError("invalid_response");
  }
  const result = accountSchema.safeParse(raw);
  if (!result.success) throw new ObservationError("invalid_response");
  return result.data;
}

function alertContent(snapshot: Snapshot) {
  const quota = snapshot.account.SendQuota;
  return {
    subject: "ThinkDeepWide AWS SES rolling quota alert",
    text: [
      `AWS SES in ${snapshot.region} reported ${quota.SentLast24Hours.toLocaleString("en-US")} recipients sent in the rolling 24-hour window, reaching the configured alert/breaker threshold of ${snapshot.threshold.toLocaleString("en-US")}.`,
      `Account 24h quota: ${quota.Max24HourSend.toLocaleString("en-US")}; max send rate: ${quota.MaxSendRate.toLocaleString("en-US")} recipients/sec.`,
      `Rolling 24-hour usage does not reset at midnight. Outbound subscription and release mail is paused until sampled usage falls below the threshold.`,
      `Sampled at: ${new Date(snapshot.sampledAt).toISOString()}.`,
      `Production access: ${snapshot.account.ProductionAccessEnabled ? "enabled" : "sandbox"}; sending enabled: ${snapshot.account.SendingEnabled ? "yes" : "no"}.`,
      `https://${snapshot.region}.console.aws.amazon.com/ses/home?region=${snapshot.region}#/account`,
    ].join("\n\n"),
  };
}

async function flushAlerts(env: Env, region: string, now: number): Promise<void> {
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE mail_usage_events
       SET status = 'unknown', updated_at = ?
       WHERE event_type = 'capacity_alert' AND scope_key = ?
         AND status = 'sending' AND updated_at <= ?`,
    ).bind(now, region, now - LEASE_MS),
    env.DB.prepare(
      `UPDATE mail_usage_events
       SET status = 'expired', updated_at = ?
       WHERE event_type = 'capacity_alert' AND scope_key = ?
         AND status IN ('pending', 'failed') AND window_end <= ?`,
    ).bind(now, region, now),
  ]);

  const rows = await env.DB.prepare(
    `SELECT id, count, window_end, payload_json
     FROM mail_usage_events
     WHERE event_type = 'capacity_alert' AND scope_key = ?
       AND status IN ('pending', 'failed') AND count < ?
       AND window_end > ?
       AND COALESCE(json_extract(payload_json, '$.next_attempt_at'), 0) <= ?
     ORDER BY created_at LIMIT 1`,
  )
    .bind(region, MAX_ATTEMPTS, now, now)
    .all<{ id: string; count: number; window_end: number; payload_json: string }>();

  for (const row of rows.results) {
    const payload = JSON.parse(row.payload_json) as CapacityAlertPayload;
    const claim = crypto.randomUUID();
    const claimedPayload = JSON.stringify({ ...payload, claim_token: claim });
    const claimed = await env.DB.prepare(
      `UPDATE mail_usage_events
       SET status = 'sending', count = count + 1, payload_json = ?, updated_at = ?
       WHERE id = ? AND event_type = 'capacity_alert'
         AND status IN ('pending', 'failed') AND count < ? AND window_end > ?
       RETURNING id`,
    )
      .bind(claimedPayload, now, row.id, MAX_ATTEMPTS, now)
      .first();
    if (!claimed) continue;

    try {
      const content = alertContent(snapshotSchema.parse(payload.snapshot));
      await sendSesMail(
        env,
        env.MAIL_ALERT_EMAIL!,
        content.subject,
        content.text,
        {
          id: `ses-capacity:${row.id}`,
          kind: "capacity",
          expiresAt: row.window_end,
        },
      );
      await env.DB.prepare(
        `UPDATE mail_usage_events
         SET status = 'sent', updated_at = ?
         WHERE id = ? AND event_type = 'capacity_alert'
           AND status = 'sending' AND json_extract(payload_json, '$.claim_token') = ?`,
      )
        .bind(now, row.id, claim)
        .run();
    } catch (error) {
      const status =
        error instanceof MailDeliveryError && error.certainty === "rejected"
          ? "failed"
          : "unknown";
      const nextPayload = JSON.stringify({
        ...payload,
        claim_token: claim,
        next_attempt_at: now + POLL_MS,
      });
      await env.DB.prepare(
        `UPDATE mail_usage_events
         SET status = ?, payload_json = ?, updated_at = ?
         WHERE id = ? AND event_type = 'capacity_alert'
           AND status = 'sending' AND json_extract(payload_json, '$.claim_token') = ?`,
      )
        .bind(status, nextPayload, now, row.id, claim)
        .run();
    }
  }
}

/**
 * Polls AWS SES v2 rolling 24-hour send quota every 5 minutes, persists the
 * latest fresh sample (driving the circuit breaker in ses-mail.ts), and
 * dispatches at most one alert per episode with a 24-hour cooldown.
 */
export async function monitorSesCapacity(
  env: Env,
  now = Date.now(),
): Promise<void> {
  if (env.EMAIL_MODE !== "ses" || env.SES_CAPACITY_MONITOR !== "true") return;
  const region = env.AWS_REGION ?? "unconfigured";
  const stateId = `cap-state:${region}`;
  const defaultState: CapacityStatePayload = {
    lease_token: null,
    lease_until: 0,
    next_poll_at: 0,
    armed: 1,
    last_alert_at: null,
  };

  await env.DB.prepare(
    `INSERT OR IGNORE INTO mail_usage_events(id, event_type, scope_key, count, status, payload_json, created_at, updated_at)
     VALUES (?, 'capacity_sample', ?, 0, 'error', ?, ?, ?)`,
  )
    .bind(stateId, region, JSON.stringify(defaultState), now, now)
    .run();

  const existingRow = await env.DB.prepare(
    "SELECT payload_json FROM mail_usage_events WHERE id = ? AND event_type = 'capacity_sample'",
  )
    .bind(stateId)
    .first<{ payload_json: string }>();
  if (!existingRow) return;
  const state = JSON.parse(existingRow.payload_json) as CapacityStatePayload;
  if (state.next_poll_at > now || state.lease_until > now) return;

  const lease = crypto.randomUUID();
  const leasedPayload = JSON.stringify({
    ...state,
    lease_token: lease,
    lease_until: now + LEASE_MS,
    next_poll_at: (Math.floor(now / POLL_MS) + 1) * POLL_MS,
  } satisfies CapacityStatePayload);

  const claimed = await env.DB.prepare(
    `UPDATE mail_usage_events
     SET payload_json = ?, updated_at = ?
     WHERE id = ? AND event_type = 'capacity_sample'
       AND COALESCE(json_extract(payload_json, '$.next_poll_at'), 0) <= ?
       AND COALESCE(json_extract(payload_json, '$.lease_until'), 0) <= ?
     RETURNING id`,
  )
    .bind(leasedPayload, now, stateId, now, now)
    .first();
  if (!claimed) return;

  try {
    const threshold = dailyAlertThreshold(env);
    if (
      !/^[a-z]{2}(?:-[a-z]+)+-\d$/.test(region) ||
      !env.AWS_ACCESS_KEY_ID ||
      !env.AWS_SECRET_ACCESS_KEY ||
      !z.email().safeParse(env.MAIL_ALERT_EMAIL).success
    ) {
      throw new ObservationError("configuration");
    }

    const account = await readAccountQuota(env);
    const snapshot: Snapshot = { region, sampledAt: now, threshold, account };
    const quota = account.SendQuota;
    const rearmed = quota.SentLast24Hours < threshold ? 1 : state.armed;
    const shouldAlert =
      quota.SentLast24Hours >= threshold &&
      rearmed === 1 &&
      (state.last_alert_at === null || state.last_alert_at <= now - COOLDOWN_MS);

    const updatedState: CapacityStatePayload = {
      lease_token: null,
      lease_until: 0,
      next_poll_at: (Math.floor(now / POLL_MS) + 1) * POLL_MS,
      armed: shouldAlert ? 0 : rearmed,
      last_alert_at: shouldAlert ? now : state.last_alert_at,
      max_24h_send: quota.Max24HourSend,
      max_send_rate: quota.MaxSendRate,
      production_access: account.ProductionAccessEnabled,
      sending_enabled: account.SendingEnabled,
      last_error: null,
      last_error_at: null,
    };

    const statements: D1PreparedStatement[] = [
      env.DB.prepare(
        `UPDATE mail_usage_events
         SET count = ?, status = 'fresh', payload_json = ?, updated_at = ?
         WHERE id = ? AND event_type = 'capacity_sample'
           AND json_extract(payload_json, '$.lease_token') = ?`,
      ).bind(
        Math.floor(quota.SentLast24Hours),
        JSON.stringify(updatedState),
        now,
        stateId,
        lease,
      ),
    ];

    if (shouldAlert) {
      const alertId = `cap-alert:${crypto.randomUUID()}`;
      const alertPayload: CapacityAlertPayload = {
        region,
        snapshot,
        expires_at: now + ALERT_LIFETIME_MS,
        next_attempt_at: now,
        claim_token: null,
      };
      statements.push(
        env.DB.prepare(
          `INSERT INTO mail_usage_events(id, event_type, scope_key, window_end, count, status, payload_json, created_at, updated_at)
           SELECT ?, 'capacity_alert', ?, ?, 0, 'pending', ?, ?, ?
           WHERE EXISTS(
             SELECT 1 FROM mail_usage_events
             WHERE id = ? AND event_type = 'capacity_sample' AND status = 'fresh'
           )`,
        ).bind(
          alertId,
          region,
          now + ALERT_LIFETIME_MS,
          JSON.stringify(alertPayload),
          now,
          now,
          stateId,
        ),
      );
    }

    await env.DB.batch(statements);
  } catch (error) {
    const category =
      error instanceof ObservationError ? error.category : "request_failed";
    const errState: CapacityStatePayload = {
      ...state,
      lease_token: null,
      lease_until: 0,
      next_poll_at: (Math.floor(now / POLL_MS) + 1) * POLL_MS,
      last_error: category,
      last_error_at: now,
    };
    await env.DB.prepare(
      `UPDATE mail_usage_events
       SET status = 'error', payload_json = ?, updated_at = ?
       WHERE id = ? AND event_type = 'capacity_sample'
         AND json_extract(payload_json, '$.lease_token') = ?`,
    )
      .bind(JSON.stringify(errState), now, stateId, lease)
      .run();
  }

  await flushAlerts(env, region, now);
}
