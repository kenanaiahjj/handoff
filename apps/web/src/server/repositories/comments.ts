import { randomUUID } from "node:crypto";
import { getDatabase } from "../db";
import type { HandoffInviteRole } from "../services/handoff-sharing";

export async function listHandoffComments(input: { workspaceId: string; versionId: string }) {
  return (await getDatabase()
    .prepare(
      `SELECT comment.id, comment.workspace_id AS workspaceId,
              comment.handoff_version_id AS versionId, comment.frame_id AS frameId,
              comment.source_node_id AS sourceNodeId, comment.x, comment.y,
              comment.parent_comment_id AS parentCommentId, comment.body,
              comment.resolved_at AS resolvedAt,
              comment.resolved_by_user_id AS resolvedBy,
              comment.created_by_user_id AS createdBy,
              COALESCE(comment.author_label, author.name) AS authorName,
              CASE WHEN comment.author_label IS NULL THEN author.image END AS authorImage,
              comment.author_role AS authorRole, comment.created_at AS createdAt
       FROM handoff_comment AS comment
       LEFT JOIN "user" AS author ON author.id = comment.created_by_user_id
       WHERE comment.workspace_id = ? AND comment.handoff_version_id = ?
       ORDER BY comment.created_at ASC
       LIMIT 2000`,
    )
    .all(input.workspaceId, input.versionId));
}

export async function listHandoffCommentsPage(input: { workspaceId: string; versionId: string; offset: number; limit: number }) {
  const database = getDatabase();
  const total = ((await database
    .prepare("SELECT COUNT(*) AS total FROM handoff_comment WHERE workspace_id = ? AND handoff_version_id = ?")
    .get(input.workspaceId, input.versionId)) as { total: number }).total;
  const items = (await database
    .prepare(
      `SELECT comment.id, comment.workspace_id AS workspaceId,
              comment.handoff_version_id AS versionId, comment.frame_id AS frameId,
              comment.source_node_id AS sourceNodeId, comment.x, comment.y,
              comment.parent_comment_id AS parentCommentId, comment.body,
              comment.resolved_at AS resolvedAt,
              comment.resolved_by_user_id AS resolvedBy,
              comment.created_by_user_id AS createdBy,
              COALESCE(comment.author_label, author.name) AS authorName,
              CASE WHEN comment.author_label IS NULL THEN author.image END AS authorImage,
              comment.author_role AS authorRole, comment.created_at AS createdAt
       FROM handoff_comment AS comment
       LEFT JOIN "user" AS author ON author.id = comment.created_by_user_id
       WHERE comment.workspace_id = ? AND comment.handoff_version_id = ?
       ORDER BY comment.created_at ASC, comment.id ASC
       LIMIT ? OFFSET ?`,
    )
    .all(input.workspaceId, input.versionId, input.limit, input.offset));

  return { items, total };
}

/**
 * Which comment threads a version shows. Its own threads, plus threads started on earlier versions
 * of the same handoff that were still open when this version was made (open now, or resolved after
 * it). Replies are stored on their thread's version, so they follow the thread. A review link passes
 * the versions it may show, so threads from versions hidden from it never carry over.
 */
export type VisibleCommentsInput = {
  workspaceId: string;
  versionId: string;
  /** Review links: earlier versions the link can see. Omit for workspace members (every version). */
  carryFromVersionIds?: readonly string[];
};

const visibleCommentColumns = `comment.id, comment.workspace_id AS workspaceId,
              comment.handoff_version_id AS versionId, comment.frame_id AS frameId,
              comment.source_node_id AS sourceNodeId, comment.x, comment.y,
              comment.parent_comment_id AS parentCommentId, comment.body,
              comment.resolved_at AS resolvedAt,
              comment.resolved_by_user_id AS resolvedBy,
              comment.created_by_user_id AS createdBy,
              COALESCE(comment.author_label, author.name) AS authorName,
              CASE WHEN comment.author_label IS NULL THEN author.image END AS authorImage,
              comment.author_role AS authorRole, comment.created_at AS createdAt,
              CASE WHEN thread.handoff_version_id <> viewing.id THEN thread_version.version_label END AS carriedFromVersionLabel`;

function visibleCommentsFrom(input: VisibleCommentsInput) {
  const carryLimit = input.carryFromVersionIds ? "AND thread.handoff_version_id = ANY(?)" : "";
  const sql = `FROM handoff_comment AS comment
       JOIN handoff_comment AS thread ON thread.id = COALESCE(comment.parent_comment_id, comment.id)
       JOIN handoff_version AS thread_version ON thread_version.id = thread.handoff_version_id
       JOIN handoff_version AS viewing ON viewing.id = ? AND viewing.workspace_id = comment.workspace_id
       LEFT JOIN "user" AS author ON author.id = comment.created_by_user_id
       WHERE comment.workspace_id = ?
         AND thread_version.handoff_id = viewing.handoff_id
         AND (thread.handoff_version_id = viewing.id
              OR (thread_version.created_at < viewing.created_at
                  AND (thread.resolved_at IS NULL OR thread.resolved_at > viewing.created_at)
                  ${carryLimit}))`;
  const params: unknown[] = [input.versionId, input.workspaceId];
  if (input.carryFromVersionIds) params.push([...input.carryFromVersionIds]);
  return { sql, params };
}

