import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { getDatabase } from "../db";

export const UIX_TRANSFER_LIFETIME_MS = 15 * 60 * 1000;

export type UixTransfer = {
  id: string;
  pollSecretHash: string;
  code: string;
  sourceProjectName: string;
  screenCount: number;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  preferredWorkspaceId: string | null;
  preferredProjectId: string | null;
  preferredHandoffId: string | null;
  status: "pending" | "authorizing" | "approved" | "denied" | "complete";
  approvedByUserId: string | null;
  workspaceId: string | null;
  projectId: string | null;
  handoffId: string | null;
  handoffName: string | null;
  versionLabel: string | null;
  releaseNote: string | null;
  uploadId: string | null;
  completedAt: string | null;
  resultHandoffId: string | null;
  resultVersionId: string | null;
  expiresAt: string;
};

export function createPollSecret() {
  return randomBytes(32).toString("base64url");
}

export function hashPollSecret(secret: string) {
  return createHash("sha256").update(secret).digest("hex");
}

export function pollSecretMatches(secret: string, expectedHash: string) {
  const actual = Buffer.from(hashPollSecret(secret), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function createTransferCode() {
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  const bytes = randomBytes(8);
  return `${Array.from(bytes.subarray(0, 4), (byte) => alphabet[byte % alphabet.length]).join("")}-${Array.from(bytes.subarray(4), (byte) => alphabet[byte % alphabet.length]).join("")}`;
}

const transferSelect = `SELECT id, poll_secret_hash AS "pollSecretHash", code,
  source_project_name AS "sourceProjectName", screen_count AS "screenCount", file_name AS "fileName", size_bytes AS "sizeBytes", sha256,
  preferred_workspace_id AS "preferredWorkspaceId", preferred_project_id AS "preferredProjectId",
  preferred_handoff_id AS "preferredHandoffId", status,
  approved_by_user_id AS "approvedByUserId", workspace_id AS "workspaceId", project_id AS "projectId",
  handoff_id AS "handoffId", handoff_name AS "handoffName", version_label AS "versionLabel",
  release_note AS "releaseNote", upload_id AS "uploadId", completed_at AS "completedAt",
  result_handoff_id AS "resultHandoffId", result_version_id AS "resultVersionId", expires_at AS "expiresAt"
  FROM uix_transfer_request`;

export async function getUixTransfer(id: string) {
  return (await getDatabase().prepare(`${transferSelect} WHERE id = ?`).get(id)) as UixTransfer | undefined;
}

export async function getAuthorizedUixTransfer(id: string, secret: string) {
  const transfer = await getUixTransfer(id);
  if (!transfer || !pollSecretMatches(secret, transfer.pollSecretHash)) return null;
  return transfer;
}
