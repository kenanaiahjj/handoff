import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { getDatabase } from "../db";

/** How long someone has to click Allow after the plugin opens the browser. */
export const connectRequestLifetimeMs = 10 * 60 * 1000;
/** A plugin sign-in lasts this long after its last use. */
export const pluginConnectionLifetimeMs = 180 * 24 * 60 * 60 * 1000;
const lastUsedThrottleMs = 5 * 60 * 1000;

/** No 0/O, 1/I/L, so the code reads the same in the plugin and the browser. */
const codeAlphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

function hashSecret(secret: string) {
  return createHash("sha256").update(secret).digest("hex");
}

export function createConnectCode() {
  let code = "";
  for (let index = 0; index < 8; index += 1) code += codeAlphabet[randomInt(codeAlphabet.length)];
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

export async function startConnectRequest(now = new Date()) {
  const id = randomUUID();
  const pollSecret = `asbir_poll_${randomBytes(32).toString("base64url")}`;
  const code = createConnectCode();
  const expiresAt = new Date(now.getTime() + connectRequestLifetimeMs).toISOString();
  await getDatabase()
    .prepare(
      `INSERT INTO figma_plugin_connect_request (id, poll_secret_hash, code, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(id, hashSecret(pollSecret), code, expiresAt, now.toISOString());
  return { id, pollSecret, code, expiresAt };
}

export type ConnectRequestStatus = "pending" | "approved" | "denied" | "claimed" | "expired";

type ConnectRequestRow = {
  id: string;
  code: string;
  approvedBy: string | null;
  approvedAt: string | null;
  deniedAt: string | null;
  claimedAt: string | null;
  expiresAt: string;
};

function requestStatus(row: ConnectRequestRow, now: Date): ConnectRequestStatus {
  if (row.claimedAt) return "claimed";
  if (row.deniedAt) return "denied";
  if (row.approvedAt) return Date.parse(row.expiresAt) <= now.getTime() ? "expired" : "approved";
  return Date.parse(row.expiresAt) <= now.getTime() ? "expired" : "pending";
}

const requestColumns = `id, code, approved_by_user_id AS "approvedBy", approved_at AS "approvedAt",
  denied_at AS "deniedAt", claimed_at AS "claimedAt", expires_at AS "expiresAt"`;

/** What the browser approval page shows: the code to compare and whether it can still be allowed. */
export async function getConnectRequest(id: string, now = new Date()) {
  const row = (await getDatabase()
    .prepare(`SELECT ${requestColumns} FROM figma_plugin_connect_request WHERE id = ?`)
    .get(id)) as ConnectRequestRow | undefined;
  if (!row) return null;
  return { id: row.id, code: row.code, status: requestStatus(row, now) };
}

/** Allow or deny a pending request. False when it's gone, expired or already answered. */
export async function answerConnectRequest(input: { id: string; userId: string; allow: boolean; now?: Date }) {
  const now = input.now ?? new Date();
  const result = input.allow
    ? await getDatabase()
      .prepare(
        `UPDATE figma_plugin_connect_request SET approved_by_user_id = ?, approved_at = ?
         WHERE id = ? AND approved_at IS NULL AND denied_at IS NULL AND claimed_at IS NULL AND expires_at > ?`,
      )
      .run(input.userId, now.toISOString(), input.id, now.toISOString())
    : await getDatabase()
      .prepare(
        `UPDATE figma_plugin_connect_request SET denied_at = ?
         WHERE id = ? AND approved_at IS NULL AND denied_at IS NULL AND claimed_at IS NULL AND expires_at > ?`,
      )
      .run(now.toISOString(), input.id, now.toISOString());
  return result.changes === 1;
}

/**
 * The plugin's poll. Once the request is approved, the first poll with the right secret claims it and
 * gets a new plugin token; later polls see "claimed" and get nothing, so a token is handed out once.
 */
export async function pollConnectRequest(input: { id: string; pollSecret: string; now?: Date }): Promise<
  | { status: "pending" | "denied" | "expired" | "claimed" | "unknown" }
  | { status: "approved"; token: string; connectionId: string; user: { id: string; name: string; email: string } }
> {
  const now = input.now ?? new Date();
  const database = getDatabase();
  const row = (await database
    .prepare(`SELECT ${requestColumns} FROM figma_plugin_connect_request WHERE id = ? AND poll_secret_hash = ?`)
    .get(input.id, hashSecret(input.pollSecret))) as ConnectRequestRow | undefined;
  if (!row) return { status: "unknown" };
  const status = requestStatus(row, now);
  if (status !== "approved" || !row.approvedBy) return { status: status === "approved" ? "pending" : status };

  const claimed = await database
    .prepare(
      `UPDATE figma_plugin_connect_request SET claimed_at = ?
       WHERE id = ? AND approved_at IS NOT NULL AND claimed_at IS NULL`,
    )
    .run(now.toISOString(), row.id);
  if (claimed.changes !== 1) return { status: "claimed" };

  const user = (await database
    .prepare(`SELECT id, name, COALESCE(email, '') AS email FROM "user" WHERE id = ?`)
    .get(row.approvedBy)) as { id: string; name: string; email: string } | undefined;
  if (!user) return { status: "unknown" };
  const { token, id: connectionId } = await createPluginConnection(user.id, now);
  return { status: "approved", token, connectionId, user };
}

async function createPluginConnection(userId: string, now: Date) {
  const id = randomUUID();
  const token = `asbir_figma_${randomBytes(32).toString("base64url")}`;
  await getDatabase()
    .prepare(
      `INSERT INTO figma_plugin_connection (id, user_id, token_hash, created_at, last_used_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(id, userId, hashSecret(token), now.toISOString(), now.toISOString(), new Date(now.getTime() + pluginConnectionLifetimeMs).toISOString());
  return { id, token };
}

/** The person behind a plugin token, or null when it's unknown, revoked or expired. Using it extends it. */
export async function resolvePluginToken(token: string, now = new Date()) {
  if (!token.startsWith("asbir_figma_")) return null;
  const database = getDatabase();
  const row = (await database
    .prepare(
      `SELECT figma_plugin_connection.id, figma_plugin_connection.user_id AS "userId",
              figma_plugin_connection.last_used_at AS "lastUsedAt", figma_plugin_connection.expires_at AS "expiresAt",
              figma_plugin_connection.revoked_at AS "revokedAt",
              "user".name, COALESCE("user".email, '') AS email
       FROM figma_plugin_connection JOIN "user" ON "user".id = figma_plugin_connection.user_id
       WHERE figma_plugin_connection.token_hash = ?`,
    )
    .get(hashSecret(token))) as
    | { id: string; userId: string; lastUsedAt: string | null; expiresAt: string; revokedAt: string | null; name: string; email: string }
    | undefined;
  if (!row || row.revokedAt || Date.parse(row.expiresAt) <= now.getTime()) return null;
  if (!row.lastUsedAt || Date.parse(row.lastUsedAt) < now.getTime() - lastUsedThrottleMs) {
    await database
      .prepare(`UPDATE figma_plugin_connection SET last_used_at = ?, expires_at = ? WHERE id = ?`)
      .run(now.toISOString(), new Date(now.getTime() + pluginConnectionLifetimeMs).toISOString(), row.id);
  }
  return { connectionId: row.id, userId: row.userId, name: row.name, email: row.email };
}

export async function listPluginConnections(userId: string, now = new Date()) {
  const rows = (await getDatabase()
    .prepare(
      `SELECT id, created_at AS "createdAt", last_used_at AS "lastUsedAt", expires_at AS "expiresAt", revoked_at AS "revokedAt"
       FROM figma_plugin_connection WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`,
    )
    .all(userId)) as Array<{ id: string; createdAt: string; lastUsedAt: string | null; expiresAt: string; revokedAt: string | null }>;
  return rows
    .filter((row) => !row.revokedAt && Date.parse(row.expiresAt) > now.getTime())
    .map(({ id, createdAt, lastUsedAt }) => ({ id, createdAt, lastUsedAt }));
}

/** Sign one plugin out. Only its own person can. */
export async function revokePluginConnection(input: { id: string; userId: string; now?: Date }) {
  const result = await getDatabase()
    .prepare(`UPDATE figma_plugin_connection SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL`)
    .run((input.now ?? new Date()).toISOString(), input.id, input.userId);
  return result.changes === 1;
}

/** Plugin sign-in requests nobody finished, a day after they expired. Run by the daily cleanup. */
export async function deleteStaleConnectRequests(now = new Date()) {
  const result = await getDatabase()
    .prepare(`DELETE FROM figma_plugin_connect_request WHERE expires_at < ?`)
    .run(new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString());
  return result.changes;
}
