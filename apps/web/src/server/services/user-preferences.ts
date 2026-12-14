import { getDatabase } from "../db";
import { compactPreferences, resolvePreferences, sanitizePreferences, type PreferenceKey, type UserPreferences } from "../../lib/user-preferences";
import { getSlackPreference, setSlackPreference } from "./notification-preferences";

/** Everything for one person, and whether their account has saved any yet (the one-time import uses it). */
export type AccountPreferences = { preferences: UserPreferences; saved: boolean };

function missingTable(error: unknown, table: string) {
  return error instanceof Error && error.message.includes(table) && /does not exist|no such table/i.test(error.message);
}

async function readStored(userId: string): Promise<{ prefs: unknown } | undefined> {
  try {
    const row = (await getDatabase().prepare("SELECT prefs FROM user_preference WHERE user_id = ?").get(userId)) as { prefs: unknown } | undefined;
    if (row && typeof row.prefs === "string") return { prefs: JSON.parse(row.prefs) };
    return row;
  } catch (error) {
    // Before the migration runs everyone just has the defaults (and their browser's cache).
    if (missingTable(error, "user_preference")) return undefined;
    throw error;
  }
}

/** This person's preferences, defaults filled in. Slack comes from notification_preference. */
export async function getPreferences(userId: string): Promise<AccountPreferences> {
  const [stored, slack] = await Promise.all([readStored(userId), getSlackPreference(userId)]);
  return { preferences: { ...resolvePreferences(stored?.prefs), "notifications.slack": slack }, saved: Boolean(stored) };
}

/**
 * Saves the valid part of a partial update and answers with everything. A value set back to its
 * default is removed from the row, so the row only ever holds choices the person made.
 */
export async function updatePreferences(userId: string, patch: unknown): Promise<AccountPreferences> {
  const { "notifications.slack": slack, ...rest } = sanitizePreferences(patch);
  if (slack) await setSlackPreference(userId, slack);

  const changedKeys = Object.keys(rest) as PreferenceKey[];
  if (!changedKeys.length) return getPreferences(userId);

  const toStore = compactPreferences(rest);
  const toRemove = changedKeys.filter((key) => !(key in toStore));
  try {
    (await getDatabase()
      .prepare(
        `INSERT INTO user_preference (user_id, prefs, updated_at) VALUES (?, ?::jsonb, ?)
         ON CONFLICT (user_id) DO UPDATE
         SET prefs = (user_preference.prefs || excluded.prefs)${toRemove.map(() => " - ?::text").join("")},
             updated_at = excluded.updated_at`,
      )
      .run(userId, JSON.stringify(toStore), new Date().toISOString(), ...toRemove));
  } catch (error) {
    if (!missingTable(error, "user_preference")) throw error;
    // Not migrated yet: nothing is kept on the account, the browser's cache still has the choice.
    const current = await getPreferences(userId);
    return { preferences: { ...current.preferences, ...rest }, saved: false };
  }
  return getPreferences(userId);
}
