# Compare against an older version ("This fixes a mistake in v3")

Replaces the edit-in-place plan (`docs/superpowers/plans/2026-12-03-edit-version-in-place.md`, superseded 2026-12-04).

**Problem.** A typo in Figma, captured into a version, can only be fixed by capturing a new version. Then the fix version's Changes view, Slack post and changelog draft show the typo fix as if it were a real change, and the real changes the typo version introduced are compared against a version nobody should have seen.

**Goal.** Capturing works exactly as today and still creates a new version. When uploading, a designer or owner can say which older version the new one should be **compared against**. Say v3 had the typo: v4 is captured with "Compare against v2", and every default comparison for v4 (Changes, Compare, Slack, timeline, changelog drafts, MCP, agent prompts) becomes **v2 → v4**. The typo never shows as a change. v3 stays in history with a quiet "Fixed in v4" tag.

**Why this instead of editing in place.** Versions stay immutable. None of the edit plan's risks apply: no swapping snapshots, no year-long browser cache serving old screen details, no stale comparison results, no comments left on screens that disappeared. Comparison results are cached per pair of versions, so pointing v4 at v2 just asks for a different pair.

**Out of scope.** Hiding the skipped version from history entirely, and Paper / file uploads (switched off today).

---

## Decisions

| Question | Decision | Why |
|---|---|---|
| What gets stored (confirmed 2026-12-04) | A row in a small side table `handoff_version_compare_base` (v4 → v2). No row means "the version just before", as today. The `handoff_version` table and its immutability trigger are not touched. | Setting, changing or clearing the pointer never updates a version row, so the trigger stays exactly as it is. |
| Who can set it | Owners and designers, the same people who can capture (`managerRoles`). | Same as capture and delete. |
| When | While uploading (plugin and the app's upload form), and later from the version's menu ("Compare against…") in case it was forgotten. | The user's case: typos are often found after the fact. |
| Which versions can be chosen | Any **older** version of the same handoff. Choosing the one just before stores empty. | Keeps the meaning simple and the column mostly empty. |
| What the skipped version shows | v3 is tucked under v4 in the version picker and timeline (see "Decided" below) with a "Fixed in v4" tag. It stays fully viewable, commentable and comparable. | Nothing is deleted; anyone who saw v3 can still find it. |
| Capture baseline | Unchanged: partial captures ("Selection", "Merge page") still merge onto the **latest** version (v3), and screen-replacement prompts still compare with the latest. | The fix sits on top of v3's content, which is what the designer has in Figma. |
| Screen and layer replacement matches | No change. They are recorded between v3 and v4; comparing v2 → v4 already walks through every step in between (`services/frame-replacements.ts:22-55`, `services/node-replacements.ts`). | The existing chain walk handles skips. |
| "Since your last visit" | Still applies: if a person's last-seen version is older than the compare-against version, their Changes start from what they last saw. If they saw v3 (the typo version), they get v2 → v4. | v2 → v4 includes everything new since v2, so nothing is missed. |
| Deleting either version | The side-table row is deleted with it (`ON DELETE CASCADE`), so v4 falls back to "the version just before". | A delete on the side table, not an update to a version, so nothing trips the trigger. |
| Box unticked | The new version compares with the version just before it, exactly as today. | The option changes nothing unless ticked. |
| Fixing a mistake more than once (confirmed 2026-12-04) | Ticking the box means "compare against whatever the current version compares against". v3 has a typo, v4 (ticked) compares against v2; v4 still has a mistake, v5 (ticked) also compares against v2, not v3. Works any number of times in a row. | Every fix in a run keeps pointing at the last good version, so the newest fix shows the whole change since v2 with all mistakes corrected, and v3's typo never reappears as a change. |
| Tags in a run of fixes | Every version the newest fix skips is tagged with that newest fix: v3 and v4 both show "Fixed in v5". | Nobody lands on a version that is still broken. |
| Separate fixes later | v6 is a new big change, v7 (ticked) compares against v5. Each fix only looks back to the version before its own run of mistakes. | Follows from the rule above. |

## Data model

New migration `supabase/migrations/20261205xxxxxx_version_compare_base.sql`:

```sql
CREATE TABLE handoff_version_compare_base (
  version_id      text PRIMARY KEY REFERENCES handoff_version (id) ON DELETE CASCADE,
  base_version_id text NOT NULL    REFERENCES handoff_version (id) ON DELETE CASCADE,
  set_by_user_id  text REFERENCES "user" (id) ON DELETE SET NULL,
  set_at          text NOT NULL,
  CHECK (version_id <> base_version_id)
);
CREATE INDEX handoff_version_compare_base_base_idx ON handoff_version_compare_base (base_version_id);

ALTER TABLE capture_session ADD COLUMN fixes_current_version boolean NOT NULL DEFAULT false;
```

The `reject_handoff_version_mutation` trigger (`supabase/migrations/20261117000000_asbir_baseline.sql:471`) stays as it is. Rejected alternative: a `compare_base_version_id` column on `handoff_version`, which would need a trigger exception because `ON DELETE SET NULL` and later changes are updates to the version row.

A check in code (not SQL) that the target is in the same handoff and older (`created_at`, then `id`, as history is ordered). Workspace scoping comes through the version's own row.

## Every place that assumes "the version just before"

Found by searching the code on 2026-12-04. Each one switches to a shared helper instead of `index ± 1`.

**Client (versions arrive newest first, or chronological):**
- `src/components/canvas/HandoffReview.tsx:69` (`versionBefore`, which drives the Changes highlights, the changes list and the default Compare pair at line 119)
- `src/components/canvas/VersionCompare.tsx:98-103` (default pair when Compare opens)
- `src/components/canvas/ChangelogPanel.tsx:83` (default "from" in changelog drafts)
- `src/components/canvas/AgentHandoffPanel.tsx:136` (baseline in the agent prompt and `get_version_diff` instructions)
- `app/review/[shareId]/page.tsx:165` (`previousVersionLabel` in the review welcome)
- `app/workspace/[workspaceId]/projects/[projectId]/handoffs/[handoffId]/page.tsx:186` (phone swipe view's new/changed flags)
- `app/workspace/[workspaceId]/projects/[projectId]/handoffs/[handoffId]/version-timeline.tsx:40` (screen counts per version)

**Server:**
- `src/server/services/slack.ts:122-140` (the "Review changes" button and screen counts in the new-version post)
- `app/api/mcp/route.ts:605` and `:675` (default `fromVersionId` in the diff and screen tools)
- `src/server/mcp/dev-tools.ts:146` (same, dev tools)

**Wording to adjust:** "Compare with the previous version" in `HandoffCanvas.tsx:1913` and `:2014`, and `ReviewWelcome.tsx:77`. When a version skips, the label names the version instead ("Compare with v2").

**Left alone on purpose:** the capture routes (`capture-sessions/snapshot`, `preview`, `baseline-overview`, `reusable-assets.ts`), which need the latest version as the merge baseline, and the "latest version" queries (dashboard, activity, new-version notice, seen state).

## Tasks

### 1. Server and data

1.1 Migration above, plus tests that deleting either version removes the row without tripping the trigger, and that the trigger still refuses every update to a version row.

1.2 Add `compareBaseVersionId` (one `LEFT JOIN handoff_version_compare_base`) to the version record and the list queries in `src/server/repositories/handoffs.ts:270` and `:288`, and to `getVersion` in `repositories/versions.ts`.

1.3 One shared helper, `compareFromVersion(versions, versionId)` in `src/lib/` (works on client and server): returns the stored target if it is still in the list, otherwise the version just before. Plus a server version `defaultCompareFromId(workspaceId, versionId)` for Slack and MCP. Unit tests: no pointer, pointer, pointer to a deleted version, first version.

1.4 `createHandoffVersion` (`repositories/versions.ts:137`) takes an optional `compareBaseVersionId`, validated as above, and inserts the side-table row in the same transaction as the version. The plugin sends `fixesCurrentVersion: true`, and the server resolves it: the current latest version's own compare-against version if it has one, otherwise the version before the latest. Tests: one fix, two fixes in a row (both point at v2), a fix after an unrelated version.

1.5 Automatic publishing: publishing lives on the handoff (`handoff.published_version_id`). In the same transaction that creates a fix version, if the published version is one the fix skips, set `published_version_id` (and `published_at`, `published_by_user_id`) to the fix version. Test: published v3, fix v4 becomes published; unpublished handoff stays unpublished; published v1 (not skipped) stays on v1.

1.6 `PATCH .../handoffs/[handoffId]/versions/[versionId]` with `{ compareBaseVersionId: string | null }` (upserts or deletes the side-table row), owners and designers only (`requireWorkspaceRoleStrict(..., ["owner","designer"])`, as DELETE in the same file). Route test for roles, wrong handoff, newer version, and clearing.

### 2. Point every default at the helper

2.1 Replace each place in the list above with the helper. No behaviour change when the column is empty, so this can ship before any UI.

2.2 Tests: the existing compare and Slack tests still pass unchanged; add cases where v4 points at v2 for `HandoffReview` (default pair), Slack (button URL says `compareFrom=v2`), MCP (default `fromVersionId`), and the timeline counts.

### 3. Plugin (`integrations/figma-plugin`)

3.1 In `ui.html`, under the release note: a small optional row, **"Fixes a mistake in the current version"**. Ticking it sets "compare against" to the version before the current one, and the summary reads "Current version 3.0.2 · This upload 3.0.3 · Compared with 3.0.1". An "Other version…" link opens a picker of older versions for the rare case of skipping more than one.

3.2 `ui.ts`: send `fixesCurrentVersion: true` with `startCaptureSession` (around line 2018); the capture session stores it (`capture_session.fixes_current_version`, in the same migration) and finalize resolves the target and passes it to `createHandoffVersion`. That needs and the field on the session schema in `app/api/capture-sessions/route.ts` / `services/figma-plugin.ts`.

3.3 Keep the app's wording, as the plugin always does. Build and load it in Figma (no `BigInt` or `URL` in the sandbox), then do a real capture with the box ticked against production before calling it done.

### 4. App

4.1 ~~The same option in the app's upload form~~ Dropped: file uploads are switched off (`handoff-setup-form.tsx:22`). Add it when uploads come back.

4.2 "Compare against…" in the version's menu (`HandoffLifecycleActions.tsx`, next to Delete), for owners and designers, calling the PATCH route.

4.3 Version picker and timeline: the fix version shows "Compared with v2" and a disclosure ("2 fixed versions"); the versions it skips sit indented beneath it like folder items, collapsed by default, each tagged "Fixed in v5", still openable and comparable. Changes and Compare headers already name the earlier version (`comparisonSummary.earlierVersionLabel`), so they read "Changes since v2" with no extra work.

### 5. MCP

5.1 Return `compareBaseVersionId` from `list_versions`, and say in the diff tools' descriptions that the default `fromVersionId` is the version's compare-against version when it has one.

## Decided 2026-12-04 (were open questions)

1. **Slack:** a fix version posts like any new version ("Version 4"), with the "Review changes" button and counts for v2 → v4.
2. **Publishing:** automatic. If the version being fixed was published, the fix version becomes the published version when it's created, so reviewers and developers never stay on the broken one.
3. **Skipped versions in the version picker and timeline:** tucked under the fix version, like a folder item or branch: v5 shows a small disclosure ("2 fixed versions"), and v3 and v4 sit indented beneath it, collapsed by default, still openable and comparable.
4. **Changelog drafts and linked tasks made for a skipped version:** left as they are.
5. **Sources:** Figma captures only. The app form's file-upload option is already switched off (`snapshotUploadEnabled = false` in `handoff-setup-form.tsx:22`), so task 4.1 (the box in the app's upload form) is dropped until uploads come back.

## Risks

- **The safety net is untouched.** The pointer lives in its own table, so the immutability trigger needs no exception. The test in 1.1 checks deletes still work.
- **A missed `index ± 1`.** If one place isn't switched, that screen shows v3 → v4 while the rest shows v2 → v4. Annoying, not harmful. The list above is the checklist; a grep for `selectedIndex - 1`, `index + 1]` and `ORDER BY created_at DESC ... LIMIT 1` near "previous" before shipping catches stragglers.
- **People who already saw v3.** The typo was visible until v4 arrived. That's inherent to keeping history, and v3 stays labelled "Fixed in v4".
- **Caches.** None go stale: comparison results, screen-change counts and screen details are keyed by version id pairs or by versions that never change.

## Order

1 → 2 first (they change nothing until a pointer is set, so they're safe to ship on their own). Then 3, 4 and 5, which don't depend on each other.
