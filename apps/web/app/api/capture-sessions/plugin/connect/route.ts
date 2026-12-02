import { startConnectRequest } from "@/src/server/repositories/figma-plugin-connections";
import { pluginCorsHeaders, pluginJson } from "@/src/server/services/figma-plugin";

export function OPTIONS() {
  return new Response(null, { status: 204, headers: pluginCorsHeaders });
}

/**
 * The plugin's Sign in button. Returns a request to open in the browser (/plugin/connect?request=…),
 * a code to show so the person can match it there, and a poll secret only the plugin keeps.
 */
export async function POST() {
  const request = await startConnectRequest();
  return pluginJson({ requestId: request.id, pollSecret: request.pollSecret, code: request.code, expiresAt: request.expiresAt }, { status: 201 });
}
