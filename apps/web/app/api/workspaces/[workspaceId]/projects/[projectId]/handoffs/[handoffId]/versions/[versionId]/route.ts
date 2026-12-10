import { z } from "zod";
import { getDatabase } from "@/src/server/db";
import { getHandoff } from "@/src/server/repositories/handoffs";
import { deleteHandoffVersion } from "@/src/server/repositories/versions";
import { CompareBaseError, setCompareBase } from "@/src/server/services/version-compare-base";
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

const compareBaseSchema = z.object({ compareBaseVersionId: z.string().min(1).nullable() });

/** "Compare against…" from the version menu: which older version this one is compared with by default. */
export async function PATCH(request: Request, context: VersionRoute) {
  const { workspaceId, projectId, handoffId, versionId } = await context.params;
  let body: unknown;
  try { body = await request.json(); }
  catch { return Response.json({ error: "Choose a version to compare against." }, { status: 400 }); }
  const parsed = compareBaseSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Choose a version to compare against." }, { status: 400 });

  try {
    const access = await requireWorkspaceRoleStrict(request, workspaceId, ["owner", "designer"]);
    if (!(await getHandoff({ workspaceId, projectId, handoffId }))) {
      return Response.json({ error: "Handoff not found." }, { status: 404 });
    }
    const saved = await setCompareBase(getDatabase(), {
      workspaceId,
      handoffId,
      versionId,
      baseVersionId: parsed.data.compareBaseVersionId,
      userId: access.userId,
    });
    return Response.json(saved, { status: 200 });
  } catch (error) {
    if (error instanceof WorkspaceAccessError || error instanceof CompareBaseError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
}
