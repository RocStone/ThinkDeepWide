import { assertEmailAllowed } from "./email-suppression";
import { HttpError, MailDeliveryError } from "./mail-errors";
import {
  assertQuotaOpen,
  assertSesConfigured,
  buildUnsubscribeHeaders,
  sendSesMail,
  type SendMailOptions,
} from "./ses-mail";
import type { Env } from "./types";

export { MailDeliveryError } from "./mail-errors";
export type { SendMailOptions } from "./ses-mail";

export function assertMailConfigured(env: Env): void {
  if (
    env.EMAIL_MODE === "test" &&
    env.ENVIRONMENT === "development" &&
    env.TEST_MAILER
  ) {
    return;
  }
  if (env.EMAIL_MODE === "ses") return assertSesConfigured(env);
  throw new HttpError(503, "unavailable");
}

export async function sendMail(
  env: Env,
  email: string,
  subject: string,
  text: string,
  options: SendMailOptions = {},
): Promise<void> {
  assertMailConfigured(env);
  await assertQuotaOpen(env, Date.now(), options.kind ?? "subscription");
  await assertEmailAllowed(env, email);
  if (env.EMAIL_MODE === "ses") {
    return sendSesMail(env, email, subject, text, options);
  }
  const headers = buildUnsubscribeHeaders(options);
  const content = {
    FromEmailAddress: env.SES_FROM_ADDRESS ?? "releases@example.com",
    Destination: { ToAddresses: [email.trim().toLowerCase()] },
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
  };
  try {
    const response = await env.TEST_MAILER!.fetch("https://mail.test/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(content),
    });
    const ok = response.ok;
    await response.body?.cancel();
    if (!ok) throw new MailDeliveryError("rejected");
  } catch (error) {
    if (error instanceof MailDeliveryError) throw error;
    throw new MailDeliveryError("uncertain");
  }
}
