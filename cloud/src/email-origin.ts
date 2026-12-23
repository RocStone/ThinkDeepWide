import { z } from "zod";
import { normalizeOrigin } from "./security";
import type { Env } from "./types";

export const localeSchema = z.enum(["zh", "en"]);
export type SubscriptionLocale = z.infer<typeof localeSchema>;

/**
 * Resolves the preferred language from an explicit locale choice or same-origin
 * page path (/zh/ for Chinese, / for English). Never relies on spoofable headers.
 */
export function resolveLocaleFromRequest(
  explicit: SubscriptionLocale | undefined,
  request: Request,
  env: Env,
): SubscriptionLocale {
  if (explicit) return explicit;
  const referer = request.headers.get("referer");
  if (referer) {
    try {
      const refUrl = new URL(referer);
      const allowed = normalizeOrigin(
        env.WEB_ORIGIN ?? env.API_ORIGIN,
        env.ENVIRONMENT === "development",
      );
      if (allowed && refUrl.origin === allowed) {
        if (refUrl.pathname === "/zh" || refUrl.pathname.startsWith("/zh/")) {
          return "zh";
        }
      }
    } catch {
      // Ignore malformed Referer headers and fall back to English.
    }
  }
  return "en";
}

export function subscriptionPagePrefix(locale: SubscriptionLocale): string {
  return locale === "zh" ? "/zh/" : "/";
}
