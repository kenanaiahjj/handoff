import { getSessionForHeaders } from "@/src/server/auth-session";
import { getDatabase } from "@/src/server/db";

export async function POST(request: Request) {
  const session = await getSessionForHeaders(request.headers);
  if (!session) return Response.json({ error: "Sign in to decline this transfer." }, { status: 401 });
  const manager = await getDatabase().prepare(
    "SELECT 1 FROM workspace_membership WHERE user_id = ? AND role IN ('owner', 'designer') LIMIT 1",
  ).get(session.user.id);
  if (!manager) return Response.json({ error: "Only owners and designers can approve or decline UIX transfers." }, { status: 403 });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "Send a transfer request ID." }, { status: 400 }); }
  const id = typeof body === "object" && body !== null && "requestId" in body ? String((body as { requestId: unknown }).requestId) : "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: "The transfer request ID is invalid." }, { status: 400 });
  const now = new Date().toISOString();
  const result = await getDatabase().prepare(
    `UPDATE uix_transfer_request SET status = 'denied', denied_at = ?
     WHERE id = ? AND status = 'pending' AND expires_at > ?`,
  ).run(now, id, now);
  if (result.changes !== 1) return Response.json({ error: "This UIX transfer is already handled or has expired." }, { status: 409 });
  return Response.json({ ok: true });
}
