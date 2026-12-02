import { z } from "zod";
import { getSessionForHeaders } from "@/src/server/auth-session";
import { answerConnectRequest } from "@/src/server/repositories/figma-plugin-connections";

const answerSchema = z.object({ requestId: z.string().uuid(), allow: z.boolean() });

/** Allow or Cancel on /plugin/connect, from the signed-in browser. */
export async function POST(request: Request) {
  const session = await getSessionForHeaders(request.headers);
  if (!session) return Response.json({ error: "Sign in to continue." }, { status: 401 });
  const parsed = answerSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Click Sign in in Figma again." }, { status: 400 });
  const answered = await answerConnectRequest({ id: parsed.data.requestId, userId: session.user.id, allow: parsed.data.allow });
  if (!answered) return Response.json({ error: "This sign-in link has expired. Click Sign in in Figma again." }, { status: 410 });
  return Response.json({ ok: true });
}
