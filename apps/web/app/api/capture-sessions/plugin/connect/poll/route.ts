import { z } from "zod";
import { pollConnectRequest } from "@/src/server/repositories/figma-plugin-connections";
import { pluginCorsHeaders, pluginJson } from "@/src/server/services/figma-plugin";

const pollSchema = z.object({ requestId: z.string().uuid(), pollSecret: z.string().min(20).max(200) });

export function OPTIONS() {
  return new Response(null, { status: 204, headers: pluginCorsHeaders });
}

/** The plugin asks every couple of seconds whether the person clicked Allow. The token comes back once. */
export async function POST(request: Request) {
  const parsed = pollSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return pluginJson({ error: "Start signing in again from the plugin." }, { status: 400 });
  const result = await pollConnectRequest({ id: parsed.data.requestId, pollSecret: parsed.data.pollSecret });
  if (result.status === "approved") {
    return pluginJson({ status: "approved", token: result.token, user: { name: result.user.name, email: result.user.email } });
  }
  return pluginJson({ status: result.status === "unknown" || result.status === "claimed" ? "expired" : result.status });
}
