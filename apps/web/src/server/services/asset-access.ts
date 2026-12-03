import { getDatabase } from "../db";
import { isWorkspaceRoleAllowed, workspaceRoles } from "./workspace-role-policy";
import { visibleHandoffIds } from "./review-visibility";
import type { AssetResponseInput } from "./asset-response";

export type AssetForViewer =
  | { ok: true; asset: AssetResponseInput & { id: string; workspaceId: string; versionId: string } }
  | { ok: false; status: 403 | 404; error: string };

/**
 * Whether this signed-in person may load an image or file, with the same rules and answers as
 * before: the asset must exist, they must be a member of its workspace, and a reviewer, developer
 * or QA must be able to see at least one handoff whose versions use it (images are shared between
 * versions). The asset and the membership come from one query, so a canvas loading many images
 * at once asks the database half as often.
 */
export async function findAssetForViewer(objectKey: string, viewer: { id: string; email: string }): Promise<AssetForViewer> {
  const database = getDatabase();
  const row = (await database
    .prepare(
      `SELECT handoff_asset.id, handoff_asset.workspace_id AS workspaceId,
              handoff_asset.handoff_version_id AS versionId,
              handoff_asset.object_key AS objectKey,
              handoff_asset.file_name AS fileName,
              handoff_asset.content_type AS contentType,
              handoff_asset.size_bytes AS sizeBytes,
              handoff_asset.sha256,
              workspace_membership.role
       FROM handoff_asset
       LEFT JOIN workspace_membership ON workspace_membership.workspace_id = handoff_asset.workspace_id
         AND workspace_membership.user_id = ?
       WHERE handoff_asset.object_key = ?
       LIMIT 1`,
    )
    .get(viewer.id, objectKey)) as
    | { id: string; workspaceId: string; versionId: string; objectKey: string; fileName: string; contentType: string; sizeBytes: number; sha256: string; role: string | null }
    | undefined;

  if (!row) return { ok: false, status: 404, error: "Asset not found." };
  const { role, ...asset } = row;
  if (!role) return { ok: false, status: 404, error: "Workspace not found." };
  if (!isWorkspaceRoleAllowed(role, workspaceRoles as readonly string[])) {
    return { ok: false, status: 403, error: "Only owners and designers can do this." };
  }

  const visible = (await visibleHandoffIds(asset.workspaceId, { id: viewer.id, email: viewer.email, role }));
  if (visible) {
    const handoffIds = (await database
      .prepare(
        `SELECT DISTINCT handoff_version.handoff_id AS handoffId
         FROM handoff_asset
         JOIN handoff_version ON handoff_version.id = handoff_asset.handoff_version_id
         WHERE handoff_asset.object_key = ? AND handoff_asset.workspace_id = ?`,
      )
      .all(objectKey, asset.workspaceId)) as Array<{ handoffId: string }>;
    if (!handoffIds.some((entry) => visible.has(entry.handoffId))) return { ok: false, status: 404, error: "Asset not found." };
  }

  return { ok: true, asset };
}
