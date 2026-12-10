> **Superseded 2026-12-04** by `docs/superpowers/plans/2026-12-04-compare-against-older-version.md`: push a new version as usual and let it compare against an older one, instead of editing a version in place. Kept for the cache research below.

# Edit a version in place ("Update this version")

**Problem.** A typo in Figma, captured into a version, can only be fixed by capturing a *new* version. That clutters the history with versions that are just corrections, and the next real version's Changes view shows the typo fix as a change.

**Goal.** A designer or owner can re-capture into an **existing** version. The version keeps its id, number, label, release note and place in history; its snapshot and images are swapped for the new capture. Comments, annotations and everything else pinned to it stay. The version shows "Edited" with when and by whom.

**Out of scope.** Editing the label or release note (could be a small follow-up on the same route), undoing an edit (no old-snapshot history is kept), "remove screens without a new version" (the remove-screens route could reuse the swap later), and Paper / bundle versions (Figma captures only at first).

---

## Decisions

| Question | Decision | Why |
|---|---|---|
| Who can edit | Owners and designers (`managerRoles`, `requireHandoffAccess(..., { manage: true })`). | Same people who can capture and delete. |
| Which versions | **Any** version, any time. Published ones included. | The user's call: typos can be found late. |
| Id, label, order | Unchanged. `created_at` (which orders history) is not touched. | It's "edited", not a new version. |
| What changes | `snapshot_json`, `content_hash`, `source_revision_id`, `captured_at`, `visual_only`, the `handoff_version_snapshot` row, and the version's `handoff_asset` rows. New `edited_at` and `edited_by_user_id` columns are set. | Exactly the captured content, nothing about identity. |
| Comparisons | Still against the version before it, and the version after it compares against the edited content. Both pairs' saved comparison results are cleared. | Editing v3 should make v4's Changes stop showing the typo fix. |
| Comments, annotations, findings notes | Kept, untouched. They're pinned by Figma `frame_id` + `source_node_id`, which a text edit doesn't change. | If a screen or layer was deleted in the edit, they behave exactly like comments on a screen that's missing today (no new handling in v1; see Risks). |
| Confirmed screen and layer matches | Kept where both ids still exist in the edited snapshot; the rest are deleted in the same transaction. | Stops matches pointing at screens that are gone. |
| What the plugin sends | The same capture scopes as today. "Selection" and "Merge page" merge onto **the version being edited** (it becomes the baseline), so fixing one screen only re-sends that screen. | Reuses the existing merge path; a typo fix is usually one or two screens. |
| Old images | Images the old snapshot used and nothing else references go through `deleteObjectsOrQueue` after commit, as delete does. | Same storage rules as delete (one image can belong to several versions and Playground copies). |
| Notifications | No Slack "new version" post. A quiet "edited" activity entry is enough for v1. | It isn't a new version. |
| Undo | None. The edit replaces the old content. The confirm step says so. | Keeping old snapshots doubles storage for a rare need. |

## Data model

New migration `supabase/migrations/2026120x_version_edits.sql`:

```sql
ALTER TABLE handoff_version
  ADD COLUMN edited_at text,
  ADD COLUMN edited_by_user_id text REFERENCES "user" (id) ON DELETE SET NULL;

ALTER TABLE capture_session
  ADD COLUMN edit_version_id text REFERENCES handoff_version (id) ON DELETE CASCADE;
```

The same migration must **relax the `reject_handoff_version_mutation` trigger** (`20261117000000_asbir_baseline.sql:471`). Today it rejects every update to a version row except blanking `snapshot_json` after compression, so the swap would fail with "Handoff versions are immutable". The new rule: allow an update when `edited_at` moves forward and `id`, `workspace_id`, `handoff_id`, `version_label`, `release_note`, `source`, `created_by_user_id` and `created_at` are unchanged. Keep the existing snapshot-blanking exception.

`capture_session.edit_version_id` set means "this capture replaces that version". `version_label` on the session is filled with the target's label so its `NOT NULL` check still holds.

## Tasks

### 1. Server: the swap

1.1 **Migration** above. Add `editedAt` / `editedBy` to `VersionRecord` and the version list queries in `src/server/repositories/handoffs.ts` (around line 258).

