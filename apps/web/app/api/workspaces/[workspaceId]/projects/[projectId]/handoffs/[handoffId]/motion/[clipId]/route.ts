import { createMotionClipHandlers } from "@/src/server/services/motion-clip-handlers";

type MotionClipRoute = RouteContext<"/api/workspaces/[workspaceId]/projects/[projectId]/handoffs/[handoffId]/motion/[clipId]">;
const handlers = createMotionClipHandlers();

/** Edits a clip's title, note and prototype link. */
export async function PATCH(request: Request, context: MotionClipRoute) {
  const { clipId, ...params } = await context.params;
  return handlers.update(request, params, clipId);
}

/** Takes a clip off the latest version; older versions keep showing it. */
export async function DELETE(request: Request, context: MotionClipRoute) {
  const { clipId, ...params } = await context.params;
  return handlers.remove(request, params, clipId);
}
