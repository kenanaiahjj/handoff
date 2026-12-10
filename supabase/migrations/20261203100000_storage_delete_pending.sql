-- Storage files that should be gone but whose delete failed (after a handoff, version or project was
-- deleted, or a publish was rolled back). The daily cleanup cron retries them; a row is removed once
-- the file is deleted or something refers to it again.
CREATE TABLE storage_delete_pending (
  object_key text PRIMARY KEY CHECK (object_key ~ '^[a-f0-9]{48}$'),
  first_failed_at text NOT NULL,
  last_attempt_at text NOT NULL,
  attempts integer NOT NULL DEFAULT 1 CHECK (attempts > 0),
  last_error text NOT NULL DEFAULT ''
);
CREATE INDEX storage_delete_pending_last_attempt_idx ON storage_delete_pending (last_attempt_at);
ALTER TABLE storage_delete_pending ENABLE ROW LEVEL SECURITY;