1.2 **`replaceHandoffVersionContent(input)`** in `src/server/repositories/versions.ts`, next to `createHandoffVersion` and sharing its checks (`validateStoredSnapshot`, `assertAssetBytes`, compression before the transaction). In one transaction holding the handoff's lock:
- Check the version exists in this handoff/workspace and its source is `figma`.
- Update the `handoff_version` content columns and `edited_at` / `edited_by_user_id`.
- Replace the `handoff_version_snapshot` row, and the per-screen copies in `handoff_snapshot_manifest` + `handoff_snapshot_frame_ref` (`src/server/storage/snapshot-store.ts`, `services/frame-store.ts`). `handoff_snapshot_frame_chunk` rows are keyed by content hash and shared, so the new screens add chunks and unchanged screens point at the same ones. Chunks nothing points at any more need the same cleanup delete already uses.
- Replace the version's `handoff_asset` rows. Reuse unchanged images by object key, as capture does.
- Delete `handoff_frame_replacement` / `handoff_node_replacement` rows that name a frame or node no longer in the snapshot (both where this version is the new side and where it's the baseline).
- Delete `comparison_cache` rows where this version is `from_version_id` or `to_version_id`.
- Clear every other derived copy keyed by this version (the full list is in "Caches to clear" below).
- Consume the capture session and link its uploads, as `consumeCaptureSessionId` does.
- Return the object keys that were in the old asset set and are now referenced nowhere.

1.3 **Unit tests** in `src/server/repositories/` next to `handoff-lifecycle.test.mjs`: comments and annotations survive; matches to a deleted frame are removed and the rest kept; comparison cache cleared for both neighbours; old-only images returned for cleanup and shared ones not; a non-manager is refused; a Paper version is refused.

### 2. Server: capture sessions that edit

2.1 `POST /api/capture-sessions` takes an optional `editVersionId`. `startCaptureSessionFor` in `src/server/services/figma-plugin.ts` checks the version belongs to `handoffId`, then stores it with the version's own label and release note.

2.2 Finalize, `app/api/capture-sessions/snapshot/route.ts`. When the session has `edit_version_id`:
- The baseline must equal `edit_version_id` instead of the latest version (the check around line 342). For a partial capture the merge runs onto that version, as it does onto the latest today.
- Call `replaceHandoffVersionContent` instead of `createHandoffVersion`.
- After commit: `primeCanvasCopy` and `storeScreenCopiesLater` for the same version id with the new content hash, `deleteObjectsOrQueue` for the freed images, no `notifyNewVersion`.
- Reply with the same `reviewUrl` shape, plus `edited: true`.

2.3 The preview, reusable and baseline-overview routes under `app/api/capture-sessions/` accept the edited version as baseline (they assume the latest today). Route tests for each.

2.4 Concurrency: two edits of the same version at once. The handoff lock serialises them, and the second one's baseline check fails if the first changed the content hash ("This version was edited while you uploaded. Capture again."). Pass the baseline's `content_hash` in the manifest for that.

### 3. Plugin (`integrations/figma-plugin`)

3.1 In `ui.html`, under the handoff picker: a choice between **New version** (today) and **Update a version**, which shows a picker of that handoff's versions (latest first) instead of the version number, description and release note fields.

3.2 `ui.ts`: pass `editVersionId` to `startCaptureSession`; use that version as `baselineVersionId` for merge and preview; button reads "Update version 1.2"; success screen says "Version 1.2 updated" and links to it. Keep the app's wording (see `HandoffLifecycleActions.tsx`).

3.3 Before upload, a confirm line: "This replaces what's in version 1.2. Comments stay. It can't be undone."

3.4 Plugin tests in `integrations/figma-plugin/test`. Build and load it in Figma (no `BigInt` in the sandbox), then do a real edit against production before calling it done.

### 4. App

4.1 "Edited" badge with the time and editor name on the version picker and in `VersionDetails.tsx`, beside the capture time.

4.2 Viewers with the version open: the canvas notices a changed `contentHash` on its next refresh and reloads the snapshot, with a toast saying "This version was just edited."

4.3 `handoff_seen_version` doesn't change. An edit isn't new content to catch up on.

### 5. MCP (`app/api/mcp/route.ts`)

5.1 Remove "immutable" from the tool descriptions (around lines 318, 331, 371, 630, 773, 788, 815, 1146). Say a version can be edited in place to fix mistakes, and that `contentHash` changes when it is.

5.2 Return `editedAt` and `contentHash` from `list_versions` and the snapshot tool, so clients can tell their copy is stale.

## Caches to clear

Every store keyed by version id that would serve the old content after an edit. The edit always writes a new `content_hash`, which clears anything that already includes it in its key.

**Cleared by the new content hash (no work):**
- The slim canvas copy, `handoff_version_canvas` plus its in-memory map (`services/version-canvas.ts:64-80`). Call `primeCanvasCopy` after commit so the first viewer doesn't wait.
- The parsed-snapshot cache (`repositories/versions.ts:679-724`).

**Clear inside the swap transaction:**
- `handoff_version_snapshot`: rewrite `compressed`, `raw_bytes` **and `frame_index`** together. `frame_index` holds per-screen fingerprints read by `services/review-visibility.ts:208-222`.
- `handoff_snapshot_manifest` for the version (its frame refs cascade). `frame-store.ts:30` skips copying when a manifest already exists, so it has to go before `storeScreenCopies` runs again after commit.
- `comparison_cache` where the version is `from_version_id` **or** `to_version_id`. Its `match_key` doesn't include content hashes.

**Code changes (these caches key on version ids only):**
- `screenChangesCache` (`services/review-visibility.ts:201`). It's an in-memory map keyed `from:to` that lasts the server's lifetime, on every instance, and can't be cleared across instances. Key it by both content hashes. Used by `version-timeline.tsx` and Slack.
- **Screen element details are cached by browsers for a year** (`services/frame-node-details.ts:12`, `immutable` on `.../versions/[versionId]/frames/[frameId]/nodes`). The server can't take that back. Add `?h=<contentHash>` to the URL in `HandoffCanvas.tsx:721-723`.
- The service worker (`public/sw.js:8-18, 48-51`) caches those nodes URLs cache-first and skips any URL with a query string. Update its pattern to accept `?h=` (or bump `CACHE` in `sw.js`, `client/device-cache.tsx:6` and `canvas/screen-prefetch.ts:4`).
- Update the "versions never change" comments at each of these places.

**Safe as long as images always get new object keys** (the normal capture path already does this; never overwrite bytes under an existing key):
- `/api/assets/<objectKey>` served `immutable`, size variants (`asset-variants.ts`), and signed-URL redirects (`asset-response.ts`).
- Old objects are deleted only through `storage-delete-queue.ts`, which checks no other version or Playground copy still uses them.

**Data that goes stale (flag it, don't delete it):**
- `changelog_draft` rows for the version: show "Version edited after this draft".
- `linked_external_task.evidence_json` and `implementation_progress` rows: leave them. Progress orphans only if a layer was deleted.
- `layout_finding_state`: findings are recalculated live, but a saved "resolved" status carries over to a finding with the same key. That's fine for typo fixes.

**Nothing to do:** CDN (every header is `private`, and neither `vercel.json` nor the Caddyfile adds caching), Next caching (nothing opts in), client data libraries (none), the plugin's stored state (nothing per version).

**Telling people:** the new-version banner compares only the latest version's id (`NewVersionNotice.tsx:39`, `versions/latest/route.ts`), so an edit triggers nothing today. Task 4.2 adds the content-hash check.

## Risks

- **A comment on a screen or layer the edit removed.** It stays in the database and shows wherever comments on missing screens show today. Fine for typo fixes. If editing gets used for bigger changes, add an "orphaned" state later.
- **Browser and CDN caches** serving old images or snapshots by URL. See "Caches to clear". Any URL cached as `immutable` must include the content hash or asset object key, not just the version id.
- **The year-long browser cache on screen details** is the one stale-content bug users would actually hit. The `?h=` change has to ship before or with the swap, never after.
- **The immutability trigger** is a safety net that also catches bugs. The relaxed rule must still refuse changes to identity columns. Add a migration test that tries each one.
- **Published review links** keep working (same version id) and show the edited content.

## Order

The cache-key code changes ("Caches to clear") go first, as their own commit: they're safe today and make the swap safe later. Then the server (1 → 2, with tests), then the plugin (3), app polish (4) and MCP (5). Steps 3–5 don't depend on each other once 2 is in.
