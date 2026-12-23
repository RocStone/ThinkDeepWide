export interface Env {
  DB: D1Database;
  ENVIRONMENT: "development" | "staging" | "production";
  API_ORIGIN: string;
  WEB_ORIGIN?: string;
  /** Comma-separated exact HTTPS origins (or localhost/127.0.0.1 in development). */
  ALLOWED_ORIGINS?: string;
  EMAIL_MODE: "disabled" | "ses" | "test";
  TOKEN_PEPPER?: string;
  MAIL_ALERT_EMAIL?: string;
  /** Optional JSON array of allowed recipient emails (required in staging). */
  MAIL_ALLOWED_RECIPIENTS?: string;
  AWS_REGION?: string;
  AWS_ACCESS_KEY_ID?: string;
  AWS_SECRET_ACCESS_KEY?: string;
  AWS_SESSION_TOKEN?: string;
  SES_FROM_ADDRESS?: string;
  /** Required in production so SES routes bounce/complaint events to SNS. */
  SES_CONFIGURATION_SET?: string;
  SES_FEEDBACK_TOPIC_ARN?: string;
  SES_CAPACITY_MONITOR?: string;
  SES_DAILY_ALERT_THRESHOLD?: string;
  SES_SEND_RATE_PER_SECOND?: string;
  /** In-memory mail adapter service binding for zero-credential local tests. */
  TEST_MAILER?: Fetcher;
}
