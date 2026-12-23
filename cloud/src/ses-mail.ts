import { randomUUID } from "node:crypto";
import { AwsClient } from "aws4fetch";
import { z } from "zod";
import { assertEmailAllowed } from "./email-suppression";
import { HttpError, MailDeliveryError } from "./mail-errors";
import { digest } from "./security";
import type { Env } from "./types";

export interface SendMailOptions {
  id?: string;
  html?: string;
  kind?: "subscription" | "release" | "capacity";
  expiresAt?: number;
  unsubscribeUrl?: string;
  oneClickUnsubscribeUrl?: string;
}

const addressSchema = z.email().max(320);
const rejectionCategories = new Set([
  "AccessDeniedException",
  "AccessDenied",
  "InvalidSignatureException",
  "SignatureDoesNotMatch",
  "UnrecognizedClientException",
  "InvalidClientTokenId",
  "NotFoundException",
  "MessageRejected",
  "MailFromDomainNotVerifiedException",
  "SendingPausedException",
  "AccountSuspendedException",
  "TooManyRequestsException",
  "BadRequestException",
  "LimitExceededException",
]);

function allowedRecipients(env: Env): string[] {
  if (!env.MAIL_ALLOWED_RECIPIENTS) return [];
  try {
    return z
      .array(addressSchema)
      .min(1)
      .max(50)
      .parse(JSON.parse(env.MAIL_ALLOWED_RECIPIENTS))
      .map((v) => v.toLowerCase());
  } catch {
    throw new HttpError(503, "unavailable");
  }
}

function sendRate(env: Env): number {
  const raw = env.SES_SEND_RATE_PER_SECOND ?? "5";
  if (!/^(?:[1-9]|[1-9][0-9]|100)$/.test(raw)) {
    throw new HttpError(503, "unavailable");
  }
  return Number(raw);
}

export function dailyAlertThreshold(env: Env): number {
  const raw = env.SES_DAILY_ALERT_THRESHOLD ?? "40000";
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < 1) {
    throw new HttpError(503, "unavailable");
  }
  return value;
}

export function assertSesConfigured(env: Env): void {
  if (
    env.EMAIL_MODE !== "ses" ||
    !env.AWS_REGION ||
    !/^[a-z]{2}(?:-[a-z]+)+-\d$/.test(env.AWS_REGION) ||
    !env.AWS_ACCESS_KEY_ID ||
    !env.AWS_SECRET_ACCESS_KEY ||
    !addressSchema.safeParse(env.SES_FROM_ADDRESS).success ||
    !env.TOKEN_PEPPER ||
    env.TOKEN_PEPPER.length < 32 ||
    !env.API_ORIGIN
  ) {
    throw new HttpError(503, "unavailable");
  }
  if (env.ENVIRONMENT === "staging" && !allowedRecipients(env).length) {
    throw new HttpError(503, "unavailable");
  }
  if (
    (env.SES_CONFIGURATION_SET !== undefined &&
      !/^[A-Za-z0-9_-]{1,64}$/.test(env.SES_CONFIGURATION_SET)) ||
    (env.ENVIRONMENT === "production" && !env.SES_CONFIGURATION_SET)
  ) {
    throw new HttpError(503, "unavailable");
  }
  sendRate(env);
  dailyAlertThreshold(env);
}

/**
 * Circuit breaker: when the most recent fresh rolling 24h SES capacity sample
 * reaches the configured threshold (default 40,000), block subscription and
 * release dispatches while still allowing capacity alerts to notify operators.
 */
export async function assertQuotaOpen(
  env: Env,
  now: number,
  kind: SendMailOptions["kind"],
): Promise<void> {
  if (kind === "capacity") return;
  const region = env.AWS_REGION ?? "unconfigured";
  const row = await env.DB.prepare(
    `SELECT count, status, updated_at
     FROM mail_usage_events
     WHERE id = ? AND event_type = 'capacity_sample'`,
  )
    .bind(`cap-state:${region}`)
    .first<{ count: number; status: string | null; updated_at: number }>();
  if (!row || row.status !== "fresh") return;
  if (now - row.updated_at > 15 * 60_000) return;
  if (row.count >= dailyAlertThreshold(env)) {
    throw new HttpError(503, "unavailable");
  }
}

async function assertRecipientPermitted(env: Env, email: string): Promise<void> {
  const list = allowedRecipients(env);
  if (list.length && !list.includes(email)) {
    throw new MailDeliveryError("rejected");
  }
  await assertEmailAllowed(env, email);
}

