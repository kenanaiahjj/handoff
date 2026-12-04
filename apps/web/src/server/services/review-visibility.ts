import { getDatabase } from "../db";
import { projectIconUrl, projectIconVersions } from "./project-icons";

/** Owners and designers manage the whole workspace; every other role reviews what is shared with them. */
export function canSeeWholeWorkspace(role: string | null | undefined) {
  return role === "owner" || role === "designer";
}

export type Viewer = { id: string; email: string; role: string };

export type HandoffNewness = { latestVersionId: string | null; isNew: boolean };

/**
 * Handoffs a reviewer, developer or QA can open: published handoffs shared with the workspace or
 * anyone with the link (the same ones the review page lets any member open), ones with an active
 * invite to their email, and every handoff in a project they are on or lead as PD. Owners and
 * designers get `null` (no filter). MCP tokens and the API use this, so it must match the review page.
 */
export async function visibleHandoffIds(workspaceId: string, viewer: Viewer): Promise<Set<string> | null> {
  if (canSeeWholeWorkspace(viewer.role)) return null;
  const rows = (await getDatabase()
    .prepare(
      `SELECT handoff.id
       FROM handoff
       JOIN project ON project.id = handoff.project_id AND project.workspace_id = handoff.workspace_id
       WHERE handoff.workspace_id = ?
         AND (
           (handoff.sharing_mode IN ('workspace', 'anyone')
             AND handoff.review_share_id IS NOT NULL AND handoff.published_version_id IS NOT NULL)
           OR project.pd_in_charge_user_id = ?
           OR EXISTS (
             SELECT 1 FROM project_member
             WHERE project_member.project_id = handoff.project_id
               AND project_member.workspace_id = handoff.workspace_id
               AND project_member.email = lower(?)
           )
           OR EXISTS (
             SELECT 1 FROM handoff_invite
             WHERE handoff_invite.handoff_id = handoff.id
               AND handoff_invite.workspace_id = handoff.workspace_id
               AND lower(handoff_invite.email) = lower(?)
               AND handoff_invite.revoked_at IS NULL
               AND (handoff_invite.expires_at IS NULL OR handoff_invite.expires_at > ?)
           )
         )`,
    )
    .all(workspaceId, viewer.id, viewer.email, viewer.email, new Date().toISOString())) as Array<{ id: string }>;
  return new Set(rows.map((row) => row.id));
}

/** Filters project cards to the ones holding a visible handoff, and recounts handoffs and versions. */
export async function filterProjectsForViewer<T extends { id: string; handoffCount: number; versionCount: number }>(
  workspaceId: string,
  viewer: Viewer,
  projects: T[],
): Promise<T[]> {
  const visible = (await visibleHandoffIds(workspaceId, viewer));
  if (!visible) return projects;
  if (!visible.size) return [];
  const counts = (await getDatabase()
    .prepare(
      `SELECT handoff.project_id AS projectId, handoff.id AS handoffId, COUNT(handoff_version.id) AS versions
       FROM handoff
       LEFT JOIN handoff_version ON handoff_version.handoff_id = handoff.id
       WHERE handoff.workspace_id = ?
       GROUP BY handoff.id`,
    )
    .all(workspaceId)) as Array<{ projectId: string; handoffId: string; versions: number }>;
  const perProject = new Map<string, { handoffCount: number; versionCount: number }>();
  for (const row of counts) {
    if (!visible.has(row.handoffId)) continue;
    const entry = perProject.get(row.projectId) ?? { handoffCount: 0, versionCount: 0 };
    entry.handoffCount += 1;
    entry.versionCount += row.versions;
    perProject.set(row.projectId, entry);
  }
  return projects
    .filter((project) => perProject.has(project.id))
    .map((project) => ({ ...project, ...perProject.get(project.id)! }));
}

