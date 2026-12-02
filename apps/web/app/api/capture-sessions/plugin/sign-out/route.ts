import { revokePluginConnection } from "@/src/server/repositories/figma-plugin-connections";
import { pluginCorsHeaders, pluginJson, requirePluginUser } from "@/src/server/services/figma-plugin";

export function OPTIONS() {
  return new Response(null, { status: 204, headers: pluginCorsHeaders });
}

/** The plugin's Sign out: its token stops working at once. Already signed out counts as done. */
export async function POST(request: Request) {
  const user = await requirePluginUser(request).catch(() => null);
  if (user) await revokePluginConnection({ id: user.connectionId, userId: user.userId });
  return pluginJson({ signedOut: true });
}