async function takeRateSlot(
  env: Env,
  expiresAt: number,
  isCapacityAlert: boolean,
): Promise<void> {
  const now = Date.now();
  const step = Math.ceil(1000 / sendRate(env));
  const maxWait = now + (isCapacityAlert ? 8_000 : 2_000);
  const ceiling = Math.min(maxWait, expiresAt - 1);

  await env.DB.prepare(
    `INSERT OR IGNORE INTO mail_usage_events(id, event_type, scope_key, window_end, count, status, created_at, updated_at)
     VALUES ('slot:ses', 'rate_slot', 'ses', 0, 0, 'fresh', ?, ?)`,
  )
    .bind(now, now)
    .run();

  const slot = await env.DB.prepare(
    `UPDATE mail_usage_events
     SET window_end = MAX(COALESCE(window_end, 0), ?) + ?, updated_at = ?
     WHERE id = 'slot:ses' AND event_type = 'rate_slot' AND COALESCE(window_end, 0) <= ?
     RETURNING window_end`,
  )
    .bind(now, step, now, ceiling)
    .first<{ window_end: number }>();

  if (!slot) throw new HttpError(429, "rate_limited", now + 3_000);
  const wait = slot.window_end - step - now;
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
}

async function boundedJsonObject(
  response: Response,
): Promise<Record<string, unknown> | null> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > 16_384) {
      await reader.cancel();
      throw new MailDeliveryError("uncertain");
    }
    chunks.push(value);
  }
  try {
    const data: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return data !== null && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function buildUnsubscribeHeaders(
  options: SendMailOptions,
): Array<{ Name: string; Value: string }> {
  const target = options.oneClickUnsubscribeUrl ?? options.unsubscribeUrl;
  if (!target) return [];
  const url = new URL(target);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new TypeError("Unsubscribe URL must use HTTP or HTTPS");
  }
  const headers: Array<{ Name: string; Value: string }> = [
    { Name: "List-Unsubscribe", Value: `<${url.href}>` },
  ];
  if (options.oneClickUnsubscribeUrl) {
    headers.push({
      Name: "List-Unsubscribe-Post",
      Value: "List-Unsubscribe=One-Click",
    });
  }
  return headers;
}

interface DispatchPayload {
  content_hash: string;
  kind: string;
  category?: string | null;
  provider_message_id?: string | null;
}

/**
 * Sends a single email via AWS SES v2 (SigV4).
 * Never retries a request whose acceptance by SES is uncertain.
 */
