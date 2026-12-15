import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getDatabase } from "@/src/server/db";
import { publicOrigin } from "@/src/server/mcp/urls";
import {
  createPollSecret,
  createTransferCode,
  hashPollSecret,
  UIX_TRANSFER_LIFETIME_MS,
} from "@/src/server/services/uix-transfers";

const requestSchema = z.object({
  sourceProjectName: z.string().trim().min(1).max(120),
  fileName: z.string().trim().min(1).max(255),
  sizeBytes: z.number().int().positive().max(100_000_000),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  screenCount: z.number().int().positive().max(2000),
  preferredWorkspaceId: z.string().trim().min(1).max(200).nullable().optional(),
  preferredProjectId: z.string().trim().min(1).max(200).nullable().optional(),
  preferredHandoffId: z.string().trim().min(1).max(200).nullable().optional(),
}).strict();

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Send valid UIX transfer details." }, { status: 400 });
  }
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "The UIX transfer details are invalid." }, { status: 400 });

  const now = new Date();
  const createdAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + UIX_TRANSFER_LIFETIME_MS).toISOString();
  const id = randomUUID();
  const pollSecret = createPollSecret();
  const code = createTransferCode();
  const input = parsed.data;
  const database = getDatabase();

  await database.prepare(
    `DELETE FROM uix_transfer_request
     WHERE expires_at <= ?`,
  ).run(createdAt);
  await database.prepare(
    `INSERT INTO uix_transfer_request
      (id, poll_secret_hash, code, source_project_name, screen_count, file_name, size_bytes, sha256,
       preferred_workspace_id, preferred_project_id, preferred_handoff_id, status, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
  ).run(
    id,
    hashPollSecret(pollSecret),
    code,
    input.sourceProjectName,
    input.screenCount,
    input.fileName,
    input.sizeBytes,
    input.sha256,
    input.preferredWorkspaceId ?? null,
    input.preferredProjectId ?? null,
    input.preferredHandoffId ?? null,
    expiresAt,
    createdAt,
  );

  const authorizationUrl = new URL("/uix-transfer", publicOrigin());
  authorizationUrl.searchParams.set("request", id);
  return Response.json({ requestId: id, pollSecret, code, authorizationUrl: authorizationUrl.toString(), expiresAt }, { status: 201 });
}
