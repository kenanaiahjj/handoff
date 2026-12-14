import type { PostgresDatabase } from "@/src/server/db";
import type { ObjectStore } from "@/src/server/storage/object-store";
import { motionChangesBetween, visibleMotionClips, type MotionVersionPoint } from "./motion-clips-visibility";

/**
 * Motion clips: a screen recording and/or a prototype link on a screen (or one element on it).
 * Kept per handoff + screen id like flow arrows, with version stamps that say which versions show
 * them (see motion-clips-visibility.ts). Everything reads as empty while the table isn't there yet.
 */

export type MotionClipRecord = {
  id: string;
  workspaceId: string;
  handoffId: string;
  screenId: string;
  nodeId: string | null;
  title: string;
  note: string;
  prototypeUrl: string | null;
  objectKey: string | null;
  posterObjectKey: string | null;
  contentType: string | null;
  sizeBytes: number | null;
  sha256: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  status: "pending" | "ready";
  addedInVersionId: string;
  removedInVersionId: string | null;
  createdByUserId: string | null;
  createdByName: string | null;
  createdAt: string;
  expiresAt: string | null;
};

/** What the canvas, MCP and agent context get: no Storage keys, signed URLs instead. */
export type MotionClipView = {
  id: string;
  screenId: string;
  nodeId: string | null;
  title: string;
  note: string;
  prototypeUrl: string | null;
  contentType: string | null;
  sizeBytes: number | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  addedInVersionId: string;
  addedInVersionLabel: string | null;
  createdByName: string | null;
  createdAt: string;
  videoUrl: string | null;
  posterUrl: string | null;
};

export const MOTION_SIGNED_URL_SECONDS = 60 * 60;

export function isMissingMotionTable(error: unknown) {
  return error instanceof Error && error.message.includes("motion_clip") && /does not exist|no such table/i.test(error.message);
}

/** Inside a transaction a failed query aborts everything, so check for the table instead of catching. */
export async function hasMotionClipTable(database: PostgresDatabase) {
  const row = (await database.prepare("SELECT to_regclass('public.motion_clip') IS NOT NULL AS present").get()) as { present: boolean } | undefined;
  return Boolean(row?.present);
}

const clipColumns = `motion_clip.id, motion_clip.workspace_id AS workspaceId, motion_clip.handoff_id AS handoffId,
  screen_id AS screenId, node_id AS nodeId, title, note, prototype_url AS prototypeUrl,
  object_key AS objectKey, poster_object_key AS posterObjectKey, content_type AS contentType,
  size_bytes AS sizeBytes, sha256, width, height, duration_ms AS durationMs, status,
  added_in_version_id AS addedInVersionId, removed_in_version_id AS removedInVersionId,
  motion_clip.created_by_user_id AS createdByUserId, "user".name AS createdByName,
  motion_clip.created_at AS createdAt, expires_at AS expiresAt`;

export async function getMotionClip(database: PostgresDatabase, input: { workspaceId: string; handoffId: string; clipId: string }) {
  try {
    return ((await database
      .prepare(`SELECT ${clipColumns} FROM motion_clip LEFT JOIN "user" ON "user".id = motion_clip.created_by_user_id
        WHERE motion_clip.id = ? AND motion_clip.workspace_id = ? AND motion_clip.handoff_id = ?`)
      .get(input.clipId, input.workspaceId, input.handoffId)) as MotionClipRecord | undefined) ?? null;
  } catch (error) {
    if (isMissingMotionTable(error)) return null;
    throw error;
  }
}

/** Every clip on a handoff, oldest first; empty while the table isn't there yet. */
export async function listHandoffMotionClips(database: PostgresDatabase, input: { workspaceId: string; handoffId: string }) {
  try {
    return (await database
      .prepare(`SELECT ${clipColumns} FROM motion_clip LEFT JOIN "user" ON "user".id = motion_clip.created_by_user_id
        WHERE motion_clip.workspace_id = ? AND motion_clip.handoff_id = ?
        ORDER BY motion_clip.created_at, motion_clip.id`)
      .all(input.workspaceId, input.handoffId)) as MotionClipRecord[];
  } catch (error) {
    if (isMissingMotionTable(error)) return [];
    throw error;
  }
}

export async function listHandoffVersionPoints(database: PostgresDatabase, input: { workspaceId: string; handoffId: string }) {
  return (await database
    .prepare(`SELECT id, created_at AS createdAt, version_label AS versionLabel FROM handoff_version
      WHERE workspace_id = ? AND handoff_id = ? ORDER BY created_at, id`)
    .all(input.workspaceId, input.handoffId)) as Array<MotionVersionPoint & { versionLabel: string }>;
}

/** The handoff's newest version (draft or published): the only one clips can be added to or removed on. */
export async function latestHandoffVersionId(database: PostgresDatabase, input: { workspaceId: string; handoffId: string }) {
  const row = (await database
    .prepare(`SELECT id FROM handoff_version WHERE workspace_id = ? AND handoff_id = ?
      ORDER BY created_at DESC, id DESC LIMIT 1`)
    .get(input.workspaceId, input.handoffId)) as { id: string } | undefined;
  return row?.id ?? null;
}

