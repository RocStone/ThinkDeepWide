import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sign } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Miniflare } from "miniflare";
import { SES_FEEDBACK_PATH, receiveSesFeedback } from "../src/ses-feedback";
import type { Env } from "../src/types";
import { TEST_API_ORIGIN, TEST_PEPPER, applyCloudMigrations } from "./helpers";

const TOPIC_ARN = "arn:aws:sns:ap-southeast-1:123456789012:tdw-test-feedback";
const CERT_URL =
  "https://sns.ap-southeast-1.amazonaws.com/SimpleNotificationService-testcert001.pem";

function generateTestSnsCert() {
  const dir = mkdtempSync(join(tmpdir(), "tdw-sns-cert-"));
  try {
    const keyPath = join(dir, "key.pem");
    const certPath = join(dir, "cert.pem");
    execFileSync("openssl", [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      keyPath,
      "-out",
      certPath,
      "-days",
      "2",
      "-subj",
      "/CN=sns-test.invalid",
    ], { stdio: "ignore" });
    return {
      privateKeyPem: readFileSync(keyPath, "utf8"),
      certPem: readFileSync(certPath, "utf8"),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function signSnsEnvelope(
  privateKeyPem: string,
  fields: {
    Type: "Notification" | "SubscriptionConfirmation";
    Message: string;
    MessageId: string;
    Timestamp: string;
    TopicArn: string;
    SubscribeURL?: string;
    Token?: string;
  },
) {
  const keys =
    fields.Type === "Notification"
      ? (["Message", "MessageId", "Timestamp", "TopicArn", "Type"] as const)
      : ([
          "Message",
          "MessageId",
          "SubscribeURL",
          "Timestamp",
          "Token",
          "TopicArn",
          "Type",
        ] as const);
  const canonical = keys.map((k) => `${k}\n${fields[k]}\n`).join("");
  const signature = sign("RSA-SHA256", Buffer.from(canonical), privateKeyPem).toString(
    "base64",
  );
  return {
    ...fields,
    SignatureVersion: "2",
    Signature: signature,
    SigningCertURL: CERT_URL,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

async function makeFeedbackEnv() {
  const mf = new Miniflare({
    modules: true,
    script: "export default { fetch: () => new Response('ok') }",
    compatibilityDate: "2026-06-11",
    d1Databases: { DB: "feedback-test-db" },
  });
  const db = await mf.getD1Database("DB");
  await applyCloudMigrations(db);
  const env: Env = {
    DB: db,
    ENVIRONMENT: "production",
    API_ORIGIN: TEST_API_ORIGIN,
    EMAIL_MODE: "ses",
    TOKEN_PEPPER: TEST_PEPPER,
    AWS_REGION: "ap-southeast-1",
    SES_FROM_ADDRESS: "releases@example.com",
    SES_CONFIGURATION_SET: "tdw-release-events",
    SES_FEEDBACK_TOPIC_ARN: TOPIC_ARN,
  };
  return { mf, db, env };
}

describe("AWS SNS bounce & complaint feedback webhook (/webhooks/aws-ses)", () => {
  it("verifies signatures, suppresses bounces/complaints permanently, and never downgrades complaints", async () => {
    const { privateKeyPem, certPem } = generateTestSnsCert();
    const { mf, db, env } = await makeFeedbackEnv();
    try {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (href === CERT_URL) return new Response(certPem, { status: 200 });
        return new Response("ok", { status: 200 });
      });

      const now = Date.now();
      const iso = new Date(now).toISOString();

      // 1. Bounce event suppresses reader@example.com as bounce.
      const bounceMessage = JSON.stringify({
        eventType: "Bounce",
        mail: {
          source: "releases@example.com",
          sendingAccountId: "123456789012",
          destination: ["reader@example.com"],
          tags: { "ses:configuration-set": ["tdw-release-events"] },
        },
        bounce: {
          feedbackId: "fb-bounce-1",
          timestamp: iso,
          bouncedRecipients: [{ emailAddress: "reader@example.com" }],
        },
      });
      const bounceReq = new Request(`${TEST_API_ORIGIN}${SES_FEEDBACK_PATH}`, {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: JSON.stringify(
          signSnsEnvelope(privateKeyPem, {
            Type: "Notification",
            Message: bounceMessage,
            MessageId: "11111111-1111-4111-8111-111111111111",
            Timestamp: iso,
            TopicArn: TOPIC_ARN,
          }),
        ),
      });
      await receiveSesFeedback(bounceReq, env, now);

      let row = await db
        .prepare("SELECT reason, feedback_id FROM email_suppressions WHERE email = ?")
        .bind("reader@example.com")
        .first<{ reason: string; feedback_id: string }>();
      expect(row).toEqual({ reason: "bounce", feedback_id: "fb-bounce-1" });

      // 2. Complaint upgrades bounce -> complaint.
      const complaintMessage = JSON.stringify({
        eventType: "Complaint",
        mail: {
          source: "releases@example.com",
          sendingAccountId: "123456789012",
          destination: ["reader@example.com"],
          tags: { "ses:configuration-set": ["tdw-release-events"] },
        },
        complaint: {
          feedbackId: "fb-complaint-1",
          timestamp: new Date(now + 1000).toISOString(),
          complainedRecipients: [{ emailAddress: "reader@example.com" }],
        },
      });
      await receiveSesFeedback(
        new Request(`${TEST_API_ORIGIN}${SES_FEEDBACK_PATH}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(
            signSnsEnvelope(privateKeyPem, {
              Type: "Notification",
              Message: complaintMessage,
              MessageId: "22222222-2222-4222-8222-222222222222",
              Timestamp: new Date(now + 1000).toISOString(),
              TopicArn: TOPIC_ARN,
            }),
          ),
        }),
        env,
        now + 1000,
      );

      // 3. Subsequent late bounce must NEVER downgrade complaint back to bounce.
      const laterBounce = JSON.stringify({
        eventType: "Bounce",
        mail: {
          source: "releases@example.com",
          sendingAccountId: "123456789012",
          destination: ["reader@example.com"],
          tags: { "ses:configuration-set": ["tdw-release-events"] },
        },
        bounce: {
          feedbackId: "fb-bounce-2",
          timestamp: new Date(now + 2000).toISOString(),
          bouncedRecipients: [{ emailAddress: "reader@example.com" }],
        },
      });
      await receiveSesFeedback(
        new Request(`${TEST_API_ORIGIN}${SES_FEEDBACK_PATH}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(
            signSnsEnvelope(privateKeyPem, {
              Type: "Notification",
              Message: laterBounce,
              MessageId: "33333333-3333-4333-8333-333333333333",
              Timestamp: new Date(now + 2000).toISOString(),
              TopicArn: TOPIC_ARN,
            }),
          ),
        }),
        env,
        now + 2000,
      );

      row = await db
        .prepare("SELECT reason, feedback_id FROM email_suppressions WHERE email = ?")
        .bind("reader@example.com")
        .first<{ reason: string; feedback_id: string }>();
      expect(row).toEqual({ reason: "complaint", feedback_id: "fb-bounce-2" });

      // 4. Rejects spoofed cert URL outside sns.<region>.amazonaws.com.
      const spoofed = new Request(`${TEST_API_ORIGIN}${SES_FEEDBACK_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...signSnsEnvelope(privateKeyPem, {
            Type: "Notification",
            Message: bounceMessage,
            MessageId: "44444444-4444-4444-8444-444444444444",
            Timestamp: iso,
            TopicArn: TOPIC_ARN,
          }),
          SigningCertURL: "https://evil.example.com/SimpleNotificationService-x.pem",
        }),
      });
      await expect(receiveSesFeedback(spoofed, env, now)).rejects.toMatchObject({
        status: 403,
      });

      // 5. Rejects SubscriptionConfirmation with untrusted SubscribeURL.
      const badConfirm = new Request(`${TEST_API_ORIGIN}${SES_FEEDBACK_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          signSnsEnvelope(privateKeyPem, {
            Type: "SubscriptionConfirmation",
            Message: "confirm",
            MessageId: "55555555-5555-4555-8555-555555555555",
            Timestamp: iso,
            TopicArn: TOPIC_ARN,
            Token: "tok-123",
            SubscribeURL: "https://evil.example.com/?Action=ConfirmSubscription",
          }),
        ),
      });
      await expect(receiveSesFeedback(badConfirm, env, now)).rejects.toMatchObject({
        status: 403,
      });
    } finally {
      await mf.dispose();
    }
  });
});
