-- "Fixes a mistake": a version can say which older version it should be compared against, so a typo
-- fix (v4) compares with the last good version (v2) instead of the broken one (v3). No row means "the
-- version just before", as before. The pointer lives in its own table so handoff_version rows are
-- never updated (their immutability trigger stays as it is); deleting either version removes the row.
CREATE TABLE IF NOT EXISTS handoff_version_compare_base (
  version_id text PRIMARY KEY,
  workspace_id text NOT NULL,
  base_version_id text NOT NULL,
  set_by_user_id text REFERENCES "user" (id) ON DELETE SET NULL,
  set_at text NOT NULL,
  CHECK (version_id <> base_version_id),
  FOREIGN KEY (version_id, workspace_id) REFERENCES handoff_version (id, workspace_id) ON DELETE CASCADE,
  FOREIGN KEY (base_version_id, workspace_id) REFERENCES handoff_version (id, workspace_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS handoff_version_compare_base_base_idx ON handoff_version_compare_base (base_version_id);
ALTER TABLE handoff_version_compare_base ENABLE ROW LEVEL SECURITY;

-- Set by the Figma plugin's "Fixes a mistake in the current version" box; finalize resolves the target.
ALTER TABLE capture_session ADD COLUMN IF NOT EXISTS fixes_current_version boolean NOT NULL DEFAULT false;
