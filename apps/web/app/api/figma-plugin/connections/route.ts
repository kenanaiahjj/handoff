import { z } from "zod";
import { getSessionForHeaders } from "@/src/server/auth-session";
import { listPluginConnections, revokePluginConnection } from "@/src/server/repositories/figma-plugin-connections";

/** Your signed-in copies of the Figma plugin. */
export async function GET(request: Request) {
  const session = await getSessionForHeaders(request.headers);
  if (!session) return Response.json({ error: "Sign in to continue." }, { status: 401 });
  return Response.json({ connections: await listPluginConnections(session.user.id) }, { headers: { "Cache-Control": "no-store" } });
}

const revokeSchema = z.object({ id: z.string().uuid() });

/** Sign one of them out. It stops working on its next request. */
export async function DELETE(request: Request) {
  const session = await getSessionForHeaders(request.headers);
  if (!session) return Response.json({ error: "Sign in to continue." }, { status: 401 });
  const parsed = revokeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Pick a plugin sign-in to remove." }, { status: 400 });
  const revoked = await revokePluginConnection({ id: parsed.data.id, userId: session.user.id });
  if (!revoked) return Response.json({ error: "That sign-in is already gone." }, { status: 404 });
  return Response.json({ ok: true });
}
