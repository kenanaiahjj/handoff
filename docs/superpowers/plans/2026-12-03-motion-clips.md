# Motion clips: recordings and prototype links on screens

**Problem.** Every handoff is static frames. Interactions live in the designer's coded prototypes, so developers and QA can't see how anything moves without asking.

**Goal.** A designer attaches a short screen recording (and/or a link to the coded prototype) to a screen, or to one element on it. Anyone on the canvas sees a ▶ badge on that screen and can play the clip in place, slowed down and stepped frame by frame.

**Out of scope.** Reading Figma prototype reactions, building a click-through player, and recording from inside the app. Each could come later on top of this.

---

## Decisions

| Question | Decision | Why |
|---|---|---|
| Formats | MP4 (H.264), WebM, MOV (H.264), GIF. Max 100 MB, max 2 minutes. | Matches package uploads' 100 MB cap. HEVC MOV won't play in Chrome, so it's caught at upload (see below). |
| Where files live | Supabase Storage through the existing `objectStore`, uploaded straight from the browser with a signed upload URL, like package imports. | Comment images are stored in Postgres as `bytea`. That's wrong for video, and the upload would go through a serverless function's body limit. |
| How clips play | `<video>` pointing at a short-lived signed Storage URL, the same as `createAssetResponse`. | Storage serves byte ranges, so seeking and scrubbing work without a custom streaming route. |
| Tied to what | Per **handoff + screen id**, like `canvas_flow`. Each clip records the version it was added in (`added_in_version_id`) and, when removed, the version it was removed in (`removed_in_version_id`). | Screen ids stay the same across versions, so clips carry forward for free. The version stamps keep old versions showing what they had, and give Compare its "motion added / removed". |
| Which versions show a clip | A clip shows on version V when it was added in V or earlier, and either was never removed or was removed after V (by version `created_at`). It also needs the screen to exist in V. | Published versions stay as they were, and nothing gets copied per version. |
| Where you can add or remove | Only on the handoff's **latest** version (draft or published). | Changing a clip on an old version would rewrite history. |
| Who can add or remove | `requireHandoffAccess(..., { manage: true })`, the same as flow arrows (designers and owners). Everyone with access can watch. | Matches the existing permission. |
| Replacing a clip | Removing the old clip and adding a new one, in one request. | History keeps both. |
| Deleting the file | Never while any version still shows the clip. Deleted with the handoff (see task 1.4). | Old versions must keep playing. |

## Data model

New migration: `supabase/migrations/2026120x_motion_clips.sql`

```sql
CREATE TABLE motion_clip (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  handoff_id text NOT NULL,
  screen_id text NOT NULL,
  node_id text,                                  -- element on the screen; NULL = the whole screen
  title text NOT NULL DEFAULT '' CHECK (length(title) <= 120),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 2000),   -- e.g. "spring 0.4s, overshoot on open"
  prototype_url text CHECK (prototype_url IS NULL OR prototype_url ~ '^https?://'),
  -- the recording (all NULL for a link-only clip)
  object_key text UNIQUE,
  poster_object_key text UNIQUE,
  content_type text CHECK (content_type IN ('video/mp4','video/webm','video/quicktime','image/gif')),
  size_bytes bigint CHECK (size_bytes > 0 AND size_bytes <= 100000000),
  sha256 text CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  width integer, height integer, duration_ms integer,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','ready')),
  added_in_version_id text NOT NULL REFERENCES handoff_version (id) ON DELETE RESTRICT,  -- moved by version deletion, see 1.4
  removed_in_version_id text REFERENCES handoff_version (id) ON DELETE SET NULL,
  created_by_user_id text REFERENCES "user" (id) ON DELETE SET NULL,
  created_at text NOT NULL,
  expires_at text,                               -- for pending uploads never finished
  CHECK (object_key IS NOT NULL OR prototype_url IS NOT NULL),
  FOREIGN KEY (handoff_id, workspace_id) REFERENCES handoff (id, workspace_id) ON DELETE CASCADE
);
CREATE INDEX motion_clip_handoff_idx ON motion_clip (handoff_id, screen_id);
ALTER TABLE motion_clip ENABLE ROW LEVEL SECURITY;
```

Add it to `supabase/schema.test.mjs`.

## API

Under `app/api/workspaces/[workspaceId]/projects/[projectId]/handoffs/[handoffId]/`:

| Route | Does |
|---|---|
| `GET versions/[versionId]/motion` | Clips visible on that version, using the visibility rule above, each with signed `videoUrl` / `posterUrl` (1 h). `Cache-Control: no-store`. |
| `POST motion/uploads` | Intent: `{ screenId, nodeId?, fileName, contentType, sizeBytes, sha256, durationMs, width, height }`. Checks `manage`, the caps, and that the request is against the latest version. Inserts a `pending` row and returns signed upload URLs for the video and the poster. |
| `POST motion/uploads/[clipId]/finalize` | Checks the stored object's size and type (`getObjectInfo`, the way package imports do) and its magic bytes: `ftyp` at offset 4 for MP4/MOV, `1A 45 DF A3` for WebM, `GIF8` for GIF. Sets `ready`. |
| `POST motion` | A link-only clip: `{ screenId, nodeId?, title, note, prototypeUrl }`. |
| `PATCH motion/[clipId]` | Edits title, note and link (latest version only). |
| `DELETE motion/[clipId]` | Sets `removed_in_version_id` to the latest version, or hard-deletes the row and objects if the clip was added in that same version. |

Service: `src/server/services/motion-clips.ts`, built like `canvas-flows.ts` (including the `missingTable` fallback so the app runs before the migration). Pure helpers go in `motion-clips-visibility.ts` with a `.test.mjs`.

