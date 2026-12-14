import { createMotionClipHandlers } from "@/src/server/services/motion-clip-handlers";

type MotionFinalizeRoute = RouteContext<"/api/workspaces/[workspaceId]/projects/[projectId]/handoffs/[handoffId]/motion/uploads/[clipId]/finalize">;
const handlers = createMotionClipHandlers();

/** Checks the uploaded files and puts the clip on the latest version. */
export async function POST(request: Request, context: MotionFinalizeRoute) {
  const { clipId, ...params } = await context.params;
  return handlers.finalize(request, params, clipId);
}
