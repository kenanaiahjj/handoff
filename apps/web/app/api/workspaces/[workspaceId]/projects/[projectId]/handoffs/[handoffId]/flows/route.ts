import { z } from "zod";
import { createFlow, deleteFlow, listFlows, updateFlowLabel } from "@/src/server/services/canvas-flows";
import { requireHandoffAccess, WorkspaceAccessError } from "@/src/server/workspace-access";

type FlowsRoute = RouteContext<"/api/workspaces/[workspaceId]/projects/[projectId]/handoffs/[handoffId]/flows">;

const createSchema = z.object({
  fromScreenId: z.string().min(1).max(200),
  toScreenId: z.string().min(1).max(200),
  label: z.string().trim().max(80).default(""),
});
const updateSchema = z.object({ id: z.string().min(1).max(64), label: z.string().trim().max(80) });
const deleteSchema = z.object({ id: z.string().min(1).max(64) });

function failure(error: unknown) {
  if (error instanceof WorkspaceAccessError) return Response.json({ error: error.message }, { status: error.status });
  if (error instanceof Error && /canvas_flow/.test(error.message)) return Response.json({ error: "Flows aren’t set up yet." }, { status: 503 });
  throw error;
}

/** The flow arrows on this handoff's canvas: which screen leads to which. */
export async function GET(request: Request, context: FlowsRoute) {
  const { workspaceId, handoffId } = await context.params;
  try {
    await requireHandoffAccess(request, { workspaceId, handoffId });
    return Response.json({ flows: await listFlows(handoffId) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error);
  }
}

/** Draws an arrow from one screen to another (designers and owners). */
export async function POST(request: Request, context: FlowsRoute) {
  const { workspaceId, handoffId } = await context.params;
  try {
    const access = await requireHandoffAccess(request, { workspaceId, handoffId, manage: true });
    const parsed = createSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success || parsed.data.fromScreenId === parsed.data.toScreenId) return Response.json({ error: "Pick two different screens." }, { status: 400 });
    (await createFlow({ handoffId, ...parsed.data, userId: access.userId }));
    return Response.json({ flows: await listFlows(handoffId) }, { status: 201 });
  } catch (error) {
    return failure(error);
  }
}

/** Renames an arrow's label. */
export async function PATCH(request: Request, context: FlowsRoute) {
  const { workspaceId, handoffId } = await context.params;
  try {
    await requireHandoffAccess(request, { workspaceId, handoffId, manage: true });
    const parsed = updateSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return Response.json({ error: "Enter a shorter label." }, { status: 400 });
    (await updateFlowLabel(handoffId, parsed.data.id, parsed.data.label));
    return Response.json({ flows: await listFlows(handoffId) });
  } catch (error) {
    return failure(error);
  }
}

/** Removes an arrow. */
export async function DELETE(request: Request, context: FlowsRoute) {
  const { workspaceId, handoffId } = await context.params;
  try {
    await requireHandoffAccess(request, { workspaceId, handoffId, manage: true });
    const parsed = deleteSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return Response.json({ error: "Choose an arrow." }, { status: 400 });
    (await deleteFlow(handoffId, parsed.data.id));
    return Response.json({ flows: await listFlows(handoffId) });
  } catch (error) {
    return failure(error);
  }
}
