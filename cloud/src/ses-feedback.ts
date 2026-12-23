import { X509Certificate, verify } from "node:crypto";
import { z } from "zod";
import { suppressEmails } from "./email-suppression";
import { HttpError } from "./mail-errors";
import { readBoundedText } from "./security";
import type { Env } from "./types";

export const SES_FEEDBACK_PATH = "/webhooks/aws-ses";

const text = z.string().min(1);
const envelopeSchema = z.object({
  Type: z.enum([
    "Notification",
    "SubscriptionConfirmation",
    "UnsubscribeConfirmation",
  ]),
  Message: text.max(60_000),
  MessageId: z.uuid(),
  TopicArn: text.max(512),
  Timestamp: z.iso.datetime({ offset: true }),
  SignatureVersion: z.enum(["1", "2"]),
  Signature: text.max(2048).regex(/^[A-Za-z0-9+/]+={0,2}$/),
  SigningCertURL: text.max(1024),
  Subject: z.string().max(1024).optional(),
  SubscribeURL: text.max(8192).optional(),
  Token: text.max(8192).optional(),
});
const emailSchema = z.string().trim().toLowerCase().max(320).pipe(z.email());
const recipientSchema = z.object({ emailAddress: emailSchema });
const feedbackSchema = z.object({
  notificationType: text.optional(),
  eventType: text.optional(),
  mail: z.object({
    source: emailSchema,
    messageId: text.max(512).optional(),
    sendingAccountId: z.string().regex(/^\d{12}$/),
    destination: z.array(emailSchema).min(1).max(50),
    tags: z
      .object({
        "ses:configuration-set": z.array(text.max(64)).max(4).optional(),
      })
      .optional(),
  }),
  bounce: z
    .object({
      feedbackId: text.max(512),
      timestamp: z.iso.datetime({ offset: true }),
      bouncedRecipients: z.array(recipientSchema).min(1).max(50),
    })
    .optional(),
  complaint: z
    .object({
      feedbackId: text.max(512),
      timestamp: z.iso.datetime({ offset: true }),
      complainedRecipients: z.array(recipientSchema).min(1).max(50),
    })
    .optional(),
});

const certificates = new Map<
  string,
  { certificate: X509Certificate; until: number }
>();

function snsUrl(raw: string, region: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new HttpError(403, "unauthorized");
  }
  if (
    url.protocol !== "https:" ||
    url.hostname !== `sns.${region}.amazonaws.com` ||
    url.port ||
    url.username ||
    url.password ||
    url.hash
  ) {
    throw new HttpError(403, "unauthorized");
  }
  return url;
}

/**
 * Verifies AWS SNS signatures (with strict sns.<region>.amazonaws.com cert URL
 * allowlist) and records permanent bounce/complaint suppressions.
 */
