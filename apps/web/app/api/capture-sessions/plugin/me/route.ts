import { listCaptureTargets, pluginCorsHeaders, pluginError, pluginJson, requirePluginUser } from "@/src/server/services/figma-plugin";

export function OPTIONS() {
  return new Response(null, { status: 204, headers: pluginCorsHeaders });
}

/** Who the plugin is signed in as, and the workspaces, projects and handoffs they can capture into. */
export async function GET(request: Request) {
  try {
    const user = await requirePluginUser(request);
    const workspaces = await listCaptureTargets(user.userId);
    return pluginJson({ user: { name: user.name, email: user.email }, workspaces });
  } catch (error) {
    return pluginError(error);
  }
}
