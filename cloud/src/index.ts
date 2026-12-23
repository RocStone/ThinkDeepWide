import { ZodError } from "zod";
import { resolveLocaleFromRequest } from "./email-origin";
import {
  HttpError,
  clientIp,
  pruneExpiredRateLimits,
  readBoundedText,
  readJsonBody,
  resolveCorsOrigin,
} from "./security";
import { monitorSesCapacity } from "./ses-capacity";
import { SES_FEEDBACK_PATH, receiveSesFeedback } from "./ses-feedback";
import {
  confirmSubscription,
  requestSubscription,
  unsubscribeSubscription,
} from "./subscriptions";
import type { Env } from "./types";

const BASE_HEADERS: Record<string, string> = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

function responseHeaders(
  request: Request,
  env: Env,
  corsEnabled: boolean,
): Record<string, string> {
  if (!corsEnabled) return { ...BASE_HEADERS };
  const allowOrigin = resolveCorsOrigin(request, env);
  if (!allowOrigin) return { ...BASE_HEADERS, vary: "Origin" };
  return {
    ...BASE_HEADERS,
    "access-control-allow-origin": allowOrigin,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "Content-Type, Accept",
    "access-control-max-age": "600",
    vary: "Origin",
  };
}

function jsonResponse(
  body: unknown,
  status: number,
  headers: Record<string, string>,
): Response {
  return Response.json(body, { status, headers });
}

async function readUnsubscribeToken(
  request: Request,
  url: URL,
): Promise<{ token: string }> {
  const queryToken = url.searchParams.get("token");
  const contentType =
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ??
    "";
  // RFC 8058 one-click unsubscribe sends POST application/x-www-form-urlencoded
  // with "List-Unsubscribe=One-Click" and token in the signed query string.
  if (contentType === "application/x-www-form-urlencoded") {
    const body = await readBoundedText(request.body, 2_048);
    const params = new URLSearchParams(body);
    const token = queryToken ?? params.get("token");
    if (!token) throw new HttpError(400, "invalid_request");
    return { token };
  }
  if (!contentType && queryToken) {
    return { token: queryToken };
  }
  const parsed = await readJsonBody(request, 2_048);
  if (parsed && typeof parsed === "object" && "token" in parsed) {
    return parsed as { token: string };
  }
  throw new HttpError(400, "invalid_request");
}

export async function handleRequest(
  request: Request,
  env: Env,
  now = Date.now(),
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const isSubscriptionRoute = path.startsWith("/api/subscriptions");
  const headers = responseHeaders(request, env, isSubscriptionRoute);

  if (request.method === "OPTIONS" && isSubscriptionRoute) {
    const allowOrigin = resolveCorsOrigin(request, env);
    return new Response(null, { status: allowOrigin ? 204 : 403, headers });
  }

  try {
    if (path === "/health") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        throw new HttpError(405 as 400, "invalid_request");
      }
      return jsonResponse({ status: "ok" }, 200, headers);
    }

    if (path === "/api/subscriptions") {
      if (request.method !== "POST") {
        throw new HttpError(405 as 400, "invalid_request");
      }
      const body = await readJsonBody(request, 4_096);
      const fallbackLocale = resolveLocaleFromRequest(undefined, request, env);
      const result = await requestSubscription(
        env,
        body,
        clientIp(request),
        now,
        fallbackLocale,
      );
      return jsonResponse(result, 200, headers);
    }

    if (path === "/api/subscriptions/confirm") {
      if (request.method !== "POST") {
        throw new HttpError(405 as 400, "invalid_request");
      }
      const body = await readJsonBody(request, 2_048);
      const result = await confirmSubscription(env, body, now);
      return jsonResponse(result, 200, headers);
    }

    if (path === "/api/subscriptions/unsubscribe") {
      if (request.method !== "POST") {
        throw new HttpError(405 as 400, "invalid_request");
      }
      const body = await readUnsubscribeToken(request, url);
      const result = await unsubscribeSubscription(env, body, now);
      return jsonResponse(result, 200, headers);
    }

    if (path === SES_FEEDBACK_PATH) {
      if (request.method !== "POST") {
        throw new HttpError(405 as 400, "invalid_request");
      }
      await receiveSesFeedback(request, env, now);
      return jsonResponse({ status: "ok" }, 200, BASE_HEADERS);
    }

    return jsonResponse({ code: "not_found" }, 404, headers);
  } catch (error) {
    if (error instanceof ZodError) {
      return jsonResponse({ code: "invalid_request" }, 400, headers);
    }
    if (error instanceof HttpError) {
      const responseHdrs =
        error.status === 429 && error.retryAt !== null
          ? {
              ...headers,
              "retry-after": String(
                Math.max(1, Math.ceil((error.retryAt - now) / 1000)),
              ),
            }
          : headers;
      return jsonResponse({ code: error.code }, error.status, responseHdrs);
    }
    return jsonResponse({ code: "unavailable" }, 503, headers);
  }
}

export default {
  fetch(request, env) {
    return handleRequest(request, env);
  },
  async scheduled(_controller, env, ctx) {
    const now = Date.now();
    ctx.waitUntil(
      Promise.allSettled([
        monitorSesCapacity(env, now),
        pruneExpiredRateLimits(env, now),
      ]).then(() => undefined),
    );
  },
} satisfies ExportedHandler<Env>;