/** For each handoff, whether its newest version is newer than the one this person last opened. */
export async function handoffNewness(userId: string, handoffIds: string[]): Promise<Map<string, HandoffNewness>> {
  const result = new Map<string, HandoffNewness>();
  if (!handoffIds.length) return result;
  const placeholders = handoffIds.map(() => "?").join(", ");
  const rows = (await getDatabase()
    .prepare(
      `SELECT handoff.id AS handoffId,
              (SELECT id FROM handoff_version
                 WHERE handoff_version.handoff_id = handoff.id
                 ORDER BY created_at DESC, id DESC LIMIT 1) AS latestVersionId,
              (SELECT created_by_user_id FROM handoff_version
                 WHERE handoff_version.handoff_id = handoff.id
                 ORDER BY created_at DESC, id DESC LIMIT 1) AS latestCreatedBy,
              handoff_view.last_seen_version_id AS seenVersionId
       FROM handoff
       LEFT JOIN handoff_view ON handoff_view.handoff_id = handoff.id AND handoff_view.user_id = ?
       WHERE handoff.id IN (${placeholders})`,
    )
    .all(userId, ...handoffIds)) as Array<{ handoffId: string; latestVersionId: string | null; latestCreatedBy: string | null; seenVersionId: string | null }>;
  for (const row of rows) {
    result.set(row.handoffId, {
      latestVersionId: row.latestVersionId,
      // A version you uploaded yourself isn't news to you.
      isNew: Boolean(row.latestVersionId) && row.latestVersionId !== row.seenVersionId && row.latestCreatedBy !== userId,
    });
  }
  return result;
}

/**
 * Records a visit to a handoff at a version that isn't its newest, for "Recent" on the dashboard. Only
 * the time moves: the version they last saw stays as it was, so a newer version still counts as new.
 * A first visit stores the version they opened, which isn't the newest, so it doesn't clear "new" either.
 */
export async function markHandoffVisited(input: { userId: string; workspaceId: string; handoffId: string; versionId: string }) {
  (await getDatabase()
    .prepare(
      `INSERT INTO handoff_view (user_id, workspace_id, handoff_id, last_seen_version_id, seen_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (user_id, handoff_id)
       DO UPDATE SET seen_at = excluded.seen_at`,
    )
    .run(input.userId, input.workspaceId, input.handoffId, input.versionId, new Date().toISOString()));
}

/** Records that this person has opened the handoff at its newest version. */
export async function markHandoffSeen(input: { userId: string; workspaceId: string; handoffId: string; latestVersionId: string }) {
  (await getDatabase()
    .prepare(
      `INSERT INTO handoff_view (user_id, workspace_id, handoff_id, last_seen_version_id, seen_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (user_id, handoff_id)
       DO UPDATE SET last_seen_version_id = excluded.last_seen_version_id, seen_at = excluded.seen_at`,
    )
    .run(input.userId, input.workspaceId, input.handoffId, input.latestVersionId, new Date().toISOString()));
}

export type ViewerUpdate = {
  projectId: string;
  projectName: string;
  handoffId: string;
  handoffName: string;
  versionLabel: string;
  createdAt: string;
};

/** Handoffs this person can see whose newest version they have not opened, newest first. */
export async function listViewerUpdates(workspaceId: string, viewer: Viewer): Promise<ViewerUpdate[]> {
  const visible = (await visibleHandoffIds(workspaceId, viewer));
  const rows = (await getDatabase()
    .prepare(
      `SELECT project.id AS projectId, project.name AS projectName,
              handoff.id AS handoffId, handoff.name AS handoffName,
              latest.id AS versionId, latest.version_label AS versionLabel, latest.created_at AS createdAt,
              latest.created_by_user_id AS createdBy,
              handoff_view.last_seen_version_id AS seenVersionId
       FROM handoff
       JOIN project ON project.id = handoff.project_id AND project.workspace_id = handoff.workspace_id
       JOIN handoff_version AS latest ON latest.id = (
         SELECT id FROM handoff_version
         WHERE handoff_version.handoff_id = handoff.id
         ORDER BY created_at DESC, id DESC LIMIT 1
       )
       LEFT JOIN handoff_view ON handoff_view.handoff_id = handoff.id AND handoff_view.user_id = ?
       WHERE handoff.workspace_id = ?
       ORDER BY latest.created_at DESC`,
    )
    .all(viewer.id, workspaceId)) as Array<ViewerUpdate & { versionId: string; createdBy: string; seenVersionId: string | null }>;
  return rows
    .filter((row) => row.versionId !== row.seenVersionId && row.createdBy !== viewer.id && (!visible || visible.has(row.handoffId)))
    .map(({ versionId: _versionId, createdBy: _createdBy, seenVersionId: _seenVersionId, ...update }) => update);
}

export function countUpdatesByProject(updates: ViewerUpdate[]) {
  const counts: Record<string, number> = {};
  for (const update of updates) counts[update.projectId] = (counts[update.projectId] ?? 0) + 1;
  return counts;
}

export type ScreenChanges = { changed: number; added: number; removed: number };

