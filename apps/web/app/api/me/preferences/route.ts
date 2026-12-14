import { getPreferences, updatePreferences } from "@/src/server/services/user-preferences";
import { getSessionForRequest } from "@/src/server/workspace-access";

/** This person's preferences, defaults filled in, and whether their account has any saved yet. */
export async function GET(request: Request) {
  const session = await getSessionForRequest(request);
  if (!session) return Response.json({ error: "Sign in to continue." }, { status: 401 });
  return Response.json(await getPreferences(session.user.id), { headers: { "Cache-Control": "no-store" } });
}

/** Saves some preferences (unknown keys and values that aren't allowed are ignored); answers with all of them. */
export async function PATCH(request: Request) {
  const session = await getSessionForRequest(request);
  if (!session) return Response.json({ error: "Sign in to continue." }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "Send the preferences to change." }, { status: 400 });
  return Response.json(await updatePreferences(session.user.id, body), { headers: { "Cache-Control": "no-store" } });
}
