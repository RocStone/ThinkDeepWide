import { z } from "zod";
import {
  localeSchema,
  subscriptionPagePrefix,
  type SubscriptionLocale,
} from "./email-origin";
import { isEmailSuppressed } from "./email-suppression";
import { assertMailConfigured, MailDeliveryError, sendMail } from "./mail";
import { HttpError, digest, limit, opaque, webOrigin } from "./security";
import type { Env } from "./types";
import { renderSubscriptionConfirmation } from "./user-email-templates";

const DAY_MS = 86_400_000;
export const SUBSCRIPTION_CONSENT_VERSION = "release-updates-v1";

const emailSchema = z.string().trim().toLowerCase().max(320).pipe(z.email());
const tokenSchema = z
  .object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
  .strict();

export const subscriptionRequestSchema = z
  .object({
    email: emailSchema,
    locale: localeSchema.default("en"),
    consent: z.literal(true),
    website: z.string().max(200).default(""),
  })
  .strict();

export function deriveUnsubscribeToken(env: Env, email: string): string {
  return digest(env, "subscription-unsubscribe-value", email.trim().toLowerCase());
}

export function subscriptionUnsubscribeUrl(
  env: Env,
  email: string,
  locale: SubscriptionLocale = "en",
): string {
  const token = deriveUnsubscribeToken(env, email);
  return `${webOrigin(env)}${subscriptionPagePrefix(locale)}#subscribe-unsubscribe=${token}`;
}

export function subscriptionConfirmUrl(
  env: Env,
  token: string,
  locale: SubscriptionLocale = "en",
): string {
  return `${webOrigin(env)}${subscriptionPagePrefix(locale)}#subscribe-confirm=${token}`;
}

export function oneClickUnsubscribeUrl(env: Env, email: string): string {
  const token = deriveUnsubscribeToken(env, email);
  const url = new URL("/api/subscriptions/unsubscribe", `${env.API_ORIGIN}/`);
  url.searchParams.set("token", token);
  return url.href;
}

export async function requestSubscription(
  env: Env,
  input: unknown,
  ip: string,
  now = Date.now(),
  fallbackLocale: SubscriptionLocale = "en",
) {
  const parsed =
    input && typeof input === "object" && !("locale" in input)
      ? { ...(input as Record<string, unknown>), locale: fallbackLocale }
      : input;
  const data = subscriptionRequestSchema.parse(parsed);
  const accepted = { status: "check_email" as const };

  // Honeypot trap: bots receive an identical neutral response with zero DB writes or emails.
  if (data.website) return accepted;

  const email = data.email.toLowerCase();
  await limit(env, "sub-ip", ip, 10, 600_000, now);
  await limit(env, "sub-email-hour", email, 3, 3_600_000, now);
  await limit(env, "sub-email-day", email, 6, DAY_MS, now);
  await limit(env, "sub-email-cooldown", email, 1, 60_000, now);

  // Anti-enumeration: never disclose whether an address is already subscribed or suppressed.
  const existing = await env.DB.prepare(
    "SELECT status FROM release_subscriptions WHERE email = ?",
  )
    .bind(email)
    .first<{ status: string }>();
  if (existing?.status === "subscribed") return accepted;
  if (await isEmailSuppressed(env, email)) return accepted;

  assertMailConfigured(env);

  const confirmToken = opaque();
  const confirmHash = digest(env, "subscription-confirm", confirmToken);
  const stopToken = deriveUnsubscribeToken(env, email);
  const stopHash = digest(env, "subscription-unsubscribe", stopToken);
  const expiresAt = now + DAY_MS;

  await env.DB.prepare(
    `INSERT INTO release_subscriptions(
       email, locale, status, consent_version, pending_locale,
       confirm_token_hash, confirm_expires_at, confirm_delivery_status,
       unsubscribe_hash, requested_at, updated_at
     )
     VALUES (?, ?, 'pending', ?, ?, ?, ?, 'pending', ?, ?, ?)
     ON CONFLICT(email) DO UPDATE SET
       pending_locale = excluded.pending_locale,
       consent_version = excluded.consent_version,
       confirm_token_hash = excluded.confirm_token_hash,
       confirm_expires_at = excluded.confirm_expires_at,
       confirm_delivery_status = 'pending',
       requested_at = excluded.requested_at,
       updated_at = excluded.updated_at
     WHERE release_subscriptions.status != 'subscribed'`,
  )
    .bind(
      email,
      data.locale,
      SUBSCRIPTION_CONSENT_VERSION,
      data.locale,
      confirmHash,
      expiresAt,
      stopHash,
      now,
      now,
    )
    .run();

  const confirmUrl = subscriptionConfirmUrl(env, confirmToken, data.locale);
  const unsubscribeUrl = subscriptionUnsubscribeUrl(env, email, data.locale);
  const oneClickUrl = oneClickUnsubscribeUrl(env, email);
  const message = renderSubscriptionConfirmation(data.locale, {
    confirmUrl,
    unsubscribeUrl,
  });

  try {
    await sendMail(env, email, message.subject, message.text, {
      html: message.html,
      id: `subscription-confirm:${confirmHash}`,
      expiresAt,
      kind: "subscription",
      unsubscribeUrl,
      oneClickUnsubscribeUrl: oneClickUrl,
    });
    await env.DB.prepare(
      `UPDATE release_subscriptions
       SET confirm_delivery_status = 'sent', updated_at = ?
       WHERE email = ? AND confirm_token_hash = ?`,
    )
      .bind(now, email, confirmHash)
      .run();
  } catch (error) {
    const uncertain =
      !(error instanceof MailDeliveryError) || error.certainty === "uncertain";
    await env.DB.prepare(
      `UPDATE release_subscriptions
       SET confirm_delivery_status = ?, updated_at = ?
       WHERE email = ? AND confirm_token_hash = ?`,
    )
      .bind(uncertain ? "uncertain" : "rejected", now, email, confirmHash)
      .run();
    throw new HttpError(503, "unavailable");
  }

  return accepted;
}

