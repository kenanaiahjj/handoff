import { z } from "zod";
import { createPackageImportHandlers } from "@/app/api/uploads/packages/package-import";
import { getDatabase } from "@/src/server/db";
import { readSnapshotSourceMetadata } from "@/src/server/storage/snapshot-store";
import { getSessionForHeaders } from "@/src/server/auth-session";
import { requireProjectMember } from "@/src/server/workspace-access";
import { getUixTransfer } from "@/src/server/services/uix-transfers";

const inputSchema = z.object({
  requestId: z.string().uuid(),
  workspaceId: z.string().trim().min(1).max(200),
  projectId: z.string().trim().min(1).max(200),
  handoffId: z.string().trim().min(1).max(200).nullable(),
  handoffName: z.string().trim().min(1).max(100).nullable(),
  versionLabel: z.string().trim().min(1).max(80),
}).strict().refine((value) => (value.handoffId === null) !== (value.handoffName === null));

function errorResponse(error: unknown) {
  const status = typeof error === "object" && error !== null && "status" in error
    ? Number((error as { status: unknown }).status)
    : 500;
  const message = error instanceof Error ? error.message : "The transfer could not be approved.";
  return Response.json({ error: message }, { status: [400, 401, 403, 404, 409, 410, 413, 415].includes(status) ? status : 500 });
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Send valid approval details." }, { status: 400 });
  }
  const parsed = inputSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Choose a project, handoff, and version label." }, { status: 400 });
  const input = parsed.data;
  const transfer = await getUixTransfer(input.requestId);
  if (!transfer) return Response.json({ error: "This UIX transfer link has expired." }, { status: 410 });
  if (transfer.expiresAt <= new Date().toISOString()) return Response.json({ error: "This UIX transfer link has expired." }, { status: 410 });

  const session = await getSessionForHeaders(request.headers);
  if (!session) return Response.json({ error: "Sign in to approve this transfer." }, { status: 401 });

  const database = getDatabase();
  const reservation = await database.transaction(async () => {
    const current = (await database.prepare("SELECT status, expires_at AS expiresAt FROM uix_transfer_request WHERE id = ? FOR UPDATE").get(input.requestId)) as { status: string; expiresAt: string } | undefined;
    if (!current || current.expiresAt <= new Date().toISOString()) return "expired";
    if (current.status !== "pending") return "used";
    await database.prepare("UPDATE uix_transfer_request SET status = 'authorizing' WHERE id = ? AND status = 'pending'").run(input.requestId);
    return "reserved";
  })();
  if (reservation === "expired") return Response.json({ error: "This UIX transfer link has expired." }, { status: 410 });
  if (reservation !== "reserved") return Response.json({ error: "This UIX transfer has already been approved or declined." }, { status: 409 });

  let uploadId: string | null = null;
  try {
    await requireProjectMember(request, input.workspaceId, input.projectId, { manage: true });
    const handoffName = input.handoffId
      ? null
      : input.handoffName!.trim();
    if (input.handoffId && input.handoffId === transfer.preferredHandoffId && input.projectId !== transfer.preferredProjectId) {
      throw Object.assign(new Error("Choose the project that contains this handoff."), { status: 400 });
    }

    let actualHandoffName = handoffName;
    if (input.handoffId) {
      const handoff = (await database.prepare(
        `SELECT handoff.name,
          (SELECT handoff_version.id FROM handoff_version
           WHERE handoff_version.handoff_id = handoff.id AND handoff_version.workspace_id = handoff.workspace_id
           ORDER BY handoff_version.created_at DESC, handoff_version.id DESC LIMIT 1) AS "latestVersionId"
         FROM handoff WHERE handoff.id = ? AND handoff.workspace_id = ? AND handoff.project_id = ? AND handoff.archived_at IS NULL`,
      ).get(input.handoffId, input.workspaceId, input.projectId)) as { name: string; latestVersionId: string | null } | undefined;
      if (!handoff) throw Object.assign(new Error("Handoff not found."), { status: 404 });
      // Read through the snapshot store: saved captures are moved out of snapshot_json, which is then '{}'.
      const sourceMetadata = handoff.latestVersionId
        ? await readSnapshotSourceMetadata(database, handoff.latestVersionId, input.workspaceId)
        : null;
      if (sourceMetadata?.sourceTool !== "uix") {
        throw Object.assign(new Error("UIX can continue only a Handoff previously created from UIX."), { status: 400 });
      }
      actualHandoffName = handoff.name;
    }

    const handlers = createPackageImportHandlers();
    const intentHeaders = new Headers({ "Content-Type": "application/json" });
    const cookie = request.headers.get("cookie");
    if (cookie) intentHeaders.set("cookie", cookie);
    const intentRequest = new Request(request.url, {
      method: "POST",
      headers: intentHeaders,
      body: JSON.stringify({
        workspaceId: input.workspaceId,
        projectId: input.projectId,
        handoffId: input.handoffId,
        handoffName,
        versionLabel: input.versionLabel,
        releaseNote: "Sent from UIX",
        fileName: transfer.fileName,
        sizeBytes: transfer.sizeBytes,
        sha256: transfer.sha256,
      }),
    });
    const intentResponse = await handlers.createIntent(intentRequest);
    const intent = await intentResponse.json().catch(() => ({})) as { uploadId?: string; error?: string };
    if (!intentResponse.ok || !intent.uploadId) {
      const error = new Error(intent.error || "Handoff could not prepare the upload.") as Error & { status?: number };
      error.status = intentResponse.status;
      throw error;
    }
    uploadId = intent.uploadId;
    const updated = await database.prepare(
      `UPDATE uix_transfer_request SET status = 'approved', approved_by_user_id = ?, workspace_id = ?,
       project_id = ?, handoff_id = ?, handoff_name = ?, version_label = ?, release_note = ?, upload_id = ?, approved_at = ?
       WHERE id = ? AND status = 'authorizing' AND expires_at > ?`,
    ).run(
      session.user.id,
      input.workspaceId,
      input.projectId,
      input.handoffId,
      actualHandoffName,
      input.versionLabel,
      "Sent from UIX",
      uploadId,
      new Date().toISOString(),
      input.requestId,
      new Date().toISOString(),
    );
    if (updated.changes !== 1) throw Object.assign(new Error("This UIX transfer expired before approval finished."), { status: 410 });
    return Response.json({ ok: true, message: "Approved. Return to UIX to finish sending the screens." });
  } catch (error) {
    if (uploadId) await database.prepare("DELETE FROM package_import_upload WHERE id = ? AND finalized_at IS NULL").run(uploadId).catch(() => undefined);
    await database.prepare("UPDATE uix_transfer_request SET status = 'pending' WHERE id = ? AND status = 'authorizing'").run(input.requestId).catch(() => undefined);
    return errorResponse(error);
  }
}
