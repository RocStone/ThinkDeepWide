import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { HttpError } from "./mail-errors";
import type { Env } from "./types";

export { HttpError } from "./mail-errors";

export const opaque = () => randomBytes(32).toString("base64url");

export function digest(env: Env, domain: string, value: string): string {
  if (!env.TOKEN_PEPPER || env.TOKEN_PEPPER.length < 32) {
    throw new HttpError(503, "unavailable");
  }
  return createHmac("sha256", env.TOKEN_PEPPER)
    .update(`${domain}\n${value}`)
    .digest("base64url");
}

export function constantTimeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * Atomic fixed-window rate limiter backed by mail_usage_events.
 * Stores only keyed HMAC digests — never plaintext emails or IP addresses.
 */
export async function limit(
  env: Env,
  scope: string,
  subject: string,
  maximum: number,
  periodMs: number,
  now: number,
): Promise<void> {
  const windowIndex = Math.floor(now / periodMs);
  const windowEnd = (windowIndex + 1) * periodMs;
  const scopeKey = digest(env, "rate", `${scope}:${subject}:${windowIndex}`);
  const id = `rl:${scopeKey}`;
  const row = await env.DB.prepare(
    `INSERT INTO mail_usage_events(id, event_type, scope_key, window_end, count, status, created_at, updated_at)
     VALUES (?, 'rate_limit', ?, ?, 1, 'fresh', ?, ?)
     ON CONFLICT(id) DO UPDATE SET count = count + 1, updated_at = excluded.updated_at
     RETURNING count`,
  )
    .bind(id, scopeKey, windowEnd, now, now)
    .first<{ count: number }>();
  if (!row || row.count > maximum) {
    throw new HttpError(429, "rate_limited", windowEnd);
  }
}

export async function pruneExpiredRateLimits(
  env: Env,
  now: number,
): Promise<void> {
  await env.DB.prepare(
    "DELETE FROM mail_usage_events WHERE event_type = 'rate_limit' AND window_end IS NOT NULL AND window_end <= ?",
  )
    .bind(now)
    .run();
}

export async function readBoundedText(
  stream: ReadableStream<Uint8Array> | null,
  maximumBytes: number,
): Promise<string> {
  if (!stream) throw new HttpError(400, "invalid_request");
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maximumBytes) {
      await reader.cancel();
      throw new HttpError(413 as 400, "invalid_request");
    }
    chunks.push(value);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      Buffer.concat(chunks),
    );
  } catch {
    throw new HttpError(400, "invalid_request");
  }
}

export async function readJsonBody(
  request: Request,
  maximumBytes = 16_384,
): Promise<unknown> {
  const contentType = request.headers
    .get("content-type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();
  if (contentType !== "application/json") {
    throw new HttpError(415 as 400, "invalid_request");
  }
  const text = await readBoundedText(request.body, maximumBytes);
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "invalid_request");
  }
}

export function normalizeOrigin(raw: string, allowLocalHttp = false): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  const localHttp =
    allowLocalHttp &&
    url.protocol === "http:" &&
    (url.hostname === "127.0.0.1" || url.hostname === "localhost");
  if (url.protocol !== "https:" && !localHttp) return null;
  if (
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  ) {
    return null;
  }
  return url.origin;
}

export function parseAllowedOrigins(env: Env): Set<string> {
  const allowLocal = env.ENVIRONMENT === "development";
  const result = new Set<string>();
  const rawList = [env.ALLOWED_ORIGINS, env.WEB_ORIGIN].filter(
    (v): v is string => typeof v === "string" && v.trim().length > 0,
  );
  for (const entry of rawList) {
    for (const part of entry.split(",")) {
      const normalized = normalizeOrigin(part, allowLocal);
      if (normalized) result.add(normalized);
    }
  }
  return result;
}

export function resolveCorsOrigin(request: Request, env: Env): string | null {
  const origin = request.headers.get("origin");
  if (!origin) return null;
  const allowLocal = env.ENVIRONMENT === "development";
  const normalized = normalizeOrigin(origin, allowLocal);
  if (!normalized) return null;
  return parseAllowedOrigins(env).has(normalized) ? normalized : null;
}

export function webOrigin(env: Env): string {
  const allowLocal = env.ENVIRONMENT === "development";
  const candidate = normalizeOrigin(env.WEB_ORIGIN ?? env.API_ORIGIN, allowLocal);
  if (!candidate) throw new HttpError(503, "unavailable");
  return candidate;
}

export function clientIp(request: Request): string {
  return request.headers.get("cf-connecting-ip")?.trim() || "local";
}