export async function confirmSubscription(
  env: Env,
  input: unknown,
  now = Date.now(),
) {
  const { token } = tokenSchema.parse(input);
  const confirmHash = digest(env, "subscription-confirm", token);

  const row = await env.DB.prepare(
    `SELECT email, status, confirm_expires_at, confirm_delivery_status
     FROM release_subscriptions
     WHERE confirm_token_hash = ?`,
  )
    .bind(confirmHash)
    .first<{
      email: string;
      status: string;
      confirm_expires_at: number | null;
      confirm_delivery_status: string | null;
    }>();

  if (
    !row ||
    !row.confirm_expires_at ||
    row.confirm_expires_at <= now ||
    !["pending", "sent", "uncertain"].includes(row.confirm_delivery_status ?? "")
  ) {
    throw new HttpError(410, "gone");
  }

  if (await isEmailSuppressed(env, row.email)) throw new HttpError(410, "gone");

  const updated = await env.DB.prepare(
    `UPDATE release_subscriptions
     SET status = 'subscribed',
         locale = COALESCE(pending_locale, locale),
         pending_locale = NULL,
         confirm_token_hash = NULL,
         confirm_expires_at = NULL,
         confirm_delivery_status = NULL,
         confirmed_at = ?,
         unsubscribed_at = NULL,
         updated_at = ?
     WHERE email = ?
       AND confirm_token_hash = ?
       AND confirm_expires_at > ?
       AND confirm_delivery_status IN ('pending', 'sent', 'uncertain')
       AND NOT EXISTS (
         SELECT 1 FROM email_suppressions s WHERE s.email = release_subscriptions.email
       )
     RETURNING email`,
  )
    .bind(now, now, row.email, confirmHash, now)
    .first();

  if (!updated) throw new HttpError(410, "gone");
  return { status: "subscribed" as const };
}

export async function unsubscribeSubscription(
  env: Env,
  input: unknown,
  now = Date.now(),
) {
  const { token } = tokenSchema.parse(input);
  const stopHash = digest(env, "subscription-unsubscribe", token);

  // Also clears pending confirmation tokens so replaying an older confirm link
  // can never reactivate a withdrawn consent.
  await env.DB.prepare(
    `UPDATE release_subscriptions
     SET status = 'unsubscribed',
         unsubscribed_at = COALESCE(unsubscribed_at, ?),
         pending_locale = NULL,
         confirm_token_hash = NULL,
         confirm_expires_at = NULL,
         confirm_delivery_status = NULL,
         updated_at = ?
     WHERE unsubscribe_hash = ?`,
  )
    .bind(now, now, stopHash)
    .run();

  // Anti-enumeration: always return unsubscribed for a well-formed token.
  return { status: "unsubscribed" as const };
}

export async function listActiveSubscribers(
  env: Env,
  after = "",
  limitCount = 100,
) {
  const bounded = z.number().int().min(1).max(500).parse(limitCount);
  return env.DB.prepare(
    `SELECT s.email, s.locale, s.confirmed_at
     FROM release_subscriptions s
     WHERE s.status = 'subscribed'
       AND s.email > ?
       AND NOT EXISTS (
         SELECT 1 FROM email_suppressions e WHERE e.email = s.email
       )
     ORDER BY s.email
     LIMIT ?`,
  )
    .bind(after, bounded)
    .all<{ email: string; locale: SubscriptionLocale; confirmed_at: number }>();
}
