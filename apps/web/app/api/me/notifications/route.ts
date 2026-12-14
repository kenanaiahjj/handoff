import { z } from "zod";
import { slackPreferences } from "@/src/lib/user-preferences";
import { getPreferences, updatePreferences } from "@/src/server/services/user-preferences";
import { getSessionForRequest } from "@/src/server/workspace-access";

/** This person's notification settings (kept for the Figma plugin and older clients; see /api/me/preferences). */
export async function GET(request: Request) {
  const session = await getSessionForRequest(request);
  if (!session) return Response.json({ error: "Sign in to continue." }, { status: 401 });
  const { preferences } = await getPreferences(session.user.id);
  return Response.json({ slack: preferences["notifications.slack"] }, { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(request: Request) {
  const session = await getSessionForRequest(request);
  if (!session) return Response.json({ error: "Sign in to continue." }, { status: 401 });
  const parsed = z.object({ slack: z.enum(slackPreferences) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Choose all, mentions or off." }, { status: 400 });
  const { preferences } = await updatePreferences(session.user.id, { "notifications.slack": parsed.data.slack });
  return Response.json({ slack: preferences["notifications.slack"] });
}