/** Each screen's Figma frame id in a version, read without parsing the whole capture. */
export async function versionScreenIds(database: PostgresDatabase, versionId: string) {
  const rows = (await database
    .prepare(
      `SELECT COALESCE(frame.value ->> 'sourceFrameId', frame.value ->> 'name') AS id
       FROM handoff_version
       LEFT JOIN handoff_version_snapshot ON handoff_version_snapshot.version_id = handoff_version.id
       CROSS JOIN LATERAL jsonb_array_elements(COALESCE(NULLIF(handoff_version_snapshot.frame_index, '[]')::jsonb, handoff_version.snapshot_json::jsonb -> 'frames')) AS frame(value)
       WHERE handoff_version.id = ?`,
    )
    .all(versionId)) as Array<{ id: string | null }>;
  return new Set(rows.map((row) => row.id).filter((id): id is string => Boolean(id)));
}

export async function signMotionClip(
  clip: MotionClipRecord,
  storage: Pick<ObjectStore, "createSignedDownloadUrl">,
  versionLabels: ReadonlyMap<string, string>,
): Promise<MotionClipView> {
  const [videoUrl, posterUrl] = await Promise.all([
    clip.objectKey ? storage.createSignedDownloadUrl(clip.objectKey, { expiresIn: MOTION_SIGNED_URL_SECONDS }).catch(() => null) : null,
    clip.posterObjectKey ? storage.createSignedDownloadUrl(clip.posterObjectKey, { expiresIn: MOTION_SIGNED_URL_SECONDS }).catch(() => null) : null,
  ]);
  return {
    id: clip.id,
    screenId: clip.screenId,
    nodeId: clip.nodeId,
    title: clip.title,
    note: clip.note,
    prototypeUrl: clip.prototypeUrl,
    contentType: clip.contentType,
    sizeBytes: clip.sizeBytes,
    width: clip.width,
    height: clip.height,
    durationMs: clip.durationMs,
    addedInVersionId: clip.addedInVersionId,
    addedInVersionLabel: versionLabels.get(clip.addedInVersionId) ?? null,
    createdByName: clip.createdByName,
    createdAt: clip.createdAt,
    videoUrl,
    posterUrl,
  };
}

/**
 * The clips a version shows, with signed URLs (1 hour). Used by the canvas, MCP and agent context.
 * Pass `screenIds` when the caller already knows the version's screens.
 */
export async function listVisibleMotionClips(
  database: PostgresDatabase,
  storage: Pick<ObjectStore, "createSignedDownloadUrl">,
  input: { workspaceId: string; handoffId: string; versionId: string; screenIds?: ReadonlySet<string> },
) {
  const clips = await listHandoffMotionClips(database, input);
  if (!clips.length) return [];
  const versions = await listHandoffVersionPoints(database, input);
  const screenIds = input.screenIds ?? await versionScreenIds(database, input.versionId);
  const visible = visibleMotionClips(clips, input.versionId, versions, screenIds);
  const labels = new Map(versions.map((version) => [version.id, version.versionLabel] as const));
  return Promise.all(visible.map((clip) => signMotionClip(clip, storage, labels)));
}

/** Motion added and removed per screen between two versions of a handoff (Compare, changelog). */
export async function motionChangesForVersions(
  database: PostgresDatabase,
  input: { workspaceId: string; handoffId: string; beforeVersionId: string; afterVersionId: string },
) {
  const clips = await listHandoffMotionClips(database, input);
  if (!clips.length) return [];
  const versions = await listHandoffVersionPoints(database, input);
  const [beforeScreenIds, afterScreenIds] = await Promise.all([
    versionScreenIds(database, input.beforeVersionId),
    versionScreenIds(database, input.afterVersionId),
  ]);
  const { added, removed } = motionChangesBetween(clips, { ...input, versions, beforeScreenIds, afterScreenIds });
  const byScreen = new Map<string, { screenId: string; added: string[]; removed: string[] }>();
  const entry = (screenId: string) => byScreen.get(screenId) ?? byScreen.set(screenId, { screenId, added: [], removed: [] }).get(screenId)!;
  for (const clip of added) entry(clip.screenId).added.push(clip.title || "Untitled clip");
  for (const clip of removed) entry(clip.screenId).removed.push(clip.title || "Untitled clip");
  return [...byScreen.values()];
}

const clipKeys = (clip: Pick<MotionClipRecord, "objectKey" | "posterObjectKey">) =>
  [clip.objectKey, clip.posterObjectKey].filter((key): key is string => Boolean(key));

/**
 * Takes a clip off the latest version. A clip added in that same version was never on any other
 * version, so its row goes and its files are returned for deletion; otherwise it gets a removal stamp
 * and older versions keep showing it.
 */
