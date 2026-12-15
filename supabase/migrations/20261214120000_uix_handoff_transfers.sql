-- UIX sends a single bundle after a person approves the destination in the Handoff browser.
-- Only the short-lived poll secret hash is stored; UIX never receives a reusable account token.
CREATE TABLE uix_transfer_request (
  id text PRIMARY KEY,
  poll_secret_hash text NOT NULL UNIQUE,
  code text NOT NULL,
  source_project_name text NOT NULL,
  screen_count integer NOT NULL CHECK (screen_count > 0 AND screen_count <= 2000),
  file_name text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  preferred_workspace_id text,
  preferred_project_id text,
  preferred_handoff_id text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'authorizing', 'approved', 'denied', 'complete')),
  approved_by_user_id text REFERENCES "user" (id) ON DELETE CASCADE,
  workspace_id text,
  project_id text,
  handoff_id text,
  handoff_name text,
  version_label text,
  release_note text,
  upload_id text REFERENCES package_import_upload (id) ON DELETE SET NULL,
  approved_at text,
  denied_at text,
  completed_at text,
  result_handoff_id text,
  result_version_id text,
  expires_at text NOT NULL,
  created_at text NOT NULL
);
CREATE INDEX uix_transfer_request_expires_idx ON uix_transfer_request (expires_at);
CREATE INDEX uix_transfer_request_user_idx ON uix_transfer_request (approved_by_user_id, created_at DESC);
ALTER TABLE uix_transfer_request ENABLE ROW LEVEL SECURITY;
