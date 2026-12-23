import { HttpError } from "./mail-errors";
import type { Env } from "./types";

export async function isEmailSuppressed(
  env: Env,
  email: string,
): Promise<boolean> {
  const row = await env.DB.prepare(
    "SELECT 1 AS blocked FROM email_suppressions WHERE email = ?",
  )
    .bind(email.trim().toLowerCase())
    .first<{ blocked: number }>();
  return Boolean(row);
}

export async function assertEmailAllowed(
  env: Env,
  email: string,
): Promise<void> {
  if (await isEmailSuppressed(env, email)) {
    throw new HttpError(503, "unavailable");
  }
}

/**
 * Permanently suppresses bounced or complaining addresses.
 * Complaints can never be downgraded by subsequent bounce events.
 */
export async function suppressEmails(
  env: Env,
  emails: string[],
  reason: "bounce" | "complaint",
  feedbackId: string,
  timestamp: number,
): Promise<void> {
  const unique = [...new Set(emails.map((e) => e.trim().toLowerCase()))];
  if (!unique.length) return;
  await env.DB.batch(
    unique.map((email) =>
      env.DB.prepare(
        `INSERT INTO email_suppressions(email, reason, first_reported_at, last_reported_at, feedback_id)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(email) DO UPDATE SET
           reason = CASE WHEN email_suppressions.reason = 'complaint' THEN 'complaint' ELSE excluded.reason END,
           first_reported_at = MIN(email_suppressions.first_reported_at, excluded.first_reported_at),
           feedback_id = CASE WHEN excluded.last_reported_at >= email_suppressions.last_reported_at THEN excluded.feedback_id ELSE email_suppressions.feedback_id END,
           last_reported_at = MAX(email_suppressions.last_reported_at, excluded.last_reported_at)`,
      ).bind(email, reason, timestamp, timestamp, feedbackId),
    ),
  );
}