export type ViewerHandoff = {
  handoffId: string;
  handoffName: string;
  versionLabel: string | null;
  updatedAt: string;
  isNew: boolean;
  previewUrl: string | null;
  /** The newest version, and the one this person last opened (null if never). */
  latestVersionId: string | null;
  seenVersionId: string | null;
  /** For a new version this person has seen an earlier one of: what changed since. */
  changesSinceSeen: ScreenChanges | null;
  /** Who published the newest version. */
  publishedBy: { name: string; image: string | null } | null;
};

// Versions never change, so a comparison between two of them can be kept for the server's lifetime.
const screenChangesCache = new Map<string, ScreenChanges>();

type ScreenFingerprint = { design: string | null; designVersion: string | null; image: string | null };
type Screen = ScreenFingerprint & { name: string };

/**
 * Each screen's Figma frame id (stable across renames) and two fingerprints: the design hash (layer
 * data without names) when the capture has design data, and the render image's checksum (or stored
 * key when no checksum was recorded). Read from PostgreSQL's JSON operators so the large snapshot
 * never has to be parsed in JavaScript.
 */
async function screenFingerprints(versionId: string) {
  const rows = (await getDatabase()
    .prepare(
      `SELECT COALESCE(frame.value ->> 'sourceFrameId', frame.value ->> 'name') AS id,
              COALESCE(frame.value ->> 'name', '') AS name,
              frame.value ->> 'designHash' AS design,
              frame.value ->> 'designHashVersion' AS designVersion,
              COALESCE(handoff_asset.sha256, handoff_asset.object_key) AS image
       FROM handoff_version
       LEFT JOIN handoff_version_snapshot ON handoff_version_snapshot.version_id = handoff_version.id
       CROSS JOIN LATERAL jsonb_array_elements(COALESCE(NULLIF(handoff_version_snapshot.frame_index, '[]')::jsonb, handoff_version.snapshot_json::jsonb -> 'frames')) AS frame(value)
       LEFT JOIN handoff_asset ON handoff_asset.handoff_version_id = handoff_version.id
         AND handoff_asset.asset_key = frame.value ->> 'renderAssetKey'
       WHERE handoff_version.id = ?`,
    )
    .all(versionId)) as Array<{ id: string; name: string; design: string | null; designVersion: string | null; image: string | null }>;
  return new Map<string, Screen>(rows.map((row) => [row.id, { name: row.name, design: row.design, designVersion: row.designVersion, image: row.image }] as const));
}

/**
 * Pairs each later screen with its earlier self, the way the Changes view does: by Figma frame id,
 * then by name for screens whose id is new. A designer may delete a screen and put a new one (a
 * copy, or one they made) in its place under the same name; that is the same screen, not a new one.
 * Names that appear more than once in either version are not paired, since which is which is unclear.
 */
export function pairScreens<T extends { name: string }>(before: Map<string, T>, after: Map<string, T>) {
  const uniqueByName = (screens: Map<string, T>) => {
    const byName = new Map<string, string>();
    const duplicates = new Set<string>();
    for (const [id, screen] of screens) {
      const name = screen.name.trim();
      if (!name || duplicates.has(name)) continue;
      if (byName.has(name)) { byName.delete(name); duplicates.add(name); } else byName.set(name, id);
    }
    return byName;
  };
  const beforeByName = uniqueByName(before);
  const afterByName = uniqueByName(after);
  const pairedBefore = new Set<string>();
  const pairs: Array<{ id: string; after: T; before: T | undefined }> = [];
  for (const [id, screen] of after) {
    let previousId: string | undefined = before.has(id) ? id : undefined;
    if (!previousId) {
      const name = screen.name.trim();
      const candidate = afterByName.get(name) === id ? beforeByName.get(name) : undefined;
      if (candidate && !after.has(candidate)) previousId = candidate;
    }
    if (previousId) pairedBefore.add(previousId);
    pairs.push({ id, after: screen, before: previousId ? before.get(previousId) : undefined });
  }
  const removed = [...before.keys()].filter((id) => !pairedBefore.has(id)).length;
  return { pairs, removed };
}

/**
 * Whether a screen counts as unchanged in the timeline, Slack and home counts. A screen counts as
 * changed only when it looks different AND its design data changed:
 * - A byte-identical render means it looks the same, even if its layer data drifted (an older
 *   fingerprint formula, font availability, half-pixel rounding). Edits that don't show in pixels
 *   still appear, layer by layer, in the Changes view, which doesn't use this.
 * - Otherwise the design fingerprint decides when both were built by the same formula, so a render
 *   that differs only by capture noise isn't counted.
 * - Otherwise (no comparable design data) the image decides.
 */
