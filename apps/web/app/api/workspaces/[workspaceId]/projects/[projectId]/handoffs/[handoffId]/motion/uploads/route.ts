import { createMotionClipHandlers } from "@/src/server/services/motion-clip-handlers";

type MotionUploadRoute = RouteContext<"/api/workspaces/[workspaceId]/projects/[projectId]/handoffs/[handoffId]/motion/uploads">;
const handlers = createMotionClipHandlers();

/** Starts a recording upload: returns signed Storage upload URLs for the video and its poster. */
export async function POST(request: Request, context: MotionUploadRoute) {
  return handlers.createUpload(request, await context.params);
}
