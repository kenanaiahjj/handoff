import { getDatabase } from "@/src/server/db";
import { visibleHandoffIds } from "@/src/server/services/review-visibility";

/** Largest saved markup, so one person's doodles can't grow without bound. */
export const maxMarkupBytes = 512 * 1024;

/** Whether this person may open the handoff (and so keep private markup on it). */
export async function canKeepMarkup(viewer: { id: string; email: string }, handoffId: string) {
  const row = (await getDatabase()
    .prepare(
      `SELECT handoff.workspace_id AS workspaceId, workspace_membership.role
       FROM handoff
       JOIN workspace_membership ON workspace_membership.workspace_id = handoff.workspace_id AND workspace_membership.user_id = ?
       WHERE handoff.id = ?`,
    )
    .get(viewer.id, handoffId)) as { workspaceId: string; role: string } | undefined;
  if (!row) return false;
  const visible = await visibleHandoffIds(row.workspaceId, { ...viewer, role: row.role });
  return !visible || visible.has(handoffId);
}

function missingTable(error: unknown) {
  return error instanceof Error && /canvas_markup/.test(error.message) && /does not exist|no such table/i.test(error.message);
}

/** The saved markup as JSON text, "" when there is none, or null when the table isn't there yet. */
export async function readMarkup(userId: string, handoffId: string): Promise<string | null> {
  try {
    const row = (await getDatabase()
      .prepare("SELECT data FROM canvas_markup WHERE handoff_id = ? AND user_id = ?")
      .get(handoffId, userId)) as { data: string } | undefined;
    return row?.data ?? "";
  } catch (error) {
    if (missingTable(error)) return null;
    throw error;
  }
}

/** Saves (or, when empty, forgets) the markup. False when the table isn't there yet. */
export async function writeMarkup(userId: string, handoffId: string, data: string | null): Promise<boolean> {
  try {
    const database = getDatabase();
    if (data === null) {
      (await database.prepare("DELETE FROM canvas_markup WHERE handoff_id = ? AND user_id = ?").run(handoffId, userId));
    } else {
      (await database
        .prepare(
          `INSERT INTO canvas_markup (handoff_id, user_id, data, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (handoff_id, user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
        )
        .run(handoffId, userId, data, new Date().toISOString()));
    }
    return true;
  } catch (error) {
    if (missingTable(error)) return false;
    throw error;
  }
}