/** SQL for the ids of the comments a version shows, to use inside IN (...). */
export function visibleCommentIdsSql(input: VisibleCommentsInput) {
  const { sql, params } = visibleCommentsFrom(input);
  return { sql: `SELECT comment.id ${sql}`, params };
}

export type VisibleCommentRow = {
  id: string;
  workspaceId: string;
  versionId: string;
  frameId: string;
  sourceNodeId: string | null;
  x: number | null;
  y: number | null;
  parentCommentId: string | null;
  body: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
  createdBy: string | null;
  authorName: string | null;
  authorImage: string | null;
  authorRole: string | null;
  createdAt: string;
  carriedFromVersionLabel: string | null;
};

export async function listVisibleComments(input: VisibleCommentsInput) {
  const { sql, params } = visibleCommentsFrom(input);
  return (await getDatabase()
    .prepare(`SELECT ${visibleCommentColumns} ${sql} ORDER BY comment.created_at ASC, comment.id ASC LIMIT 2000`)
    .all(...params)) as VisibleCommentRow[];
}

export async function listVisibleCommentsPage(input: VisibleCommentsInput & { offset: number; limit: number }) {
  const database = getDatabase();
  const { sql, params } = visibleCommentsFrom(input);
  const total = Number(((await database.prepare(`SELECT COUNT(*) AS total ${sql}`).get(...params)) as { total: number | string }).total);
  const items = (await database
    .prepare(`SELECT ${visibleCommentColumns} ${sql} ORDER BY comment.created_at ASC, comment.id ASC LIMIT ? OFFSET ?`)
    .all(...params, input.limit, input.offset)) as VisibleCommentRow[];
  return { items, total };
}

/** A thread (its first comment) this version shows: for replying to it or resolving it. */
export async function findVisibleThread(input: VisibleCommentsInput & { commentId: string }) {
  const { sql, params } = visibleCommentsFrom(input);
  return ((await getDatabase()
    .prepare(
      `SELECT comment.id, comment.handoff_version_id AS versionId, comment.frame_id AS frameId,
              comment.source_node_id AS sourceNodeId, comment.x, comment.y
       ${sql} AND comment.id = ? AND comment.parent_comment_id IS NULL`,
    )
    .get(...params, input.commentId)) as { id: string; versionId: string; frameId: string; sourceNodeId: string | null; x: number | null; y: number | null } | undefined) ?? null;
}

export type CreateCommentInput = {
  workspaceId: string;
  versionId: string;
  frameId: string;
  sourceNodeId?: string | null;
  x: number | null;
  y: number | null;
  parentCommentId?: string | null;
  body: string;
  createdBy?: string | null;
  createdByInviteId?: string | null;
  authorLabel?: string | null;
  authorRole?: HandoffInviteRole | null;
};

export async function createHandoffComment(input: CreateCommentInput) {
  const id = randomUUID();
  const now = new Date().toISOString();
  (await getDatabase()
    .prepare(
      `INSERT INTO handoff_comment
        (id, workspace_id, handoff_version_id, frame_id, source_node_id,
         x, y, parent_comment_id, body, created_by_user_id, created_by_invite_id,
         author_label, author_role, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      input.workspaceId,
      input.versionId,
      input.frameId,
      input.sourceNodeId ?? null,
      input.x,
      input.y,
      input.parentCommentId ?? null,
      input.body.trim(),
      input.createdBy ?? null,
      input.createdByInviteId ?? null,
      input.authorLabel ?? null,
      input.authorRole ?? null,
      now,
    ));
  return { id, createdAt: now };
}

export async function setCommentResolved(input: {
  workspaceId: string;
  versionId: string;
  commentId: string;
  resolved: boolean;
  /** Null when a link-based invitee resolves without a signed-in account. */
  updatedBy: string | null;
  carryFromVersionIds?: readonly string[];
}) {
  // A thread carried over from an earlier version is resolved where it lives.
  const thread = await findVisibleThread(input);
  if (!thread) return false;
  const result = (await getDatabase()
    .prepare(
      `UPDATE handoff_comment
       SET resolved_at = ?, resolved_by_user_id = ?
       WHERE id = ? AND workspace_id = ? AND handoff_version_id = ? AND parent_comment_id IS NULL`,
    )
    .run(
      input.resolved ? new Date().toISOString() : null,
      input.resolved ? input.updatedBy : null,
      thread.id,
      input.workspaceId,
      thread.versionId,
    ));
  return result.changes === 1;
}
