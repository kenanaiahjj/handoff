import { deleteHandoffVersion } from "@/src/server/repositories/versions";
import { deleteObjectsOrQueue } from "@/src/server/services/storage-delete-queue";
import { requireWorkspaceRoleStrict, WorkspaceAccessError } from "@/src/server/workspace-access";

type VersionRoute = { params: Promise<{ workspaceId: string; projectId: string; handoffId: string; versionId: string }> };

export async function DELETE(request: Request, context: VersionRoute) {
  const { workspaceId, projectId, handoffId, versionId } = await context.params;

  try {
    await requireWorkspaceRoleStrict(request, workspaceId, ["owner", "designer"]);
    const deleted = await deleteHandoffVersion({ workspaceId, projectId, handoffId, versionId });
    if (!deleted) return Response.json({ error: "Handoff version not found." }, { status: 404 });

    const cleanupPending = await deleteObjectsOrQueue(deleted.unreferencedObjectKeys);
    return Response.json({ ...deleted, cleanupPending }, { status: 200 });
  } catch (error) {
    if (error instanceof WorkspaceAccessError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
}