## Client

1. **Before uploading (browser):** load the file into an off-screen `<video>`. If it fails to load or `videoWidth === 0`, reject it with "This video won't play in browsers. Export it as H.264 MP4." That catches HEVC MOVs. Read the duration and size, grab a frame at about 0.5 s with `<canvas>` as a WebP poster, and hash the file with `crypto.subtle`. GIFs skip the poster, since the GIF is its own preview.
2. **Adding a clip:** an "Add motion" item in `CanvasContextMenu` and `ScreenSelectionBar` for a screen, and in `ElementInspector` for a selected element. It opens a small dialog: drop a file or paste a prototype URL, plus a title and note. Shown only to people with `manage`, on the latest version.
3. **Badge:** `useMotionClips` (built like `useCanvasFlows`) draws a ▶ chip with the clip count at the screen's top-right corner, in page coordinates so it zooms with the canvas. It's hidden when the frame label is hidden (`canvas-frame-label-visibility`). An element-level clip also gets a faint outline on hover.
4. **Player (`MotionClipPanel`):** a side panel, not a modal, so the frame stays visible. It has play/pause, loop (on by default), speed 0.25× / 0.5× / 1×, frame step (`,` / `.`; `requestVideoFrameCallback` where available, otherwise a 1/30 s step), and a scrub bar. Below it are the title, note, an "Open prototype ↗" link, who added it, and the version it was added in. Keyboard-operable, with a label on every control. With `prefers-reduced-motion`, clips don't autoplay.
5. **Mobile review:** `MobileReview` lists the clips under each screen, playing with the native controls.

## Phases and tasks

**Phase 1: watch and attach (the useful part)**
- 1.1 Migration, schema test, `motion-clips.ts` service, visibility helper and its tests.
- 1.2 Upload intent, finalize and list routes, with tests modeled on `package-import.test.mjs`. Expire `pending` rows after 2 hours, like package uploads, and clean them up wherever expired package uploads are cleaned up.
- 1.3 Add `Range` support to the local dev download route (`app/api/local-storage/[key]`). It has none today, so seeking a video would break in local development only.
- 1.4 Deleting things, following how the app deletes files today (see "How deletion works today" below):
  - **Handoff:** in `deleteHandoffInDatabase`, gather the motion clip `object_key` and `poster_object_key` values for the handoff before the `DELETE`, and add them to `unreferencedObjectKeys`. The handoff route, the project route (`deleteProject`) and the playground cleanup then delete them with no further changes.
  - **Version:** `deleteHandoffVersionInDatabase` has to rewrite the version stamps before the version row goes:
    - Clips **added in** the deleted version move to the next newer version. If there's none, the deleted version was the latest, so those clips were only ever visible there: delete them and return their keys.
    - Clips **removed in** the deleted version move to the next newer version. If there's none, set it to NULL, which brings the clip back on what is now the latest version.
  - So the foreign keys must not cascade by themselves: make `added_in_version_id` `ON DELETE RESTRICT` and `removed_in_version_id` `ON DELETE SET NULL`. A forgotten code path then fails loudly instead of silently dropping clips.
  - Tests for all three cases in the existing handoff-lifecycle tests.
- 1.5 Browser-side checks, the poster and the add dialog.
- 1.6 Canvas badge and `MotionClipPanel`.
- 1.7 Check it in the browser with a real MP4, a WebM, a GIF and an HEVC MOV (the MOV should be rejected), on a draft version and on a published one. Check seeking on the production Storage URL, not only locally.

**Phase 2: prototype links and elements**
- 2.1 Link-only clips and the "Open prototype" link.
- 2.2 Element-level clips from the inspector, with the hover outline.
- 2.3 Mobile review list.

**Phase 3: history**
- 3.1 Compare and changelog: "Motion added / removed" per screen, from the version stamps.
- 3.2 Include clips in the MCP and agent handoff context (title, note, prototype URL and a signed video URL) so coding agents see them too.

## How deletion works today

- `deleteHandoffInDatabase` and `deleteHandoffVersionInDatabase` (`src/server/services/handoff-lifecycle.ts`) run in a transaction. They collect the deleted versions' `handoff_asset` object keys, delete the rows (child tables cascade), and return the keys nothing else refers to as `unreferencedObjectKeys`.
- After the transaction commits, the API route deletes those keys from Storage (`handoffs/[handoffId]/route.ts`, `versions/[versionId]/route.ts`, `projects/[projectId]/route.ts`, `playground.ts`). That way a failed Storage call never undoes the database delete.
- The routes delete through `deleteObjectsOrQueue` (`src/server/services/storage-delete-queue.ts`). A delete that fails goes into `storage_delete_pending`, and the daily `capture-cleanup` cron retries it, skipping any file a version uses again. Motion clip files get this for free if their keys are part of `unreferencedObjectKeys`.
- There's no workspace deletion in the app, so nothing to handle there.
- Comment attachments, avatars and logos are stored in the database, so they disappear with their rows.

## Risks

- **Codecs.** iPhone and QuickTime recordings are often HEVC. The browser-side check rejects them with a clear message instead of storing a clip that can't play. We don't transcode on the server, which avoids needing ffmpeg on Vercel.
- **Storage cost.** 100 MB per clip adds up. Show the file size in the add dialog. Per-workspace quotas can come later if needed.
- **Preview deploys share the production database and Storage.** Test clips uploaded from a preview deploy land in production, so test against a throwaway handoff.
- **`HandoffCanvas.tsx` is already 2,800 lines.** Put the badge and panel in their own files and add only the hook call and the panel slot to the canvas.