export async function retireMotionClip(database: PostgresDatabase, clip: MotionClipRecord, latestVersionId: string) {
  if (clip.addedInVersionId === latestVersionId) {
    await database.prepare("DELETE FROM motion_clip WHERE id = ?").run(clip.id);
    return clipKeys(clip);
  }
  await database
    .prepare("UPDATE motion_clip SET removed_in_version_id = ? WHERE id = ? AND removed_in_version_id IS NULL")
    .run(latestVersionId, clip.id);
  return [];
}

/**
 * Deletes pending uploads that were never finished (older than their 2-hour window): their files
 * first, then the row once both files are gone. Bounded per run; never throws before the table exists.
 */
export async function cleanupExpiredMotionUploads(
  database: PostgresDatabase,
  storage: Pick<ObjectStore, "delete">,
  now: string,
) {
  let expired: Array<{ id: string; objectKey: string | null; posterObjectKey: string | null }>;
  try {
    expired = (await database
      .prepare(`SELECT id, object_key AS objectKey, poster_object_key AS posterObjectKey FROM motion_clip
        WHERE status = 'pending' AND expires_at <= ? ORDER BY expires_at LIMIT 50`)
      .all(now)) as typeof expired;
  } catch (error) {
    if (isMissingMotionTable(error)) return 0;
    throw error;
  }
  let removed = 0;
  for (const row of expired) {
    const results = await Promise.allSettled(clipKeys(row).map((key) => storage.delete(key)));
    if (results.some((result) => result.status === "rejected")) continue;
    const deleted = await database
      .prepare("DELETE FROM motion_clip WHERE id = ? AND status = 'pending' AND expires_at <= ?")
      .run(row.id, now);
    removed += deleted.changes;
  }
  return removed;
}

/**
 * Handoff deletion: the files of every clip on the handoff, and the rows removed ahead of the
 * handoff (the version stamps don't cascade). Call inside the deletion's transaction.
 */
export async function takeHandoffMotionClipsForDeletion(database: PostgresDatabase, input: { workspaceId: string; handoffId: string }) {
  if (!(await hasMotionClipTable(database))) return [];
  const rows = (await database
    .prepare(`SELECT object_key AS objectKey, poster_object_key AS posterObjectKey FROM motion_clip
      WHERE handoff_id = ? AND workspace_id = ?`)
    .all(input.handoffId, input.workspaceId)) as Array<Pick<MotionClipRecord, "objectKey" | "posterObjectKey">>;
  await database.prepare("DELETE FROM motion_clip WHERE handoff_id = ? AND workspace_id = ?").run(input.handoffId, input.workspaceId);
  return rows.flatMap(clipKeys);
}

/**
 * Version deletion: moves the version stamps off the version before its row goes. Call inside the
 * deletion's transaction, before deleting the version. Returns files of clips that no remaining
 * version would show.
 *
 * - Added in the deleted version: moves to the next newer version. With none (the deleted version
 *   was the latest), the clip was only ever shown there, so it's deleted.
 * - Removed in the deleted version: moves to the next newer version; with none, it's cleared, which
 *   brings the clip back on what is now the latest version.
 * A clip whose stamps end up on the same version would never show anywhere, so it's deleted too.
 */
export async function moveMotionStampsOffVersion(
  database: PostgresDatabase,
  input: { workspaceId: string; handoffId: string; versionId: string },
) {
  if (!(await hasMotionClipTable(database))) return [];
  const deleted = (await database
    .prepare("SELECT created_at AS createdAt FROM handoff_version WHERE id = ? AND workspace_id = ?")
    .get(input.versionId, input.workspaceId)) as { createdAt: string } | undefined;
  if (!deleted) return [];
  const next = (await database
    .prepare(`SELECT id FROM handoff_version
      WHERE workspace_id = ? AND handoff_id = ? AND id <> ?
        AND (created_at > ? OR (created_at = ? AND id > ?))
      ORDER BY created_at, id LIMIT 1`)
    .get(input.workspaceId, input.handoffId, input.versionId, deleted.createdAt, deleted.createdAt, input.versionId)) as { id: string } | undefined;

  const doomed = (await database
    .prepare(`SELECT id, object_key AS objectKey, poster_object_key AS posterObjectKey FROM motion_clip
      WHERE workspace_id = ? AND added_in_version_id = ?
        AND (CAST(? AS text) IS NULL OR removed_in_version_id = ?)`)
    .all(input.workspaceId, input.versionId, next?.id ?? null, next?.id ?? null)) as Array<{ id: string; objectKey: string | null; posterObjectKey: string | null }>;
  if (doomed.length) {
    await database.prepare("DELETE FROM motion_clip WHERE id = ANY(?)").run([doomed.map((clip) => clip.id)]);
  }
  if (next) {
    await database.prepare("UPDATE motion_clip SET added_in_version_id = ? WHERE workspace_id = ? AND added_in_version_id = ?")
      .run(next.id, input.workspaceId, input.versionId);
  }
  await database.prepare("UPDATE motion_clip SET removed_in_version_id = ? WHERE workspace_id = ? AND removed_in_version_id = ?")
    .run(next?.id ?? null, input.workspaceId, input.versionId);
  return doomed.flatMap(clipKeys);
}