export function sameScreen(before: ScreenFingerprint, after: ScreenFingerprint) {
  if (before.image && before.image === after.image) return true;
  if (before.design && after.design && before.designVersion === after.designVersion) return before.design === after.design;
  return (before.image ?? "") === (after.image ?? "");
}

/** Frame ids that are new or look different in the later version. */
export async function changedFrameIdsBetween(fromVersionId: string, toVersionId: string) {
  const before = (await screenFingerprints(fromVersionId));
  const after = (await screenFingerprints(toVersionId));
  return pairScreens(before, after).pairs
    .filter((pair) => !pair.before || !sameScreen(pair.before, pair.after))
    .map((pair) => pair.id);
}

/** How many screens changed, were added, or were removed between two versions of a handoff. */
export async function screenChangesBetween(fromVersionId: string, toVersionId: string): Promise<ScreenChanges> {
  const key = `${fromVersionId}:${toVersionId}`;
  const cached = screenChangesCache.get(key);
  if (cached) return cached;
  const before = (await screenFingerprints(fromVersionId));
  const after = (await screenFingerprints(toVersionId));
  const { pairs, removed } = pairScreens(before, after);
  const result: ScreenChanges = { changed: 0, added: 0, removed };
  for (const pair of pairs) {
    if (!pair.before) result.added += 1;
    else if (!sameScreen(pair.before, pair.after)) result.changed += 1;
  }
  screenChangesCache.set(key, result);
  return result;
}

export type ViewerProject = {
  workspaceId: string;
  workspaceName: string;
  projectId: string;
  projectName: string;
  /** The project's uploaded icon, if any. */
  iconUrl: string | null;
  handoffs: ViewerHandoff[];
  newCount: number;
  updatedAt: string;
};

/**
 * Everything a reviewer can open, grouped by project: each handoff's newest version, whether it is
 * news to them, and a preview (the first regular screen in that version).
 * Projects with news come first, then the most recently updated.
 */
export async function listViewerHome(workspaceId: string, viewer: Viewer): Promise<ViewerProject[]> {
  const visible = (await visibleHandoffIds(workspaceId, viewer));
  const rows = (await getDatabase()
    .prepare(
      `SELECT workspace.name AS workspaceName, project.id AS projectId, project.name AS projectName,
              handoff.id AS handoffId, handoff.name AS handoffName, handoff.created_at AS handoffCreatedAt,
              latest.id AS versionId, latest.version_label AS versionLabel, latest.created_at AS versionCreatedAt,
              latest.created_by_user_id AS createdBy,
              publisher.name AS publisherName, publisher.image AS publisherImage,
              handoff_view.last_seen_version_id AS seenVersionId,
              (SELECT object_key FROM handoff_asset
                 WHERE handoff_asset.handoff_version_id = latest.id AND handoff_asset.content_type LIKE 'image/%'
                 ORDER BY
                   -- Screen renders ("…frame-NNN-…") first, then the canvas overview as a fallback.
                   strpos(handoff_asset.asset_key, 'frame-') = 0,
                   -- Skip very long scrolling screens; they make poor thumbnails.
                   COALESCE(handoff_asset.height, 0) > COALESCE(handoff_asset.width, 1) * 2.4,
                   -- The earliest screen in the file.
                   COALESCE(substring(handoff_asset.asset_key FROM 'frame-([0-9]{1,9})')::INTEGER, 2147483647),
                   COALESCE(handoff_asset.width, 0) * COALESCE(handoff_asset.height, 0) DESC
                 LIMIT 1) AS previewKey
       FROM handoff
       JOIN project ON project.id = handoff.project_id AND project.workspace_id = handoff.workspace_id
       JOIN workspace ON workspace.id = handoff.workspace_id
       LEFT JOIN handoff_version AS latest ON latest.id = (
         SELECT id FROM handoff_version
         WHERE handoff_version.handoff_id = handoff.id
         ORDER BY created_at DESC, id DESC LIMIT 1
       )
       LEFT JOIN "user" AS publisher ON publisher.id = latest.created_by_user_id
       LEFT JOIN handoff_view ON handoff_view.handoff_id = handoff.id AND handoff_view.user_id = ?
       WHERE handoff.workspace_id = ?`,
    )
    .all(viewer.id, workspaceId)) as Array<{
      workspaceName: string;
      projectId: string;
      projectName: string;
      handoffId: string;
      handoffName: string;
      handoffCreatedAt: string;
      versionId: string | null;
      versionLabel: string | null;
      versionCreatedAt: string | null;
      createdBy: string | null;
      publisherName: string | null;
      publisherImage: string | null;
      seenVersionId: string | null;
      previewKey: string | null;
    }>;

  const iconVersions = (await projectIconVersions(workspaceId));
  const projects = new Map<string, ViewerProject>();
  for (const row of rows) {
    if (visible && !visible.has(row.handoffId)) continue;
    const handoff: ViewerHandoff = {
      handoffId: row.handoffId,
      handoffName: row.handoffName,
      versionLabel: row.versionLabel,
      updatedAt: row.versionCreatedAt ?? row.handoffCreatedAt,
      isNew: Boolean(row.versionId) && row.versionId !== row.seenVersionId && row.createdBy !== viewer.id,
      previewUrl: row.previewKey ? `/api/assets/${encodeURIComponent(row.previewKey)}` : null,
      latestVersionId: row.versionId,
      seenVersionId: row.seenVersionId,
      changesSinceSeen: null,
      publishedBy: row.publisherName ? { name: row.publisherName, image: row.publisherImage } : null,
    };
    if (handoff.isNew && row.seenVersionId && row.versionId) {
      try {
        handoff.changesSinceSeen = (await screenChangesBetween(row.seenVersionId, row.versionId));
      } catch {
        // A comparison that can't be read just leaves the tile without a count.
      }
    }
    const project = projects.get(row.projectId) ?? { workspaceId, workspaceName: row.workspaceName, projectId: row.projectId, projectName: row.projectName, iconUrl: projectIconUrl(workspaceId, row.projectId, iconVersions[row.projectId]), handoffs: [], newCount: 0, updatedAt: handoff.updatedAt };
    project.handoffs.push(handoff);
    if (handoff.isNew) project.newCount += 1;
    if (handoff.updatedAt > project.updatedAt) project.updatedAt = handoff.updatedAt;
    projects.set(row.projectId, project);
  }

  const byNewsThenRecent = <T extends { updatedAt: string }>(news: (item: T) => number) => (a: T, b: T) =>
    news(b) - news(a) || b.updatedAt.localeCompare(a.updatedAt);
  return [...projects.values()]
    .map((project) => ({ ...project, handoffs: project.handoffs.sort(byNewsThenRecent((handoff) => Number(handoff.isNew))) }))
    .sort(byNewsThenRecent((project) => Math.min(project.newCount, 1)));
}

