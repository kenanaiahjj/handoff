import { compareFromVersion } from "../../lib/compare-base";
import type { PostgresDatabase } from "../db";

/**
 * "Fixes a mistake in the current version": a version can store which older version it is compared
 * against (`handoff_version_compare_base`), so a typo fix (v4) compares with the last good version
 * (v2) instead of the broken one (v3). Versions themselves never change; only this side table does.
 */

type VersionRow = { id: string; compareBaseVersionId: string | null };

/** A handoff's versions newest first, each with its stored compare-against version. */
async function versionsNewestFirst(database: PostgresDatabase, workspaceId: string, handoffId: string) {
  return (await database
    .prepare(
      `SELECT handoff_version.id, handoff_version_compare_base.base_version_id AS "compareBaseVersionId"
       FROM handoff_version
       LEFT JOIN handoff_version_compare_base ON handoff_version_compare_base.version_id = handoff_version.id
       WHERE handoff_version.workspace_id = ? AND handoff_version.handoff_id = ?
       ORDER BY handoff_version.created_at DESC, handoff_version.id DESC`,
    )
    .all(workspaceId, handoffId)) as VersionRow[];
}

export class CompareBaseError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "CompareBaseError";
  }
}

/**
 * The version a new "fixes a mistake" capture should compare against: whatever the current latest
 * version compares against (so fixing twice in a row still points at the last good version),
 * otherwise the version before the latest. Call inside the transaction that holds the handoff lock.
 */
export async function resolveFixBase(database: PostgresDatabase, input: { workspaceId: string; handoffId: string }) {
  const versions = await versionsNewestFirst(database, input.workspaceId, input.handoffId);
  const latest = versions[0];
  if (!latest) throw new CompareBaseError("This handoff has no version to fix yet.");
  const base = compareFromVersion(versions, latest.id);
  if (!base) throw new CompareBaseError("The current version is the first one, so there's no earlier version to compare a fix against.");
  return { baseVersionId: base.id, latestVersionId: latest.id };
}

/**
 * Store the new fix version's compare-against version, and move the review link onto the fix when
 * the published version is one the fix skips (reviewers never stay on the broken version). Runs in
 * the same transaction that inserts `versionId`.
 */
export async function recordFixVersion(database: PostgresDatabase, input: {
  workspaceId: string;
  handoffId: string;
  versionId: string;
  baseVersionId: string;
  userId: string;
  now: string;
}) {
  await database
    .prepare(
      `INSERT INTO handoff_version_compare_base (version_id, workspace_id, base_version_id, set_by_user_id, set_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(input.versionId, input.workspaceId, input.baseVersionId, input.userId, input.now);

  // Skipped = newer than the base and older than the fix.
  await database
    .prepare(
      `UPDATE handoff
       SET published_version_id = ?, published_at = ?, published_by_user_id = ?
       WHERE id = ? AND workspace_id = ? AND published_version_id IN (
         SELECT skipped.id FROM handoff_version skipped
         JOIN handoff_version base ON base.id = ? AND base.workspace_id = skipped.workspace_id
         WHERE skipped.workspace_id = ? AND skipped.handoff_id = ? AND skipped.id <> ?
           AND (skipped.created_at, skipped.id) > (base.created_at, base.id)
       )`,
    )
    .run(input.versionId, input.now, input.userId, input.handoffId, input.workspaceId, input.baseVersionId, input.workspaceId, input.handoffId, input.versionId);
}

/**
 * Change (or clear, with null) which version `versionId` is compared against, from the version menu.
 * The base must be an older version of the same handoff; choosing the one just before clears it.
 */
export async function setCompareBase(database: PostgresDatabase, input: {
  workspaceId: string;
  handoffId: string;
  versionId: string;
  baseVersionId: string | null;
  userId: string;
}) {
  const save = database.transaction(async () => {
    await database.prepare("SELECT id FROM handoff WHERE id = ? AND workspace_id = ? FOR UPDATE").get(input.handoffId, input.workspaceId);
    const versions = await versionsNewestFirst(database, input.workspaceId, input.handoffId);
    const index = versions.findIndex((version) => version.id === input.versionId);
    if (index < 0) throw new CompareBaseError("Version not found in this handoff.", 404);
    let baseVersionId = input.baseVersionId;
    if (baseVersionId) {
      const baseIndex = versions.findIndex((version) => version.id === baseVersionId);
      if (baseIndex < 0) throw new CompareBaseError("Choose a version from this handoff.", 404);
      if (baseIndex <= index) throw new CompareBaseError("Choose an older version to compare against.");
      if (baseIndex === index + 1) baseVersionId = null;
    }
    if (!baseVersionId) {
      await database.prepare("DELETE FROM handoff_version_compare_base WHERE version_id = ? AND workspace_id = ?").run(input.versionId, input.workspaceId);
    } else {
      await database
        .prepare(
          `INSERT INTO handoff_version_compare_base (version_id, workspace_id, base_version_id, set_by_user_id, set_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (version_id) DO UPDATE
           SET base_version_id = excluded.base_version_id, set_by_user_id = excluded.set_by_user_id, set_at = excluded.set_at`,
        )
        .run(input.versionId, input.workspaceId, baseVersionId, input.userId, new Date().toISOString());
    }
    return { versionId: input.versionId, compareBaseVersionId: baseVersionId };
  });
  return save();
}

/** Server side: the id of the version `versionId` is compared against by default, or null for the first. */
export async function defaultCompareFromId(database: PostgresDatabase, input: { workspaceId: string; handoffId: string; versionId: string }) {
  const versions = await versionsNewestFirst(database, input.workspaceId, input.handoffId);
  return compareFromVersion(versions, input.versionId)?.id ?? null;
}
