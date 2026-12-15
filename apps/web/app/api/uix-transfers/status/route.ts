import { getSessionForHeaders } from "@/src/server/auth-session";
import { getUixTransfer } from "@/src/server/services/uix-transfers";
import { requireProjectManagerForUser } from "@/src/server/workspace-access";

export async function GET(request: Request) {
  const session = await getSessionForHeaders(request.headers);
  if (!session) return Response.json({ error: "Sign in to view this UIX transfer." }, { status: 401 });

  const requestId = new URL(request.url).searchParams.get("requestId") || "";
  if (!/^[0-9a-f-]{36}$/i.test(requestId)) return Response.json({ error: "The transfer request ID is invalid." }, { status: 400 });

  const transfer = await getUixTransfer(requestId);
  if (!transfer || transfer.approvedByUserId !== session.user.id) return Response.json({ error: "Transfer not found." }, { status: 404 });
  if (transfer.status !== "complete" && transfer.expiresAt <= new Date().toISOString()) {
    return Response.json({ status: "expired" }, { headers: { "Cache-Control": "no-store" } });
  }
  if (!transfer.workspaceId || !transfer.projectId) return Response.json({ error: "The transfer destination is unavailable." }, { status: 409 });

  try {
    await requireProjectManagerForUser(session.user.id, transfer.workspaceId, transfer.projectId);
  } catch (error) {
    const status = typeof error === "object" && error !== null && "status" in error
      ? Number((error as { status: unknown }).status)
      : 500;
    if (status === 403 || status === 404) {
      return Response.json({ error: "Transfer status is unavailable." }, { status });
    }
    throw error;
  }

  if (transfer.status !== "complete" || !transfer.resultHandoffId || !transfer.resultVersionId) {
    return Response.json({ status: transfer.status }, { headers: { "Cache-Control": "no-store" } });
  }

  const handoffPath = `/projects/${encodeURIComponent(transfer.projectId)}/handoffs/${encodeURIComponent(transfer.resultHandoffId)}?versionId=${encodeURIComponent(transfer.resultVersionId)}`;
  return Response.json({
    status: "complete",
    handoffName: transfer.handoffName,
    handoffPath,
  }, { headers: { "Cache-Control": "no-store" } });
}
