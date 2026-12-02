import { getDatabase } from "@/src/server/db";

export type CanvasFlow = { id: string; fromScreenId: string; toScreenId: string; label: string; createdAt: string; createdByName: string | null };
export type StampKind = "approved" | "needs_work" | "question";
export type ScreenStamp = { screenId: string; stamp: StampKind; userId: string; userName: string; userImage: string | null; createdAt: string };

function missingTable(error: unknown, table: string) {
  return error instanceof Error && error.message.includes(table) && /does not exist|no such table/i.test(error.message);
}

/** Every flow arrow on a handoff; empty while the table isn't there yet. */
export async function listFlows(handoffId: string): Promise<CanvasFlow[]> {
  try {
    return (await getDatabase()
      .prepare(
        `SELECT canvas_flow.id, from_screen_id AS fromScreenId, to_screen_id AS toScreenId, label,
                canvas_flow.created_at AS createdAt, "user".name AS createdByName
         FROM canvas_flow LEFT JOIN "user" ON "user".id = canvas_flow.created_by_user_id
         WHERE handoff_id = ? ORDER BY canvas_flow.created_at`,
      )
      .all(handoffId)) as CanvasFlow[];
  } catch (error) {
    if (missingTable(error, "canvas_flow")) return [];
    throw error;
  }
}

export async function createFlow(input: { handoffId: string; fromScreenId: string; toScreenId: string; label: string; userId: string }) {
  const id = crypto.randomUUID();
  (await getDatabase()
    .prepare("INSERT INTO canvas_flow (id, handoff_id, from_screen_id, to_screen_id, label, created_by_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(id, input.handoffId, input.fromScreenId, input.toScreenId, input.label, input.userId, new Date().toISOString()));
  return id;
}

export async function updateFlowLabel(handoffId: string, id: string, label: string) {
  const result = (await getDatabase().prepare("UPDATE canvas_flow SET label = ? WHERE id = ? AND handoff_id = ?").run(label, id, handoffId)) as { changes?: number };
  return result.changes !== 0;
}

export async function deleteFlow(handoffId: string, id: string) {
  (await getDatabase().prepare("DELETE FROM canvas_flow WHERE id = ? AND handoff_id = ?").run(id, handoffId));
}

/** Everyone's stamps on one version; empty while the table isn't there yet. */
export async function listStamps(versionId: string): Promise<ScreenStamp[]> {
  try {
    return (await getDatabase()
      .prepare(
        `SELECT screen_id AS screenId, stamp, user_id AS userId, "user".name AS userName, "user".image AS userImage,
                screen_stamp.created_at AS createdAt
         FROM screen_stamp JOIN "user" ON "user".id = screen_stamp.user_id
         WHERE version_id = ? ORDER BY screen_stamp.created_at`,
      )
      .all(versionId)) as ScreenStamp[];
  } catch (error) {
    if (missingTable(error, "screen_stamp")) return [];
    throw error;
  }
}

/** Sets (or, with null, takes back) this person's stamp on a screen. */
export async function setStamp(input: { versionId: string; screenId: string; userId: string; stamp: StampKind | null }) {
  const database = getDatabase();
  if (!input.stamp) {
    (await database.prepare("DELETE FROM screen_stamp WHERE version_id = ? AND screen_id = ? AND user_id = ?").run(input.versionId, input.screenId, input.userId));
    return;
  }
  (await database
    .prepare(
      `INSERT INTO screen_stamp (version_id, screen_id, user_id, stamp, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (version_id, screen_id, user_id) DO UPDATE SET stamp = excluded.stamp, created_at = excluded.created_at`,
    )
    .run(input.versionId, input.screenId, input.userId, input.stamp, new Date().toISOString()));
}
