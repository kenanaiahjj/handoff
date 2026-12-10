import { getDatabase } from "../db";
import { createCaptureSession } from "../repositories/capture-sessions";
import { getHandoff } from "../repositories/handoffs";
import { resolvePluginToken } from "../repositories/figma-plugin-connections";
import { isWorkspaceRoleAllowed } from "./workspace-role-policy";
import { managerRoles, WorkspaceAccessError, type WorkspaceRole } from "../workspace-access";
import { suggestedVersionNumber } from "../../lib/version-label";

/** Every plugin route answers its own origin's preflight; the plugin runs on Figma's null origin. */
export const pluginCorsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Max-Age": "600",
};

export function pluginJson(body: unknown, init: { status?: number } = {}) {
  return Response.json(body, { status: init.status ?? 200, headers: { ...pluginCorsHeaders, "Cache-Control": "no-store" } });
}

export function pluginError(error: unknown) {
  if (error instanceof WorkspaceAccessError) {
    return pluginJson({ error: error.message, ...(error.status === 401 ? { code: "plugin_signed_out" } : {}) }, { status: error.status });
  }
  throw error;
}

export function bearerToken(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match ? match[1] : null;
}

/** The person a signed-in plugin acts for. 401 when its sign-in is missing, revoked or expired. */
export async function requirePluginUser(request: Request) {
  const token = bearerToken(request);
  const user = token ? await resolvePluginToken(token) : null;
  if (!user) throw new WorkspaceAccessError("Sign in to Asbir Handoff again.", 401);
  return user;
}

type TargetRow = {
  workspaceId: string;
  workspaceName: string;
  role: WorkspaceRole;
  projectId: string | null;
  projectName: string | null;
};

/**
 * Where this person can capture to: workspaces where they're an owner or designer, their projects, and
 * each project's handoffs with the version number to suggest next. Archived handoffs are left out.
 */
export async function listCaptureTargets(userId: string) {
  const database = getDatabase();
  const rows = (await database
    .prepare(
      `SELECT workspace.id AS "workspaceId", workspace.name AS "workspaceName", workspace_membership.role,
              project.id AS "projectId", project.name AS "projectName"
       FROM workspace_membership
       JOIN workspace ON workspace.id = workspace_membership.workspace_id
       LEFT JOIN project ON project.workspace_id = workspace.id
       WHERE workspace_membership.user_id = ?
       ORDER BY workspace.name, project.name`,
    )
    .all(userId)) as TargetRow[];
  const allowed = rows.filter((row) => isWorkspaceRoleAllowed(row.role, managerRoles));
  const workspaceIds = [...new Set(allowed.map((row) => row.workspaceId))];
  const handoffs = workspaceIds.length
    ? ((await database
      .prepare(
        `SELECT handoff.id, handoff.workspace_id AS "workspaceId", handoff.project_id AS "projectId", handoff.name,
                (SELECT handoff_version.version_label FROM handoff_version
                 WHERE handoff_version.handoff_id = handoff.id AND handoff_version.workspace_id = handoff.workspace_id
                 ORDER BY handoff_version.created_at DESC, handoff_version.id DESC LIMIT 1) AS "latestVersionLabel",
                -- What a "fixes a mistake" capture would compare against: whatever the latest version
                -- compares against, otherwise the version before the latest.
                (SELECT COALESCE(
                   (SELECT base.version_label FROM handoff_version_compare_base
                    JOIN handoff_version base ON base.id = handoff_version_compare_base.base_version_id
                    WHERE handoff_version_compare_base.version_id = latest.id),
                   (SELECT earlier.version_label FROM handoff_version earlier
                    WHERE earlier.handoff_id = handoff.id AND earlier.workspace_id = handoff.workspace_id
                    ORDER BY earlier.created_at DESC, earlier.id DESC OFFSET 1 LIMIT 1))
                 FROM (SELECT handoff_version.id FROM handoff_version
                       WHERE handoff_version.handoff_id = handoff.id AND handoff_version.workspace_id = handoff.workspace_id
                       ORDER BY handoff_version.created_at DESC, handoff_version.id DESC LIMIT 1) latest) AS "fixBaseVersionLabel",
                COALESCE((SELECT MAX(handoff_version.created_at) FROM handoff_version
                 WHERE handoff_version.handoff_id = handoff.id AND handoff_version.workspace_id = handoff.workspace_id), handoff.created_at) AS "updatedAt"
         FROM handoff
         WHERE handoff.workspace_id = ANY(?) AND handoff.archived_at IS NULL
         ORDER BY "updatedAt" DESC`,
      )
      // Wrapped: a lone array argument would be read as the whole parameter list.
      .all([workspaceIds])) as Array<{ id: string; workspaceId: string; projectId: string; name: string; latestVersionLabel: string | null; fixBaseVersionLabel: string | null }>)
    : [];

  // A short fingerprint per project with a logo, so the plugin knows to show it and when it changed.
  const iconVersions = workspaceIds.length
    ? new Map(((await database
      .prepare(
        `SELECT project_icon.project_id AS "projectId", substr(project_icon.sha256, 1, 12) AS "iconVersion"
         FROM project_icon JOIN project ON project.id = project_icon.project_id
         WHERE project.workspace_id = ANY(?)`,
      )
      .all([workspaceIds])) as Array<{ projectId: string; iconVersion: string }>).map((row) => [row.projectId, row.iconVersion]))
    : new Map<string, string>();

  const workspaces = new Map<string, { id: string; name: string; projects: Array<{ id: string; name: string; iconVersion: string | null; handoffs: Array<{ id: string; name: string; latestVersionLabel: string | null; fixBaseVersionLabel: string | null; suggestedVersion: string }> }> }>();
  for (const row of allowed) {
    let workspace = workspaces.get(row.workspaceId);
    if (!workspace) {
      workspace = { id: row.workspaceId, name: row.workspaceName, projects: [] };
      workspaces.set(row.workspaceId, workspace);
    }
    if (!row.projectId || !row.projectName) continue;
    const projectId = row.projectId;
    workspace.projects.push({
      id: projectId,
      name: row.projectName,
      iconVersion: iconVersions.get(projectId) ?? null,
      handoffs: handoffs
        .filter((handoff) => handoff.workspaceId === row.workspaceId && handoff.projectId === projectId)
        .map((handoff) => ({
          id: handoff.id,
          name: handoff.name,
          latestVersionLabel: handoff.latestVersionLabel,
          fixBaseVersionLabel: handoff.fixBaseVersionLabel ?? null,
          suggestedVersion: suggestedVersionNumber(handoff.latestVersionLabel) || "1.0",
        })),
    });
  }
  return [...workspaces.values()];
}

