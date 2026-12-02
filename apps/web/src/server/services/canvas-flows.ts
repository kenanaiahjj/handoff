import { getDatabase } from "@/src/server/db";

export type CanvasFlow = { id: string; fromScreenId: string; toScreenId: string; label: string; createdAt: string; createdByName: string | null };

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