export async function receiveSesFeedback(
  request: Request,
  env: Env,
  now = Date.now(),
): Promise<void> {
  const topic = env.SES_FEEDBACK_TOPIC_ARN;
  const configured = topic?.match(
    /^arn:aws:sns:([a-z0-9-]+):(\d{12}):([A-Za-z0-9_-]+)$/,
  );
  if (!configured || configured[1] !== env.AWS_REGION || !env.SES_FROM_ADDRESS) {
    throw new HttpError(503, "unavailable");
  }
  const [region, account] = [configured[1], configured[2]];
  const contentType = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (contentType !== "text/plain" && contentType !== "application/json") {
    throw new HttpError(415 as 400, "invalid_request");
  }
  let rawEnvelope: unknown;
  try {
    rawEnvelope = JSON.parse(await readBoundedText(request.body, 65_536));
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "invalid_request");
  }
  const parsed = envelopeSchema.safeParse(rawEnvelope);
  if (!parsed.success) throw new HttpError(400, "invalid_request");
  const message = parsed.data;
  const timestamp = Date.parse(message.Timestamp);
  if (message.TopicArn !== topic || timestamp > now + 300_000) {
    throw new HttpError(403, "unauthorized");
  }

  const certUrl = snsUrl(message.SigningCertURL, region);
  if (
    certUrl.search ||
    !/^\/SimpleNotificationService-[A-Za-z0-9_-]{1,128}\.pem$/.test(
      certUrl.pathname,
    )
  ) {
    throw new HttpError(403, "unauthorized");
  }

  let certificate = certificates.get(certUrl.href);
  if (!certificate || certificate.until <= now) {
    const response = await fetch(certUrl, {
      redirect: "manual",
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new HttpError(503, "unavailable");
    }
    let x509: X509Certificate;
    try {
      x509 = new X509Certificate(await readBoundedText(response.body, 16_384));
    } catch {
      throw new HttpError(403, "unauthorized");
    }
    certificate = {
      certificate: x509,
      until: Math.min(now + 3_600_000, Date.parse(x509.validTo)),
    };
    if (certificates.size >= 8) {
      certificates.delete(certificates.keys().next().value!);
    }
    certificates.set(certUrl.href, certificate);
  }

  const x509 = certificate.certificate;
  if (
    Date.parse(x509.validFrom) > timestamp ||
    Date.parse(x509.validTo) < now ||
    x509.publicKey.asymmetricKeyType !== "rsa"
  ) {
    throw new HttpError(403, "unauthorized");
  }

  const fields: Array<keyof typeof message> =
    message.Type === "Notification"
      ? [
          "Message",
          "MessageId",
          ...(message.Subject === undefined ? [] : (["Subject"] as const)),
          "Timestamp",
          "TopicArn",
          "Type",
        ]
      : [
          "Message",
          "MessageId",
          "SubscribeURL",
          "Timestamp",
          "Token",
          "TopicArn",
          "Type",
        ];
  const canonical = fields
    .map((field) => {
      const value = message[field];
      if (value === undefined) throw new HttpError(400, "invalid_request");
      return `${field}\n${value}\n`;
    })
    .join("");

  if (
    !verify(
      message.SignatureVersion === "2" ? "RSA-SHA256" : "RSA-SHA1",
      Buffer.from(canonical),
      x509.publicKey,
      Buffer.from(message.Signature, "base64"),
    )
  ) {
    throw new HttpError(403, "unauthorized");
  }

  if (message.Type === "SubscriptionConfirmation") {
    const supplied = snsUrl(message.SubscribeURL ?? "", region);
    if (
      supplied.pathname !== "/" ||
      supplied.searchParams.get("Action") !== "ConfirmSubscription" ||
      supplied.searchParams.get("TopicArn") !== topic ||
      supplied.searchParams.get("Token") !== message.Token
    ) {
      throw new HttpError(403, "unauthorized");
    }
    const confirm = new URL(`https://sns.${region}.amazonaws.com/`);
    confirm.search = new URLSearchParams({
      Action: "ConfirmSubscription",
      Version: "2010-03-31",
      TopicArn: topic!,
      Token: message.Token!,
    }).toString();
    const response = await fetch(confirm, {
      redirect: "manual",
      signal: AbortSignal.timeout(8_000),
    });
    await response.body?.cancel();
    if (!response.ok) throw new HttpError(503, "unavailable");
    return;
  }

  if (message.Type !== "Notification") return;

  let rawFeedback: unknown;
  try {
    rawFeedback = JSON.parse(message.Message);
  } catch {
    throw new HttpError(400, "invalid_request");
  }
  const parsedFeedback = feedbackSchema.safeParse(rawFeedback);
  if (!parsedFeedback.success) throw new HttpError(400, "invalid_request");
  const feedback = parsedFeedback.data;

  const kind = feedback.eventType ?? feedback.notificationType;
  if (
    !kind ||
    (feedback.eventType &&
      feedback.notificationType &&
      feedback.eventType !== feedback.notificationType)
  ) {
    throw new HttpError(400, "invalid_request");
  }
  if (
    feedback.mail.sendingAccountId !== account ||
    feedback.mail.source !== env.SES_FROM_ADDRESS.trim().toLowerCase()
  ) {
    throw new HttpError(403, "unauthorized");
  }
  if (env.ENVIRONMENT === "production" && !env.SES_CONFIGURATION_SET) {
    throw new HttpError(503, "unavailable");
  }

  const sets = feedback.mail.tags?.["ses:configuration-set"];
  if (env.SES_CONFIGURATION_SET) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(env.SES_CONFIGURATION_SET)) {
      throw new HttpError(503, "unavailable");
    }
    if (
      !feedback.eventType ||
      sets?.length !== 1 ||
      sets[0] !== env.SES_CONFIGURATION_SET
    ) {
      throw new HttpError(403, "unauthorized");
    }
  } else if (feedback.eventType || sets) {
    throw new HttpError(403, "unauthorized");
  }

  const bounce = kind === "Bounce" ? feedback.bounce : undefined;
  const complaint = kind === "Complaint" ? feedback.complaint : undefined;
  if (!bounce && !complaint) {
    if (kind === "Bounce" || kind === "Complaint") {
      throw new HttpError(400, "invalid_request");
    }
    return;
  }

  const event = (bounce ?? complaint)!;
  const recipients = bounce
    ? bounce.bouncedRecipients
    : complaint!.complainedRecipients;
  const destination = new Set(feedback.mail.destination);
  if (
    recipients.some(({ emailAddress }) => !destination.has(emailAddress)) ||
    Date.parse(event.timestamp) > now + 300_000
  ) {
    throw new HttpError(400, "invalid_request");
  }

  await suppressEmails(
    env,
    recipients.map(({ emailAddress }) => emailAddress),
    bounce ? "bounce" : "complaint",
    event.feedbackId,
    Date.parse(event.timestamp),
  );
}
