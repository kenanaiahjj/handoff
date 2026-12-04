import { randomUUID } from "node:crypto";
import { newReviewLinkCode, reviewPath } from "../../lib/review-links.ts";
import type { PostgresDatabase } from "../db";
import { hashHandoffInviteToken, normalizeInviteEmail, type HandoffInviteRole, type HandoffSharingMode } from "./handoff-sharing.ts";

type HandoffSharingDatabase = PostgresDatabase;

export async function updateHandoffSharingModeInDatabase(
  database: HandoffSharingDatabase,
  input: {
    workspaceId: string;
    projectId: string;
    handoffId: string;
    mode: HandoffSharingMode;
    revokePublicLink?: boolean;
  },
) {
  if (input.revokePublicLink) {
    if (input.mode !== "workspace") return false;
    // A new share id and link code: every old address, readable or not, stops working.
    const newShareId = randomUUID();
    const newLinkCode = newReviewLinkCode();
    const revokedAt = new Date().toISOString();
    const revoke = database.transaction(async () => {
      const result = (await database
        .prepare(
          `UPDATE handoff SET sharing_mode = 'workspace', review_share_id = ?, review_link_code = ?
           WHERE id = ? AND workspace_id = ? AND project_id = ?
             AND sharing_mode = 'anyone' AND review_share_id IS NOT NULL
             AND published_version_id IS NOT NULL`,
        )
        .run(newShareId, newLinkCode, input.handoffId, input.workspaceId, input.projectId));
      if (result.changes !== 1) return false;

      (await database
        .prepare(
          `UPDATE handoff_invite SET revoked_at = ?
           WHERE workspace_id = ? AND handoff_id = ? AND revoked_at IS NULL`,
        )
        .run(revokedAt, input.workspaceId, input.handoffId));
      return true;
    });
    return revoke();
  }

  const result = (await database
    .prepare(
      `UPDATE handoff SET sharing_mode = ?
       WHERE id = ? AND workspace_id = ? AND project_id = ?`,
    )
    .run(input.mode, input.handoffId, input.workspaceId, input.projectId));
  return result.changes === 1;
}

export async function createHandoffInviteInDatabase(
  database: HandoffSharingDatabase,
  input: {
    id?: string;
    workspaceId: string;
    projectId: string;
    handoffId: string;
    email: string;
    role?: HandoffInviteRole;
    token: string;
    expiresAt: string | null;
    invitedByUserId: string;
    createdAt?: string;
  },
) {
  const now = input.createdAt ?? new Date().toISOString();
  const id = input.id ?? randomUUID();
  const email = normalizeInviteEmail(input.email);
  const insert = database.transaction(async () => {
    const handoff = (await database
      .prepare(
        `SELECT name, review_share_id AS reviewShareId, review_link_code AS reviewLinkCode
         FROM handoff
         WHERE id = ? AND workspace_id = ? AND project_id = ?
           AND sharing_mode = 'invited'
           AND review_share_id IS NOT NULL AND published_version_id IS NOT NULL
         FOR UPDATE`,
      )
      .get(input.handoffId, input.workspaceId, input.projectId)) as { name: string; reviewShareId: string; reviewLinkCode: string | null } | undefined;
    if (!handoff) return null;

    (await database
      .prepare(
        `UPDATE handoff_invite SET revoked_at = ?
         WHERE workspace_id = ? AND handoff_id = ? AND email = ? AND revoked_at IS NULL`,
      )
      .run(now, input.workspaceId, input.handoffId, email));

    (await database
      .prepare(
        `INSERT INTO handoff_invite
          (id, workspace_id, handoff_id, email, role, token_hash, expires_at,
           invited_by_user_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.workspaceId,
        input.handoffId,
        email,
        input.role ?? "exec",
        hashHandoffInviteToken(input.token),
        input.expiresAt,
        input.invitedByUserId,
        now,
      ));

    return {
      id,
      email,
      role: input.role ?? "exec",
      reviewShareId: handoff.reviewShareId,
      reviewPath: reviewPath(handoff),
      expiresAt: input.expiresAt,
      createdAt: now,
    };
  });

  return insert();
}

export async function listHandoffInvitesInDatabase(
  database: HandoffSharingDatabase,
  input: { workspaceId: string; handoffId: string; now?: string },
) {
  return (await database
    .prepare(
      `SELECT id, email, role, expires_at AS expiresAt, created_at AS createdAt
       FROM handoff_invite
       WHERE workspace_id = ? AND handoff_id = ? AND revoked_at IS NULL
         AND (expires_at IS NULL OR expires_at > ?)
       ORDER BY created_at DESC, id DESC`,
    )
    .all(input.workspaceId, input.handoffId, input.now ?? new Date().toISOString())) as Array<{
      id: string;
      email: string;
      role: HandoffInviteRole;
      expiresAt: string | null;
      createdAt: string;
    }>;
}

export async function revokeHandoffInviteInDatabase(
  database: HandoffSharingDatabase,
  input: { workspaceId: string; projectId: string; handoffId: string; inviteId: string; revokedAt?: string },
) {
  const result = (await database
    .prepare(
      `UPDATE handoff_invite SET revoked_at = ?
       WHERE id = ? AND workspace_id = ? AND handoff_id = ? AND revoked_at IS NULL
         AND EXISTS (
           SELECT 1 FROM handoff
           WHERE handoff.id = handoff_invite.handoff_id
             AND handoff.workspace_id = handoff_invite.workspace_id
             AND handoff.project_id = ?
         )`,
    )
    .run(input.revokedAt ?? new Date().toISOString(), input.inviteId, input.workspaceId, input.handoffId, input.projectId));
  return result.changes === 1;
}

export async function getHandoffInviteByTokenInDatabase(
  database: HandoffSharingDatabase,
  shareId: string,
  token: string,
  now = new Date().toISOString(),
) {
  return (await database
    .prepare(
      `SELECT handoff_invite.id, handoff_invite.workspace_id AS workspaceId,
              handoff_invite.handoff_id AS handoffId, handoff_invite.email, handoff_invite.role,
              handoff_invite.token_hash AS tokenHash,
              handoff_invite.expires_at AS expiresAt,
              handoff_invite.revoked_at AS revokedAt
       FROM handoff_invite
       JOIN handoff ON handoff.id = handoff_invite.handoff_id
         AND handoff.workspace_id = handoff_invite.workspace_id
       WHERE handoff.review_share_id = ? AND handoff_invite.token_hash = ?
         AND handoff.sharing_mode = 'invited'
         AND handoff.published_version_id IS NOT NULL
         AND handoff_invite.revoked_at IS NULL
         AND (handoff_invite.expires_at IS NULL OR handoff_invite.expires_at > ?)`,
    )
    .get(shareId, hashHandoffInviteToken(token), now)) as {
      id: string;
      workspaceId: string;
      handoffId: string;
      email: string;
      role: HandoffInviteRole;
      tokenHash: string;
      expiresAt: string | null;
      revokedAt: string | null;
    } | undefined ?? null;
}
