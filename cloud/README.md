# ThinkDeepWide Cloud (Optional Release & Security Email Service)

A minimal, self-hostable Cloudflare Workers + D1 + AWS SES service for optional **release and security update email notifications**.

- **Strictly optional**: the open-source ThinkDeepWide desktop app and static website work completely without this service.
- **Zero accounts, zero billing, zero telemetry**: contains only 4 database tables (`release_subscriptions`, `email_suppressions`, `mail_usage_events`, `release_notice_deliveries`).
- **Double Opt-in & RFC 8058**: confirmation tokens are stored only as HMAC-SHA256 digests, expire after 24 hours, and every email carries `List-Unsubscribe` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click`.
- **Bounce/complaint suppression**: AWS SNS webhook (`/webhooks/aws-ses`) verifies certificate URLs and RSA signatures and permanently suppresses bounced or complaining addresses.
- **Rolling 40,000 quota protection**: scheduled observer polls AWS SES `SendQuota` every 5 minutes, alerts once per episode with a 24-hour cooldown, and trips a circuit breaker for outbound subscription/release mail when rolling 24-hour usage hits the threshold.

## Architecture

```mermaid
flowchart LR
  User["Reader Browser (website/)"] -->|"POST /api/subscriptions"| Worker["Cloudflare Worker (cloud/)"]
  Worker --> D1["Cloudflare D1 (4 tables)"]
  Worker -->|"SigV4 SES v2 (ap-southeast-1)"| SES["AWS SES"]
  SES -->|"Bounce / Complaint"| SNS["AWS SNS Topic"]
  SNS -->|"Signed POST /webhooks/aws-ses"| Worker
  Cron["Cron Trigger (*/5 * * * *)"] -->|"Poll SendQuota"| SES
  CLI["release-notice-cli.ts"] -->|"Dry-run / Approve / Send"| D1
```

## HTTP Routes

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Returns `{ "status": "ok" }`. |
| `POST` | `/api/subscriptions` | Requests a double opt-in confirmation email (`{ email, locale, consent: true, website: "" }`). Always responds `{ "status": "check_email" }` to prevent email enumeration. |
| `POST` | `/api/subscriptions/confirm` | Confirms a 43-character token from the confirmation email (`{ token }`). |
| `POST` | `/api/subscriptions/unsubscribe` | Unsubscribes via JSON `{ token }` or RFC 8058 one-click form POST (`?token=...` with `List-Unsubscribe=One-Click`). Immediately invalidates any pending confirmation token. |
| `POST` | `/webhooks/aws-ses` | AWS SNS endpoint verifying `sns.<region>.amazonaws.com` certificates and recording bounce/complaint suppressions. |

## Security Notes

- **Anti-enumeration**: signup, honeypot submissions, duplicate active subscribers, and suppressed addresses all return `{ "status": "check_email" }`. Unsubscribe always returns `{ "status": "unsubscribed" }` for well-formed tokens.
- **Hashed tokens & digests**: confirmation/unsubscribe tokens and rate-limit buckets store HMAC-SHA256 digests keyed with `TOKEN_PEPPER` (minimum 32 random chars).
- **Permanent suppression**: complaints cannot be downgraded by later bounce events.
- **Uncertain delivery protection**: SES v2 dispatches record an idempotency row in `mail_usage_events`; timeouts or 5xx responses enter `unknown` and are never automatically retried.
- **Strict SNS validation**: `SigningCertURL` and `SubscribeURL` must match `https://sns.<AWS_REGION>.amazonaws.com/`, signatures are verified with RSA, and `TopicArn`, `sendingAccountId`, `source`, and `ses:configuration-set` must all match configuration.
- **CORS allowlist**: only origins explicitly listed in `ALLOWED_ORIGINS` (plus `WEB_ORIGIN`) receive CORS headers on `/api/subscriptions*`.

## Zero-Credential Local Testing

All automated tests run locally with Miniflare, D1, an in-memory mailer binding, and synthetic RSA certificates—no AWS or Cloudflare credentials required:

```bash
npm ci
npm run typecheck
npm test
npm run build   # Wrangler dry-run bundle check (does not deploy)
```

## Deploying Your Own Instance

### 1. Configure AWS SES & SNS (`ap-southeast-1`)

1. Verify your sending domain in AWS SES (`ap-southeast-1`) with DKIM and custom MAIL FROM.
2. Create an SES **Configuration Set** that publishes `Bounce` and `Complaint` events to an **SNS Topic** in the same region.
3. Point an HTTPS subscription on that SNS topic to `https://<your-worker-domain>/webhooks/aws-ses`. The Worker automatically confirms valid subscriptions bound to your configured `SES_FEEDBACK_TOPIC_ARN`.
4. Create a least-privilege IAM user allowed only `ses:SendEmail` and `ses:GetAccount` in `ap-southeast-1`.

### 2. Provision Cloudflare D1 and Worker

1. Copy `wrangler.example.jsonc` to `wrangler.jsonc` and fill in your `account_id`, `database_id`, `API_ORIGIN`, `WEB_ORIGIN`, `ALLOWED_ORIGINS`, `SES_FROM_ADDRESS`, `SES_CONFIGURATION_SET`, and `SES_FEEDBACK_TOPIC_ARN`.
2. Create and migrate the D1 database:
   ```bash
   npx wrangler d1 create thinkdeepwide-release-subscriptions
   npx wrangler d1 migrations apply DB --remote --config wrangler.jsonc
   ```
3. Store secrets via Wrangler (never commit `.dev.vars` or secret values):
   ```bash
   npx wrangler secret put TOKEN_PEPPER --config wrangler.jsonc
   npx wrangler secret put AWS_ACCESS_KEY_ID --config wrangler.jsonc
   npx wrangler secret put AWS_SECRET_ACCESS_KEY --config wrangler.jsonc
   npx wrangler secret put MAIL_ALERT_EMAIL --config wrangler.jsonc
   ```
4. Deploy the Worker and build `../website/` with `SUBSCRIPTION_API_ORIGIN="https://<your-worker-domain>"`.

## Release Notice CLI

Preview and run local release notification campaigns without cloud credentials:

```bash
node src/release-notice-cli.ts seed --email reader@example.com --locale en
node src/release-notice-cli.ts dry-run --input campaign.json
node src/release-notice-cli.ts prepare --input campaign.json
node src/release-notice-cli.ts approve --campaign-id <uuid> --content-hash <hash>
node src/release-notice-cli.ts send --campaign-id <uuid> --content-hash <hash> --max-recipients 50
node src/release-notice-cli.ts status --campaign-id <uuid>
```
