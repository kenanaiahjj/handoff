import { z } from "zod";
import { getDatabase } from "@/src/server/db";
import { getSupabaseStorageUrl, objectStore } from "@/src/server/storage/supabase-object-store";
import { storageBucket } from "@/src/server/storage/object-info";
import { getAuthorizedUixTransfer } from "@/src/server/services/uix-transfers";

const inputSchema = z.object({ requestId: z.string().uuid(), pollSecret: z.string().min(32).max(128) }).strict();

export async function POST(request: Request) {
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "Invalid transfer poll." }, { status: 400 }); }
  const parsed = inputSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Invalid transfer poll." }, { status: 400 });
  const transfer = await getAuthorizedUixTransfer(parsed.data.requestId, parsed.data.pollSecret);
  if (!transfer) return Response.json({ error: "Transfer not found." }, { status: 404 });
  if (transfer.status !== "complete" && transfer.expiresAt <= new Date().toISOString()) {
    return Response.json({ status: "expired" });
  }
  if (transfer.status === "pending" || transfer.status === "authorizing") return Response.json({ status: "pending" });
  if (transfer.status === "denied") return Response.json({ status: "denied" });
  if (transfer.status === "complete") {
    return Response.json({
      status: "complete",
      handoffId: transfer.resultHandoffId,
      versionId: transfer.resultVersionId,
      destination: {
        workspaceId: transfer.workspaceId,
        projectId: transfer.projectId,
        handoffId: transfer.resultHandoffId,
        handoffName: transfer.handoffName,
      },
    });
  }
  if (!transfer.uploadId || !transfer.workspaceId || !transfer.projectId) return Response.json({ error: "The approved upload is incomplete." }, { status: 409 });

  const upload = (await getDatabase().prepare(
    "SELECT object_key AS objectKey, content_type AS contentType, expires_at AS expiresAt FROM package_import_upload WHERE id = ? AND finalized_at IS NULL",
  ).get(transfer.uploadId)) as { objectKey: string; contentType: string; expiresAt: string } | undefined;
  if (!upload || upload.expiresAt <= new Date().toISOString()) return Response.json({ status: "expired" });
  const signed = await objectStore.createSignedUploadUrl(upload.objectKey);
  return Response.json({
    status: "approved",
    upload: {
      storageUrl: getSupabaseStorageUrl(),
      bucket: storageBucket(),
      path: upload.objectKey,
      token: signed.token,
      contentType: upload.contentType,
      expiresAt: upload.expiresAt,
    },
    destination: { workspaceId: transfer.workspaceId, projectId: transfer.projectId, handoffName: transfer.handoffName },
  });
}