/** One combined home across every workspace this person belongs to, projects with news first. */
export async function listViewerHomeAcrossWorkspaces(viewer: { id: string; email: string }, memberships: Array<{ id: string; role: string }>) {
  const homes = await Promise.all(memberships.map((membership) => listViewerHome(membership.id, { ...viewer, role: membership.role })));
  return homes
    .flatMap((home) => home)
    .sort((a, b) => Math.min(b.newCount, 1) - Math.min(a.newCount, 1) || b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * Marks handoffs as opened at their newest version for this person, skipping any they can't see.
 * Returns how many were marked.
 */
export async function markHandoffsSeenForViewer(viewer: { id: string; email: string }, handoffIds: string[]) {
  const database = getDatabase();
  const rows = (await database
    .prepare(
      `SELECT handoff.id, handoff.workspace_id AS workspaceId, workspace_membership.role,
              (SELECT id FROM handoff_version WHERE handoff_version.handoff_id = handoff.id
                 ORDER BY created_at DESC, id DESC LIMIT 1) AS latestVersionId
       FROM handoff
       JOIN workspace_membership ON workspace_membership.workspace_id = handoff.workspace_id AND workspace_membership.user_id = ?
       WHERE handoff.id IN (${handoffIds.map(() => "?").join(", ") || "NULL"})`,
    )
    .all(viewer.id, ...handoffIds)) as Array<{ id: string; workspaceId: string; role: string; latestVersionId: string | null }>;
  const visibleByWorkspace = new Map<string, Set<string> | null>();
  let marked = 0;
  for (const row of rows) {
    if (!row.latestVersionId) continue;
    if (!visibleByWorkspace.has(row.workspaceId)) {
      visibleByWorkspace.set(row.workspaceId, (await visibleHandoffIds(row.workspaceId, { ...viewer, role: row.role })));
    }
    const visible = visibleByWorkspace.get(row.workspaceId);
    if (visible && !visible.has(row.id)) continue;
    (await markHandoffSeen({ userId: viewer.id, workspaceId: row.workspaceId, handoffId: row.id, latestVersionId: row.latestVersionId }));
    marked += 1;
  }
  return marked;
}
