import { randomUUID } from "node:crypto";
import { getDatabase } from "../db";
import { deleteHandoffInDatabase } from "../services/handoff-lifecycle";
import { projectRulesSchema } from "../services/layout-rules";

export async function createProject(input: {
  workspaceId: string;
  createdBy: string;
  name: string;
}) {
  const database = getDatabase();
  const creator = (await database
    .prepare("SELECT role FROM workspace_membership WHERE workspace_id = ? AND user_id = ?")
    .get(input.workspaceId, input.createdBy)) as { role: string } | undefined;
  const project = {
    id: randomUUID(),
    workspaceId: input.workspaceId,
    name: input.name.trim(),
    createdBy: input.createdBy,
    createdAt: new Date().toISOString(),
    pdInChargeUserId: creator?.role === "owner" || creator?.role === "designer" ? input.createdBy : null,
  };

  (await database
    .prepare(
      `INSERT INTO project (id, workspace_id, name, created_by_user_id, created_at, pd_in_charge_user_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(project.id, project.workspaceId, project.name, project.createdBy, project.createdAt, project.pdInChargeUserId));

  return project;
}

export async function listProjects(workspaceId: string) {
  return (await getDatabase()
    .prepare(
      `SELECT project.id, project.name, project.created_at AS createdAt, project.folder_color AS folderColor,
              COUNT(DISTINCT handoff.id) AS handoffCount,
              COUNT(handoff_version.id) AS versionCount,
              MAX(handoff_version.created_at) AS updatedAt
       FROM project
       LEFT JOIN handoff ON handoff.project_id = project.id
       LEFT JOIN handoff_version ON handoff_version.handoff_id = handoff.id
       WHERE project.workspace_id = ?
       GROUP BY project.id
       ORDER BY project.created_at DESC`,
    )
    .all(workspaceId));
}

export async function listProjectsPage(workspaceId: string, input: { offset: number; limit: number }) {
  const database = getDatabase();
  const total = ((await database
    .prepare("SELECT COUNT(*) AS total FROM project WHERE workspace_id = ?")
    .get(workspaceId)) as { total: number }).total;
  const items = (await database
    .prepare(
      `SELECT project.id, project.name, project.created_at AS createdAt,
              COUNT(DISTINCT handoff.id) AS handoffCount,
              COUNT(handoff_version.id) AS versionCount
       FROM project
       LEFT JOIN handoff ON handoff.project_id = project.id
       LEFT JOIN handoff_version ON handoff_version.handoff_id = handoff.id
       WHERE project.workspace_id = ?
       GROUP BY project.id
       ORDER BY project.created_at DESC, project.id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(workspaceId, input.limit, input.offset));

  return { items, total };
}

export async function getProject(input: { workspaceId: string; projectId: string }) {
  const project = (await getDatabase()
    .prepare(
      `SELECT id, workspace_id AS workspaceId, name, rules_json AS rulesJson,
              pd_in_charge_user_id AS pdInChargeUserId,
              created_at AS createdAt
       FROM project WHERE id = ? AND workspace_id = ?`,
    )
    .get(input.projectId, input.workspaceId)) as
    | { id: string; workspaceId: string; name: string; rulesJson: string; pdInChargeUserId: string | null; createdAt: string }
    | undefined;
  if (!project) return undefined;
  return {
    ...project,
    rules: projectRulesSchema.parse(JSON.parse(project.rulesJson)),
  };
}

export async function setProjectRules(input: { workspaceId: string; projectId: string; rulesJson: string }) {
  const result = (await getDatabase()
    .prepare("UPDATE project SET rules_json = ? WHERE id = ? AND workspace_id = ?")
    .run(input.rulesJson, input.projectId, input.workspaceId));
  return result.changes === 1;
}

export async function listProjectPdCandidates(workspaceId: string) {
  return (await getDatabase()
    .prepare(
      `SELECT workspace_membership.user_id AS id, "user".name, "user".email, workspace_membership.role
       FROM workspace_membership
       JOIN "user" ON "user".id = workspace_membership.user_id
       WHERE workspace_membership.workspace_id = ?
         AND workspace_membership.role IN ('owner', 'designer')
       ORDER BY lower("user".name) COLLATE "C", lower("user".email) COLLATE "C"`,
    )
    .all(workspaceId)) as Array<{ id: string; name: string; email: string; role: "owner" | "designer" }>;
}

export async function listWorkspaceMembers(workspaceId: string) {
  return (await getDatabase()
    .prepare(
      `SELECT workspace_membership.user_id AS id, "user".name, "user".email, workspace_membership.role
       FROM workspace_membership
       JOIN "user" ON "user".id = workspace_membership.user_id
       WHERE workspace_membership.workspace_id = ?
       ORDER BY lower("user".name) COLLATE "C", lower("user".email) COLLATE "C"`,
    )
    .all(workspaceId)) as Array<{
      id: string;
      name: string;
      email: string;
      role: "owner" | "designer" | "reviewer" | "developer" | "qa";
    }>;
}

export async function assignProjectPdInCharge(input: { workspaceId: string; projectId: string; pdInChargeUserId: string | null }) {
  const result = (await getDatabase()
    .prepare(
      `UPDATE project
       SET pd_in_charge_user_id = ?
       WHERE id = ? AND workspace_id = ?
         AND (CAST(? AS text) IS NULL OR EXISTS (
           SELECT 1 FROM workspace_membership
           WHERE workspace_id = project.workspace_id AND user_id = ? AND role IN ('owner', 'designer')
         ))`,
    )
    .run(input.pdInChargeUserId, input.projectId, input.workspaceId, input.pdInChargeUserId, input.pdInChargeUserId));
  return result.changes === 1;
}

export async function renameProject(input: { workspaceId: string; projectId: string; name: string }) {
  const result = (await getDatabase()
    .prepare("UPDATE project SET name = ? WHERE id = ? AND workspace_id = ?")
    .run(input.name.trim(), input.projectId, input.workspaceId));
  return result.changes > 0;
}

/** Sets the folder colour everyone in the workspace sees for this project; null goes back to the logo's colour. */
export async function setProjectFolderColor(input: { workspaceId: string; projectId: string; folderColor: string | null }) {
  const result = (await getDatabase()
    .prepare("UPDATE project SET folder_color = ? WHERE id = ? AND workspace_id = ?")
    .run(input.folderColor, input.projectId, input.workspaceId));
  return result.changes > 0;
}

/**
 * Deletes a project with every handoff in it. Handoffs go one at a time through the normal handoff
 * delete, so stored files no other version uses are returned for clean-up.
 */
export async function deleteProject(input: { workspaceId: string; projectId: string }) {
  const database = getDatabase();
  if (!(await getProject(input))) return null;
  const handoffs = (await database
    .prepare("SELECT id FROM handoff WHERE workspace_id = ? AND project_id = ?")
    .all(input.workspaceId, input.projectId)) as Array<{ id: string }>;
  const unreferencedObjectKeys: string[] = [];
  for (const handoff of handoffs) {
    const deleted = await deleteHandoffInDatabase(database, { workspaceId: input.workspaceId, projectId: input.projectId, handoffId: handoff.id });
    if (deleted) unreferencedObjectKeys.push(...deleted.unreferencedObjectKeys);
  }
  await database.prepare("DELETE FROM project WHERE id = ? AND workspace_id = ?").run(input.projectId, input.workspaceId);
  return { handoffCount: handoffs.length, unreferencedObjectKeys };
}
