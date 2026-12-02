import { getDatabase } from "@/src/server/db";
import { projectIconUrl } from "./project-icons";

export type DashboardHandoff = {
  handoffId: string;
  handoffName: string;
  projectId: string;
  projectName: string;
  projectColor: string | null;
  /** The colour read from the project's logo, if it has one. */
  projectLogoColor: string | null;
  /** The project's logo, if it has one. */
  projectLogoUrl: string | null;
  versionLabel: string;
  versionCount: number;
  updatedAt: string;
  addedByName: string | null;
  addedByImage: string | null;
};

/** The workspace's most recently updated handoffs, with who published the newest version. Archived ones are left out. */
export async function listDashboardHandoffs(workspaceId: string, limit = 8): Promise<DashboardHandoff[]> {
  return ((await getDatabase()
    .prepare(
      `SELECT handoff.id AS handoffId, handoff.name AS handoffName, project.id AS projectId, project.name AS projectName, project.folder_color AS projectColor, project_icon.folder_color AS projectLogoColor,
              substr(project_icon.sha256, 1, 12) AS projectIconVersion,
              latest.version_label AS versionLabel, counts.versionCount, latest.created_at AS updatedAt,
              "user".name AS addedByName, "user".image AS addedByImage
       FROM handoff
       JOIN project ON project.id = handoff.project_id AND project.workspace_id = handoff.workspace_id
       JOIN LATERAL (
         SELECT version_label, created_at, created_by_user_id FROM handoff_version
         WHERE handoff_version.handoff_id = handoff.id
         ORDER BY created_at DESC, id DESC LIMIT 1
       ) AS latest ON true
       JOIN LATERAL (
         SELECT COUNT(*)::int AS versionCount FROM handoff_version WHERE handoff_version.handoff_id = handoff.id
       ) AS counts ON true
       LEFT JOIN "user" ON "user".id = latest.created_by_user_id
       LEFT JOIN project_icon ON project_icon.project_id = project.id
       WHERE handoff.workspace_id = ? AND handoff.archived_at IS NULL
       ORDER BY latest.created_at DESC
       LIMIT ?`,
    )
    .all(workspaceId, limit)) as Array<Omit<DashboardHandoff, "projectLogoUrl"> & { projectIconVersion: string | null }>)
    .map(({ projectIconVersion, ...row }) => ({ ...row, projectLogoUrl: projectIconUrl(workspaceId, row.projectId, projectIconVersion) }));
}

export type Handoffer = {
  userId: string;
  name: string;
  image: string | null;
  role: string | null;
  handoffCount: number;
  versionCount: number;
  lastPublishedAt: string;
};

/** Everyone who has published a version in this workspace, busiest recently first. */
export async function listHandoffers(workspaceId: string, limit = 8): Promise<Handoffer[]> {
  return (await getDatabase()
    .prepare(
      `SELECT "user".id AS userId, "user".name AS name, "user".image AS image, workspace_membership.role AS role,
              COUNT(DISTINCT handoff_version.handoff_id)::int AS handoffCount, COUNT(*)::int AS versionCount,
              MAX(handoff_version.created_at) AS lastPublishedAt
       FROM handoff_version
       JOIN "user" ON "user".id = handoff_version.created_by_user_id
       LEFT JOIN workspace_membership ON workspace_membership.workspace_id = handoff_version.workspace_id AND workspace_membership.user_id = "user".id
       WHERE handoff_version.workspace_id = ?
       GROUP BY "user".id, "user".name, "user".image, workspace_membership.role
       ORDER BY MAX(handoff_version.created_at) DESC
       LIMIT ?`,
    )
    .all(workspaceId, limit)) as Handoffer[];
}

export type Contributor = { name: string; image: string | null };

/** Up to three people who published in each project, most recent first, for the folder avatars. */
export async function listProjectContributors(workspaceId: string, perProject = 3): Promise<Map<string, Contributor[]>> {
  const rows = (await getDatabase()
    .prepare(
      `SELECT handoff.project_id AS projectId, "user".id AS userId, "user".name AS name, "user".image AS image,
              MAX(handoff_version.created_at) AS lastAt
       FROM handoff_version
       JOIN handoff ON handoff.id = handoff_version.handoff_id
       JOIN "user" ON "user".id = handoff_version.created_by_user_id
       WHERE handoff_version.workspace_id = ?
       GROUP BY handoff.project_id, "user".id, "user".name, "user".image
       ORDER BY MAX(handoff_version.created_at) DESC`,
    )
    .all(workspaceId)) as Array<{ projectId: string; name: string; image: string | null }>;
  const byProject = new Map<string, Contributor[]>();
  for (const row of rows) {
    const list = byProject.get(row.projectId) ?? [];
    if (list.length < perProject) list.push({ name: row.name, image: row.image });
    byProject.set(row.projectId, list);
  }
  return byProject;
}

export type NavHandoff = { id: string; name: string; projectId: string; versionCount: number };

/** Every live handoff with its version count, for the project folders in the sidebar. */
export async function listNavHandoffs(workspaceId: string): Promise<NavHandoff[]> {
  return (await getDatabase()
    .prepare(
      `SELECT handoff.id, handoff.name, handoff.project_id AS projectId,
              (SELECT COUNT(*)::int FROM handoff_version WHERE handoff_version.handoff_id = handoff.id) AS versionCount
       FROM handoff
       WHERE handoff.workspace_id = ? AND handoff.archived_at IS NULL
       ORDER BY lower(handoff.name)`,
    )
    .all(workspaceId)) as NavHandoff[];
}