export class CaptureSessionInputError extends Error {
  constructor(message: string, readonly status: 400 | 404) {
    super(message);
  }
}

/**
 * One-time capture token for a project, after checking the person can capture there. Used by the web
 * form (signed in by cookie) and the signed-in plugin, so both follow the same rules.
 */
export async function startCaptureSessionFor(input: {
  userId: string;
  workspaceId: string;
  projectId: string;
  handoffId?: string | null;
  handoffName?: string | null;
  versionLabel: string;
  releaseNote?: string | null;
  fixesCurrentVersion?: boolean;
}) {
  const database = getDatabase();
  const membership = (await database
    .prepare("SELECT role FROM workspace_membership WHERE workspace_id = ? AND user_id = ?")
    .get(input.workspaceId, input.userId)) as { role: WorkspaceRole } | undefined;
  if (!membership) throw new WorkspaceAccessError("Workspace not found.", 404);
  if (!isWorkspaceRoleAllowed(membership.role, managerRoles)) throw new WorkspaceAccessError("Only owners and designers can do this.", 403);
  const project = await database
    .prepare("SELECT 1 FROM project WHERE id = ? AND workspace_id = ?")
    .get(input.projectId, input.workspaceId);
  if (!project) throw new CaptureSessionInputError("Project not found.", 404);
  const handoffId = input.handoffId ?? null;
  if (handoffId && !(await getHandoff({ workspaceId: input.workspaceId, projectId: input.projectId, handoffId }))) {
    throw new CaptureSessionInputError("Handoff not found in this project.", 404);
  }
  const handoffName = handoffId ? null : input.handoffName?.trim() || null;
  if (!handoffId && !handoffName) throw new CaptureSessionInputError("Enter a handoff name for the first capture.", 400);
  if (input.fixesCurrentVersion && !handoffId) throw new CaptureSessionInputError("A new handoff has no version to fix yet.", 400);
  return createCaptureSession({
    workspaceId: input.workspaceId,
    projectId: input.projectId,
    handoffId,
    handoffName,
    versionLabel: input.versionLabel,
    releaseNote: input.releaseNote ?? null,
    fixesCurrentVersion: Boolean(input.fixesCurrentVersion),
    createdBy: input.userId,
  });
}

/**
 * A project's logo for the signed-in plugin: only for projects it could capture to (owners and
 * designers of that workspace), so it shows no more than the project list already does.
 */
export async function pluginProjectIcon(userId: string, projectId: string) {
  const row = (await getDatabase()
    .prepare(
      `SELECT workspace_membership.role, project_icon.content_type AS "contentType", project_icon.bytes, project_icon.sha256
       FROM project
       JOIN workspace_membership ON workspace_membership.workspace_id = project.workspace_id AND workspace_membership.user_id = ?
       JOIN project_icon ON project_icon.project_id = project.id
       WHERE project.id = ?`,
    )
    .get(userId, projectId)) as { role: WorkspaceRole; contentType: string; bytes: Buffer; sha256: string } | undefined;
  if (!row || !isWorkspaceRoleAllowed(row.role, managerRoles)) return null;
  return { contentType: row.contentType, bytes: row.bytes, sha256: row.sha256 };
}
