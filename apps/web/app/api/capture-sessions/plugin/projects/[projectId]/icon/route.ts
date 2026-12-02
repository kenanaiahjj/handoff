import { pluginCorsHeaders, pluginError, pluginJson, pluginProjectIcon, requirePluginUser } from "@/src/server/services/figma-plugin";

type PluginProjectIconRoute = { params: Promise<{ projectId: string }> };

export function OPTIONS() {
  return new Response(null, { status: 204, headers: pluginCorsHeaders });
}

/** The project's logo for the Figma plugin, which signs in with a token rather than a cookie. */
export async function GET(request: Request, context: PluginProjectIconRoute) {
  const { projectId } = await context.params;
  try {
    const user = await requirePluginUser(request);
    const icon = await pluginProjectIcon(user.userId, projectId);
    if (!icon) return pluginJson({ error: "Not found." }, { status: 404 });
    return new Response(new Uint8Array(icon.bytes), {
      headers: {
        ...pluginCorsHeaders,
        "Content-Type": icon.contentType,
        // The plugin asks with ?v=<fingerprint>, so a changed logo is a new address.
        "Cache-Control": "private, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return pluginError(error);
  }
}
