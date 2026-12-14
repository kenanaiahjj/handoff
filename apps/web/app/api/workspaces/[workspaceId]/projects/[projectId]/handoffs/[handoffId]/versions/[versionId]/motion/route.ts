import { createMotionClipHandlers } from "@/src/server/services/motion-clip-handlers";

type MotionListRoute = RouteContext<"/api/workspaces/[workspaceId]/projects/[projectId]/handoffs/[handoffId]/versions/[versionId]/motion">;
const handlers = createMotionClipHandlers();

/** The motion clips this version shows, with short-lived signed video and poster URLs. */
export async function GET(request: Request, context: MotionListRoute) {
  return handlers.list(request, await context.params);
}
