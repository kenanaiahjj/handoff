import { z } from "zod";
import { getVersionRecord } from "@/src/server/repositories/versions";
import { listStamps, setStamp } from "@/src/server/services/canvas-flows";
import { requireHandoffAccess, WorkspaceAccessError } from "@/src/server/workspace-access";

type StampsRoute = RouteContext<"/api/workspaces/[workspaceId]/projects/[projectId]/handoffs/[handoffId]/versions/[versionId]/stamps">;

const stampSchema = z.object({
  screenId: z.string().min(1).max(200),
  stamp: z.enum(["approved", "needs_work", "question"]).nullable(),
});

function failure(error: unknown) {
  if (error instanceof WorkspaceAccessError) return Response.json({ error: error.message }, { status: error.status });
  if (error instanceof Error && /screen_stamp/.test(error.message)) return Response.json({ error: "Stamps aren’t set up yet." }, { status: 503 });
  throw error;
}

async function versionOfHandoff(workspaceId: string, handoffId: string, versionId: string) {
  const version = await getVersionRecord({ workspaceId, versionId });
  return version?.handoffId === handoffId;
}

/** Everyone's stamps on this version's screens. */
export async function GET(request: Request, context: StampsRoute) {
  const { workspaceId, handoffId, versionId } = await context.params;
  try {
    const access = await requireHandoffAccess(request, { workspaceId, handoffId });
    if (!(await versionOfHandoff(workspaceId, handoffId, versionId))) return Response.json({ error: "Handoff version not found." }, { status: 404 });
    return Response.json({ stamps: await listStamps(versionId), me: access.userId }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error);
  }
}

/** Sets or clears your stamp on a screen. Anyone who can open the handoff can stamp. */
export async function PUT(request: Request, context: StampsRoute) {
  const { workspaceId, handoffId, versionId } = await context.params;
  try {
    const access = await requireHandoffAccess(request, { workspaceId, handoffId });
    if (!(await versionOfHandoff(workspaceId, handoffId, versionId))) return Response.json({ error: "Handoff version not found." }, { status: 404 });
    const parsed = stampSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return Response.json({ error: "Choose a stamp." }, { status: 400 });
    await setStamp({ versionId, screenId: parsed.data.screenId, userId: access.userId, stamp: parsed.data.stamp });
    return Response.json({ stamps: await listStamps(versionId), me: access.userId });
  } catch (error) {
    return failure(error);
  }
}
