-- Preferences: how Asbir behaves for one person (inspector units, canvas panels on open, home view,
-- motion, date style), saved on the account so they follow the person across browsers and devices.
-- One JSON column, so a new preference needs no migration. Only non-default values are stored; a
-- missing key means the default. Validation lives in the app (apps/web/src/lib/user-preferences.ts).
-- Slack notifications stay in notification_preference: other services read it by email.
CREATE TABLE IF NOT EXISTS user_preference (
  user_id text PRIMARY KEY REFERENCES "user" (id) ON DELETE CASCADE,
  prefs jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at text NOT NULL
);
ALTER TABLE user_preference ENABLE ROW LEVEL SECURITY;
