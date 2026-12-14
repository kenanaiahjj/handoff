-- Motion clips: a short screen recording and/or a link to a coded prototype, attached to a screen
-- (or one element on it) of a handoff. Kept per handoff + screen id like canvas_flow, since screens
-- keep their Figma ids across versions. Two version stamps say which versions show a clip: it shows
-- on version V when it was added in V or earlier and was not removed in V or earlier.
--
-- The stamps don't cascade on their own: deleting a version moves them first (see
-- deleteHandoffVersionInDatabase), so a forgotten code path fails loudly instead of dropping clips.
CREATE TABLE motion_clip (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  handoff_id text NOT NULL,
  screen_id text NOT NULL,
  node_id text,
  title text NOT NULL DEFAULT '' CHECK (length(title) <= 120),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 2000),
  prototype_url text CHECK (prototype_url IS NULL OR prototype_url ~ '^https?://'),
  object_key text UNIQUE CHECK (object_key IS NULL OR object_key ~ '^[a-f0-9]{48}$'),
  poster_object_key text UNIQUE CHECK (poster_object_key IS NULL OR poster_object_key ~ '^[a-f0-9]{48}$'),
  content_type text CHECK (content_type IN ('video/mp4', 'video/webm', 'video/quicktime', 'image/gif')),
  size_bytes bigint CHECK (size_bytes > 0 AND size_bytes <= 100000000),
  sha256 text CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  width integer CHECK (width IS NULL OR width > 0),
  height integer CHECK (height IS NULL OR height > 0),
  duration_ms integer CHECK (duration_ms IS NULL OR (duration_ms >= 0 AND duration_ms <= 120000)),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready')),
  added_in_version_id text NOT NULL REFERENCES handoff_version (id) ON DELETE RESTRICT,
  removed_in_version_id text REFERENCES handoff_version (id) ON DELETE SET NULL,
  created_by_user_id text REFERENCES "user" (id) ON DELETE SET NULL,
  created_at text NOT NULL,
  expires_at text,
  CHECK (object_key IS NOT NULL OR prototype_url IS NOT NULL),
  FOREIGN KEY (handoff_id, workspace_id) REFERENCES handoff (id, workspace_id) ON DELETE CASCADE
);
CREATE INDEX motion_clip_handoff_idx ON motion_clip (handoff_id, screen_id);
CREATE INDEX motion_clip_pending_idx ON motion_clip (expires_at) WHERE status = 'pending';
CREATE INDEX motion_clip_added_in_idx ON motion_clip (added_in_version_id);
CREATE INDEX motion_clip_removed_in_idx ON motion_clip (removed_in_version_id);
ALTER TABLE motion_clip ENABLE ROW LEVEL SECURITY;

-- The browser uploads recordings straight to Storage, so the bucket has to accept their types.
UPDATE storage.buckets
SET allowed_mime_types = ARRAY(
  SELECT DISTINCT unnest(COALESCE(allowed_mime_types, ARRAY[]::text[])
    || ARRAY['video/mp4', 'video/webm', 'video/quicktime', 'image/gif']::text[])
  ORDER BY 1
)
WHERE id = 'handoff-assets' AND allowed_mime_types IS NOT NULL;
