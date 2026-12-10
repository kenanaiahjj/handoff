import { getDatabase } from "../db";
import type { VisibleCommentRow } from "../repositories/comments";

const overviewFrameId = "__overview__";

export type PlacedComment = VisibleCommentRow & {
  /** A carried-over thread whose screen isn't in this version: listed, but without a pin. */
  screenGone?: boolean;
  /** That screen's name in the version the thread was started on. */
  screenName?: string | null;
};

/**
 * Pairs each earlier screen with its screen in this version the way Changes does: the same Figma
 * frame id, or else a name that appears once on each side when the earlier id is gone. Null when
 * the screen isn't in this version.
 */
export function pairEarlierScreens(earlier: ReadonlyMap<string, string>, current: ReadonlyMap<string, string>) {
  const uniqueByName = (screens: ReadonlyMap<string, string>) => {
    const byName = new Map<string, string>();
    const duplicates = new Set<string>();
    for (const [id, rawName] of screens) {
      const name = rawName.trim();
      if (!name || duplicates.has(name)) continue;
      if (byName.has(name)) { byName.delete(name); duplicates.add(name); } else byName.set(name, id);
    }
    return byName;
  };
  const earlierByName = uniqueByName(earlier);
  const currentByName = uniqueByName(current);
  const pairs = new Map<string, string | null>();
  for (const [id, rawName] of earlier) {
    if (current.has(id)) { pairs.set(id, id); continue; }
    const name = rawName.trim();
    const candidate = earlierByName.get(name) === id ? currentByName.get(name) : undefined;
    pairs.set(id, candidate && !earlier.has(candidate) ? candidate : null);
  }
  return pairs;
}

/** Each screen's Figma frame id and name, read without parsing the whole capture. */
async function screenNames(versionId: string) {
  const rows = (await getDatabase()
    .prepare(
      `SELECT COALESCE(frame.value ->> 'sourceFrameId', frame.value ->> 'name') AS id,
              COALESCE(frame.value ->> 'name', '') AS name
       FROM handoff_version
       LEFT JOIN handoff_version_snapshot ON handoff_version_snapshot.version_id = handoff_version.id
       CROSS JOIN LATERAL jsonb_array_elements(COALESCE(NULLIF(handoff_version_snapshot.frame_index, '[]')::jsonb, handoff_version.snapshot_json::jsonb -> 'frames')) AS frame(value)
       WHERE handoff_version.id = ?`,
    )
    .all(versionId)) as Array<{ id: string | null; name: string }>;
  return new Map(rows.filter((row): row is { id: string; name: string } => Boolean(row.id)).map((row) => [row.id, row.name] as const));
}

/**
 * Puts threads carried over from earlier versions on this version's screens. A thread whose screen
 * is gone keeps its place in the list but loses its pin. Whole-canvas comments keep their position.
 */
export async function placeCarriedComments(versionId: string, comments: readonly VisibleCommentRow[]): Promise<PlacedComment[]> {
  const earlierVersionIds = [...new Set(comments.filter((comment) => comment.versionId !== versionId).map((comment) => comment.versionId))];
  if (!earlierVersionIds.length) return [...comments];
  const current = await screenNames(versionId);
  const placement = new Map<string, { names: Map<string, string>; pairs: Map<string, string | null> }>();
  for (const earlierId of earlierVersionIds) {
    const names = await screenNames(earlierId);
    placement.set(earlierId, { names, pairs: pairEarlierScreens(names, current) });
  }
  return comments.map((comment) => {
    if (comment.versionId === versionId || comment.frameId === overviewFrameId) return comment;
    const earlier = placement.get(comment.versionId);
    const frameId = earlier?.pairs.get(comment.frameId);
    if (frameId) return frameId === comment.frameId ? comment : { ...comment, frameId };
    return { ...comment, x: null, y: null, screenGone: true, screenName: earlier?.names.get(comment.frameId) ?? null };
  });
}
