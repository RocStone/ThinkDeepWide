-- Tier A optional release & security email subscription schema.
-- Strictly 4 tables: no accounts, devices, sessions, orders, or payments.

CREATE TABLE release_subscriptions (
  email TEXT PRIMARY KEY,
  locale TEXT NOT NULL CHECK (locale IN ('zh', 'en')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'subscribed', 'unsubscribed')),
  consent_version TEXT NOT NULL,
  pending_locale TEXT CHECK (pending_locale IN ('zh', 'en')),
  confirm_token_hash TEXT UNIQUE,
  confirm_expires_at INTEGER,
  confirm_delivery_status TEXT CHECK (confirm_delivery_status IN ('pending', 'sent', 'uncertain', 'rejected')),
  unsubscribe_hash TEXT NOT NULL UNIQUE,
  requested_at INTEGER NOT NULL,
  confirmed_at INTEGER,
  unsubscribed_at INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE INDEX idx_release_subscriptions_status
  ON release_subscriptions (status, email);

CREATE TABLE email_suppressions (
  email TEXT PRIMARY KEY,
  reason TEXT NOT NULL CHECK (reason IN ('bounce', 'complaint')),
  first_reported_at INTEGER NOT NULL,
  last_reported_at INTEGER NOT NULL,
  feedback_id TEXT NOT NULL
);

CREATE TABLE mail_usage_events (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL CHECK (event_type IN ('rate_limit', 'rate_slot', 'mail_dispatch', 'capacity_sample', 'capacity_alert')),
  scope_key TEXT NOT NULL,
  window_end INTEGER,
  count INTEGER NOT NULL DEFAULT 0,
  status TEXT,
  payload_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX idx_mail_usage_events_type_scope
  ON mail_usage_events (event_type, scope_key, status);

CREATE INDEX idx_mail_usage_events_window_end
  ON mail_usage_events (window_end)
  WHERE window_end IS NOT NULL;

CREATE TABLE release_notice_deliveries (
  campaign_id TEXT NOT NULL,
  record_key TEXT NOT NULL,
  record_type TEXT NOT NULL CHECK (record_type IN ('campaign', 'recipient')),
  status TEXT NOT NULL,
  recipient_email TEXT,
  locale TEXT CHECK (locale IN ('zh', 'en')),
  attempts INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT,
  lease_token TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  retry_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (campaign_id, record_key)
);

CREATE INDEX idx_release_notice_deliveries_queue
  ON release_notice_deliveries (campaign_id, record_type, status, attempts, record_key);
