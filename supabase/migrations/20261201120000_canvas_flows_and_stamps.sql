-- Flow arrows: "tapping here goes to that screen", drawn between screens on a handoff's canvas and
-- seen by everyone on it. Kept per handoff (screens keep their Figma ids across versions), so an
-- arrow only shows while both its screens exist in the open version.
CREATE TABLE canvas_flow (
  id text PRIMARY KEY,
  handoff_id text NOT NULL REFERENCES handoff (id) ON DELETE CASCADE,
  from_screen_id text NOT NULL,
  to_screen_id text NOT NULL,
  label text NOT NULL DEFAULT '',
  created_by_user_id text REFERENCES "user" (id) ON DELETE SET NULL,
  created_at text NOT NULL
);
CREATE INDEX canvas_flow_handoff_idx ON canvas_flow (handoff_id);
ALTER TABLE canvas_flow ENABLE ROW LEVEL SECURITY;

-- Stamps: one quick verdict per person per screen per version (Approved, Needs work, Question).
CREATE TABLE screen_stamp (
  version_id text NOT NULL REFERENCES handoff_version (id) ON DELETE CASCADE,
  screen_id text NOT NULL,
  user_id text NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  stamp text NOT NULL CHECK (stamp IN ('approved', 'needs_work', 'question')),
  created_at text NOT NULL,
  PRIMARY KEY (version_id, screen_id, user_id)
);
ALTER TABLE screen_stamp ENABLE ROW LEVEL SECURITY;
