import { createMotionClipHandlers } from "@/src/server/services/motion-clip-handlers";

type MotionRoute = RouteContext<"/api/workspaces/[workspaceId]/projects/[projectId]/handoffs/[handoffId]/motion">;
const handlers = createMotionClipHandlers();

/** Adds a clip that's only a link to a coded prototype (designers and owners, latest version). */
export async function POST(request: Request, context: MotionRoute) {
  return handlers.createLink(request, await context.params);
}
