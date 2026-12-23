import { describe, expect, it } from "vitest";
import {
  TEST_API_ORIGIN,
  TEST_WEB_ORIGIN,
  createCloudTestEnv,
  extractTokenFromMail,
} from "./helpers";
// Import the exact browser subscription client shipped inside website/.
// @ts-expect-error ESM JavaScript module outside cloud/ tsconfig root
import { buildSubscriptionPayload, readSubscriptionHash, submitSubscriptionRequest, submitSubscriptionToken } from "../../website/subscriptions.js";

describe("joint E2E: website/ subscription client <-> cloud/ Worker", () => {
  it("completes signup -> confirm -> duplicate -> unsubscribe -> replay rejected -> bounce-suppressed", async () => {
    const env = await createCloudTestEnv();
    try {
      const workerFetch = async (input: string | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.href;
        const headers: Record<string, string> = {
          ...(init?.headers as Record<string, string> | undefined),
          origin: TEST_WEB_ORIGIN,
        };
        return env.mf.dispatchFetch(url, {
          method: init?.method,
          headers,
          body: init?.body as string | undefined,
        });
      };

      // 1. Website builds and sends subscription request.
      const payload = buildSubscriptionPayload({
        email: "Joint.Reader@Example.com",
        locale: "zh",
        consent: true,
      });
      expect(payload).toEqual({
        email: "joint.reader@example.com",
        locale: "zh",
        consent: true,
        website: "",
      });

      const sub = await submitSubscriptionRequest(
        workerFetch,
        TEST_API_ORIGIN,
        payload,
      );
      expect(sub.response.status).toBe(200);
      expect(sub.response.headers.get("access-control-allow-origin")).toBe(
        TEST_WEB_ORIGIN,
      );
      expect(sub.result).toEqual({ status: "check_email" });
      expect(env.sentEmails).toHaveLength(1);

      // 2. Parse the exact hash link emitted by cloud/ using website/'s hash parser.
      const confirmToken = extractTokenFromMail(env.sentEmails[0], "confirm");
      const parsedConfirm = readSubscriptionHash(`#subscribe-confirm=${confirmToken}`);
      expect(parsedConfirm).toEqual({ kind: "confirm", token: confirmToken });

      // 3. Website confirms subscription.
      const confirmed = await submitSubscriptionToken(
        workerFetch,
        TEST_API_ORIGIN,
        parsedConfirm.kind,
        parsedConfirm.token,
      );
      expect(confirmed.response.status).toBe(200);
      expect(confirmed.result).toEqual({ status: "subscribed" });

      // 4. Immediate duplicate hits 429 cooldown (no enumeration oracle); after cooldown expires, stays neutral.
      const cooldownDuplicate = await submitSubscriptionRequest(
        workerFetch,
        TEST_API_ORIGIN,
        payload,
      );
      expect(cooldownDuplicate.response.status).toBe(429);
      expect(env.sentEmails).toHaveLength(1);

      await env.db
        .prepare("DELETE FROM mail_usage_events WHERE event_type = 'rate_limit'")
        .run();
      const duplicate = await submitSubscriptionRequest(
        workerFetch,
        TEST_API_ORIGIN,
        payload,
      );
      expect(duplicate.response.status).toBe(200);
      expect(duplicate.result).toEqual({ status: "check_email" });
      expect(env.sentEmails).toHaveLength(1);

      // 5. Parse unsubscribe hash link and unsubscribe via website/ client.
      const stopToken = extractTokenFromMail(env.sentEmails[0], "unsubscribe");
      const parsedStop = readSubscriptionHash(`#subscribe-unsubscribe=${stopToken}`);
      expect(parsedStop).toEqual({ kind: "unsubscribe", token: stopToken });

      const unsub = await submitSubscriptionToken(
        workerFetch,
        TEST_API_ORIGIN,
        parsedStop.kind,
        parsedStop.token,
      );
      expect(unsub.response.status).toBe(200);
      expect(unsub.result).toEqual({ status: "unsubscribed" });

      // 6. Confirm token cannot be replayed after unsubscribe.
      const replayConfirm = await submitSubscriptionToken(
        workerFetch,
        TEST_API_ORIGIN,
        "confirm",
        confirmToken,
      );
      expect(replayConfirm.response.status).toBe(410);

      // 7. Suppressed email stays silent on re-subscribe after cooldown expires.
      await env.db
        .prepare("DELETE FROM mail_usage_events WHERE event_type = 'rate_limit'")
        .run();
      await env.db
        .prepare(
          "INSERT INTO email_suppressions(email, reason, first_reported_at, last_reported_at, feedback_id) VALUES (?, 'complaint', 1, 1, 'fb-joint')",
        )
        .bind("joint.reader@example.com")
        .run();
      const postSuppression = await submitSubscriptionRequest(
        workerFetch,
        TEST_API_ORIGIN,
        payload,
      );
      expect(postSuppression.response.status).toBe(200);
      expect(postSuppression.result).toEqual({ status: "check_email" });
      expect(env.sentEmails).toHaveLength(1);
    } finally {
      await env.dispose();
    }
  });
});
