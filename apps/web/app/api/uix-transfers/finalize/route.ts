import { z } from "zod";
import { after } from "next/server";
import { createPackageImportHandlers } from "@/app/api/uploads/packages/package-import";
import { getDatabase } from "@/src/server/db";
import { getAuthorizedUixTransfer } from "@/src/server/services/uix-transfers";
import { notifyNewVersion } from "@/src/server/services/slack";
import { requireProjectManagerForUser } from "@/src/server/workspace-access";

export const maxDuration = 300;

const inputSchema = z.object({ requestId: z.string().uuid(), pollSecret: z.string().min(32).max(128) }).strict();

export async function POST(request: Request) {
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "Invalid transfer finalization." }, { status: 400 }); }
  const parsed = inputSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Invalid transfer finalization." }, { status: 400 });
  const transfer = await getAuthorizedUixTransfer(parsed.data.requestId, parsed.data.pollSecret);
  if (!transfer) return Response.json({ error: "Transfer not found." }, { status: 404 });
  if (transfer.status === "complete") {
    return Response.json({ handoffId: transfer.resultHandoffId, versionId: transfer.resultVersionId });
  }
  if (transfer.status !== "approved" || !transfer.approvedByUserId || !transfer.uploadId || !transfer.workspaceId || !transfer.projectId) {
    return Response.json({ error: "Approve this transfer before uploading its screens." }, { status: 409 });
  }
  if (transfer.expiresAt <= new Date().toISOString()) return Response.json({ error: "This UIX transfer expired." }, { status: 410 });

  const handlers = createPackageImportHandlers({
    requireProjectMember: async (_request, workspaceId, projectId) =>
      requireProjectManagerForUser(transfer.approvedByUserId!, workspaceId, projectId),
  });
  const outcome = await handlers.finalize(request, transfer.uploadId);
  if (!outcome.response.ok) return outcome.response;
  const result = await outcome.response.json() as { handoffId?: string; versionId?: string };
  if (!result.handoffId || !result.versionId) return Response.json({ error: "Handoff did not return a completed version." }, { status: 502 });

  const now = new Date().toISOString();
  const updated = await getDatabase().prepare(
    `UPDATE uix_transfer_request SET status = 'complete', completed_at = ?, result_handoff_id = ?, result_version_id = ?
     WHERE id = ? AND status = 'approved'`,
  ).run(now, result.handoffId, result.versionId, transfer.id);
  if (updated.changes !== 1) {
    const current = await getAuthorizedUixTransfer(transfer.id, parsed.data.pollSecret);
    if (current?.status === "complete") return Response.json({ handoffId: current.resultHandoffId, versionId: current.resultVersionId });
    return Response.json({ error: "The UIX transfer could not be completed safely." }, { status: 409 });
  }
  if (outcome.created) after(() => notifyNewVersion(outcome.created!).catch((error) => console.warn("[slack]", error)));
  return Response.json({
    handoffId: result.handoffId,
    versionId: result.versionId,
    destination: {
      workspaceId: transfer.workspaceId,
      projectId: transfer.projectId,
      handoffId: result.handoffId,
      handoffName: transfer.handoffName,
    },
  });
}
