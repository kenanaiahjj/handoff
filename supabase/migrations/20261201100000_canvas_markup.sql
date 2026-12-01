-- Private canvas markup: each person's own drawings and sticky notes on a handoff's canvas. Only that
-- person ever reads them; kept per handoff so they carry across versions and devices.
CREATE TABLE canvas_markup (
  handoff_id text NOT NULL REFERENCES handoff (id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  data text NOT NULL,
  updated_at text NOT NULL,
  PRIMARY KEY (handoff_id, user_id)
);
ALTER TABLE canvas_markup ENABLE ROW LEVEL SECURITY;