export async function sendSesMail(
  env: Env,
  recipient: string,
  subject: string,
  text: string,
  options: SendMailOptions = {},
): Promise<void> {
  assertSesConfigured(env);
  const email = addressSchema.parse(recipient.trim().toLowerCase());
  const now = Date.now();
  const kind = options.kind ?? "subscription";
  await assertQuotaOpen(env, now, kind);
  await assertRecipientPermitted(env, email);

  const expiresAt = options.expiresAt ?? now + 3_600_000;
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) {
    throw new MailDeliveryError("rejected");
  }
  const headers = buildUnsubscribeHeaders(options);
  const payload = JSON.stringify({
    FromEmailAddress: env.SES_FROM_ADDRESS,
    ...(env.SES_CONFIGURATION_SET
      ? { ConfigurationSetName: env.SES_CONFIGURATION_SET }
      : {}),
    Destination: { ToAddresses: [email] },
    Content: {
      Simple: {
        Subject: { Data: subject, Charset: "UTF-8" },
        Body: {
          Text: { Data: text, Charset: "UTF-8" },
          ...(options.html
            ? { Html: { Data: options.html, Charset: "UTF-8" } }
            : {}),
        },
        ...(headers.length ? { Headers: headers } : {}),
      },
    },
  });

  const contentHash = digest(env, "ses-mail-content", payload);
  const logicalId = digest(
    env,
    "ses-mail-id",
    `${env.API_ORIGIN}:${options.id ?? randomUUID()}`,
  );
  const rowId = `dispatch:${logicalId}`;

  const existing = await env.DB.prepare(
    `SELECT status, window_end, payload_json
     FROM mail_usage_events
     WHERE id = ? AND event_type = 'mail_dispatch'`,
  )
    .bind(rowId)
    .first<{ status: string; window_end: number; payload_json: string }>();

  let existingMeta: DispatchPayload | null = null;
  if (existing) {
    existingMeta = JSON.parse(existing.payload_json) as DispatchPayload;
    if (existingMeta.content_hash !== contentHash || existing.window_end <= now) {
      throw new MailDeliveryError("rejected");
    }
    if (existing.status === "sent") return;
    if (existing.status !== "rejected") {
      throw new MailDeliveryError("uncertain");
    }
  }

  const fixedExpiry = existing?.window_end ?? expiresAt;
  await takeRateSlot(env, fixedExpiry, kind === "capacity");
  await assertQuotaOpen(env, Date.now(), kind);
  await assertRecipientPermitted(env, email);

  const claimedAt = Date.now();
  if (fixedExpiry <= claimedAt) throw new MailDeliveryError("rejected");
  const initialMeta = JSON.stringify({
    content_hash: contentHash,
    kind,
    category: null,
    provider_message_id: null,
  } satisfies DispatchPayload);

  const inserted = await env.DB.prepare(
    `INSERT INTO mail_usage_events(id, event_type, scope_key, window_end, count, status, payload_json, created_at, updated_at)
     VALUES (?, 'mail_dispatch', ?, ?, 1, 'sending', ?, ?, ?)
     ON CONFLICT(id) DO NOTHING RETURNING id`,
  )
    .bind(rowId, logicalId, fixedExpiry, initialMeta, claimedAt, claimedAt)
    .first();

  const retried = !inserted
    ? await env.DB.prepare(
        `UPDATE mail_usage_events
         SET status = 'sending', updated_at = ?
         WHERE id = ? AND event_type = 'mail_dispatch'
           AND status = 'rejected'
           AND json_extract(payload_json, '$.content_hash') = ?
           AND window_end > ?
         RETURNING id`,
      )
        .bind(claimedAt, rowId, contentHash, claimedAt)
        .first()
    : null;

  const current = await env.DB.prepare(
    `SELECT status, window_end, payload_json
     FROM mail_usage_events
     WHERE id = ? AND event_type = 'mail_dispatch'`,
  )
    .bind(rowId)
    .first<{ status: string; window_end: number; payload_json: string }>();
  if (!current) throw new MailDeliveryError("rejected");
  const currentMeta = JSON.parse(current.payload_json) as DispatchPayload;
  if (currentMeta.content_hash !== contentHash || current.window_end <= Date.now()) {
    throw new MailDeliveryError("rejected");
  }
  if (current.status === "sent") return;
  if (!inserted && !retried) throw new MailDeliveryError("uncertain");

  const updateDispatch = async (
    status: "sent" | "rejected" | "unknown",
    category: string | null,
    providerMessageId: string | null,
  ) => {
    const meta = JSON.stringify({
      content_hash: contentHash,
      kind,
      category,
      provider_message_id: providerMessageId,
    } satisfies DispatchPayload);
    await env.DB.prepare(
      `UPDATE mail_usage_events
       SET status = ?, payload_json = ?, updated_at = ?
       WHERE id = ? AND event_type = 'mail_dispatch' AND status = 'sending'`,
    )
      .bind(status, meta, Date.now(), rowId)
      .run();
  };

  try {
    const client = new AwsClient({
      accessKeyId: env.AWS_ACCESS_KEY_ID!,
      secretAccessKey: env.AWS_SECRET_ACCESS_KEY!,
      sessionToken: env.AWS_SESSION_TOKEN,
      region: env.AWS_REGION,
      service: "ses",
      retries: 0,
    });
    const signed = await client.sign(
      `https://email.${env.AWS_REGION}.amazonaws.com/v2/email/outbound-emails`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: payload,
      },
    );
    if (current.window_end <= Date.now()) {
      await updateDispatch("rejected", "expired", null);
      throw new MailDeliveryError("rejected");
    }
    const response = await fetch(signed, {
      redirect: "manual",
      signal: AbortSignal.timeout(
        Math.min(8_000, Math.max(1, current.window_end - Date.now())),
      ),
    });
    const data = await boundedJsonObject(response);
    if (
      response.ok &&
      typeof data?.MessageId === "string" &&
      /^[\x21-\x7e]{1,512}$/.test(data.MessageId)
    ) {
      await updateDispatch("sent", null, data.MessageId);
      return;
    }
    const rawType =
      response.headers.get("x-amzn-errortype") ?? data?.__type ?? data?.code;
    const parsedType =
      typeof rawType === "string"
        ? rawType.split(":")[0]?.split("#").pop()
        : null;
    const category =
      typeof parsedType === "string" && rejectionCategories.has(parsedType)
        ? parsedType
        : "unknown";
    const rejected =
      response.status >= 400 &&
      response.status < 500 &&
      response.status !== 408 &&
      response.status !== 409;
    await updateDispatch(rejected ? "rejected" : "unknown", category, null);
    throw new MailDeliveryError(rejected ? "rejected" : "uncertain");
  } catch (error) {
    if (error instanceof MailDeliveryError && error.certainty === "rejected") {
      throw error;
    }
    await updateDispatch("unknown", "transport_or_storage", null).catch(() => {});
    throw new MailDeliveryError("uncertain");
  }
}
