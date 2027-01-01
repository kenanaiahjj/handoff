import { createHash, randomBytes, randomUUID } from "node:crypto";
import { getDatabase } from "../db";
import { isMissingSchema, lastUsedThrottleMs } from "./mcp-clients";

export const mcpScopes = ["handoffs:read", "comments:write", "changelog:write", "tasks:write", "implementation:write", "handoffs:write"] as const;
export type McpScope = (typeof mcpScopes)[number];

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export async function createWorkspaceMcpToken(input: {
  workspaceId: string;
  createdBy: string;
  name: string;
  scopes: McpScope[];
  expiresInDays: number;
}) {
  const secret = `asbir_mcp_${randomBytes(32).toString("base64url")}`;
  const id = randomUUID();
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + input.expiresInDays * 24 * 60 * 60 * 1000).toISOString();
  (await getDatabase()
    .prepare(
      `INSERT INTO workspace_mcp_token
        (id, workspace_id, created_by_user_id, name, token_hash, scopes_json, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, input.workspaceId, input.createdBy, input.name.trim(), hashToken(secret), JSON.stringify(input.scopes), expiresAt, createdAt.toISOString()));
  return {
    token: secret,
    metadata: { id, name: input.name.trim(), scopes: input.scopes, expiresAt, createdAt: createdAt.toISOString(), revokedAt: null, lastUsedAt: null, expired: false },
  };
}

export async function listWorkspaceMcpTokens(input: { workspaceId: string; userId: string; includeAll: boolean }) {
  const scopeFilter = input.includeAll ? "" : " AND workspace_mcp_token.created_by_user_id = ?";
  const select = (lastUsed: string) => getDatabase()
    .prepare(
      `SELECT workspace_mcp_token.id, workspace_mcp_token.name,
              workspace_mcp_token.scopes_json AS scopesJson, workspace_mcp_token.expires_at AS expiresAt,
              workspace_mcp_token.revoked_at AS revokedAt, workspace_mcp_token.created_at AS createdAt,
              ${lastUsed} AS lastUsedAt,
              workspace_mcp_token.created_by_user_id AS createdBy, "user".name AS createdByName
       FROM workspace_mcp_token
       JOIN "user" ON "user".id = workspace_mcp_token.created_by_user_id
       WHERE workspace_mcp_token.workspace_id = ?${scopeFilter}
       ORDER BY workspace_mcp_token.created_at DESC LIMIT 100`,
    )
    .all(...(input.includeAll ? [input.workspaceId] : [input.workspaceId, input.userId]));
  // Until the last_used_at migration runs, list tokens without it.
  const rows = (await select("workspace_mcp_token.last_used_at").catch((error: unknown) => {
    if (isMissingSchema(error)) return select("NULL");
    throw error;
  })) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: row.id as string,
    name: row.name as string,
    scopes: JSON.parse(row.scopesJson as string) as McpScope[],
    expiresAt: row.expiresAt as string,
    revokedAt: row.revokedAt as string | null,
    createdAt: row.createdAt as string,
    lastUsedAt: (row.lastUsedAt as string | null) ?? null,
    createdBy: row.createdBy as string,
    createdByName: row.createdByName as string,
    expired: Date.parse(row.expiresAt as string) <= Date.now(),
  }));
}

export async function revokeWorkspaceMcpToken(input: { workspaceId: string; tokenId: string; actorId: string; canManageAll: boolean }) {
  const result = (await getDatabase()
    .prepare(
      `UPDATE workspace_mcp_token SET revoked_at = ?
       WHERE id = ? AND workspace_id = ? AND revoked_at IS NULL
         AND (created_by_user_id = ? OR ? = 1)`,
    )
    .run(new Date().toISOString(), input.tokenId, input.workspaceId, input.actorId, Number(input.canManageAll)));
  return result.changes === 1;
}

export async function resolveWorkspaceMcpToken(token: string) {
  const tokenHash = hashToken(token);
  const record = (await getDatabase()
    .prepare(
      `SELECT id, workspace_id AS workspaceId, created_by_user_id AS createdBy,
              scopes_json AS scopesJson, expires_at AS expiresAt, revoked_at AS revokedAt
       FROM workspace_mcp_token WHERE token_hash = ?`,
    )
    .get(tokenHash)) as {
      id: string;
      workspaceId: string;
      createdBy: string;
      scopesJson: string;
      expiresAt: string;
      revokedAt: string | null;
    } | undefined;
  if (!record || record.revokedAt || Date.parse(record.expiresAt) <= Date.now()) return null;
  const membership = (await getDatabase()
    .prepare(
      `SELECT workspace_membership.role, COALESCE("user".email, '') AS email
       FROM workspace_membership LEFT JOIN "user" ON "user".id = workspace_membership.user_id
       WHERE workspace_membership.workspace_id = ? AND workspace_membership.user_id = ?`,
    )
    .get(record.workspaceId, record.createdBy)) as { role: string; email: string } | undefined;
  if (!membership) return null;
  await touchWorkspaceMcpToken(record.id);
  return {
    id: record.id,
    workspaceId: record.workspaceId,
    createdBy: record.createdBy,
    /** The token acts with its creator's current role and email, so visibility follows invites. */
    viewer: { id: record.createdBy, email: membership.email, role: membership.role },
    scopes: JSON.parse(record.scopesJson) as McpScope[],
    expiresAt: record.expiresAt,
  };
}

/** Records when a token was last used, at most every few minutes. */
async function touchWorkspaceMcpToken(tokenId: string, now = new Date()) {
  try {
    await getDatabase()
      .prepare(`UPDATE workspace_mcp_token SET last_used_at = ? WHERE id = ? AND (last_used_at IS NULL OR last_used_at < ?)`)
      .run(now.toISOString(), tokenId, new Date(now.getTime() - lastUsedThrottleMs).toISOString());
  } catch (error) {
    if (!isMissingSchema(error)) throw error;
  }
}
