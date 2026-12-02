-- Figma plugin sign-in. The plugin can't receive an OAuth redirect, so it starts a connect request,
-- opens /plugin/connect in the browser, and polls with a secret only it holds. Once the person clicks
-- Allow there, the next poll claims the request (once) and gets a plugin token. Only hashes are stored.
CREATE TABLE figma_plugin_connect_request (
  id text PRIMARY KEY,
  poll_secret_hash text NOT NULL UNIQUE,
  code text NOT NULL,
  approved_by_user_id text REFERENCES "user" (id) ON DELETE CASCADE,
  approved_at text,
  denied_at text,
  claimed_at text,
  expires_at text NOT NULL,
  created_at text NOT NULL
);
CREATE INDEX figma_plugin_connect_request_expires_idx ON figma_plugin_connect_request (expires_at);
ALTER TABLE figma_plugin_connect_request ENABLE ROW LEVEL SECURITY;

-- One row per signed-in copy of the plugin. It acts as its person with their current workspace roles,
-- stays valid while it's used (expires_at moves forward on use), and stops at once when revoked.
CREATE TABLE figma_plugin_connection (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  created_at text NOT NULL,
  last_used_at text,
  expires_at text NOT NULL,
  revoked_at text
);
CREATE INDEX figma_plugin_connection_user_idx ON figma_plugin_connection (user_id, created_at DESC);
ALTER TABLE figma_plugin_connection ENABLE ROW LEVEL SECURITY;
