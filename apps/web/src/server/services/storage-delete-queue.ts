import { getDatabase } from "../db";
import { objectStore } from "../storage/supabase-object-store";
import { assetVariantKeysFor } from "./asset-variants";

const objectKeyPattern = /^[a-f0-9]{48}$/;

function errorText(reason: unknown) {
  return (reason instanceof Error ? reason.message : String(reason)).slice(0, 500);
}

function missingQueueTable(error: unknown) {
  return error instanceof Error && error.message.includes("storage_delete_pending") && /does not exist|no such table/i.test(error.message);
}

/**
 * Deletes Storage files nothing refers to any more. A delete that fails is written down so the daily
 * cleanup cron tries it again, instead of the file staying in the bucket forever. Never throws.
 * Returns how many deletes failed (they are queued, not lost).
 */
export async function deleteObjectsOrQueue(keys: readonly string[], options: { now?: Date } = {}) {
  const uniqueKeys = [...new Set(keys)];
  if (!uniqueKeys.length) return 0;
  await deleteSmallerCopies(uniqueKeys);
  const results = await Promise.allSettled(uniqueKeys.map((key) => objectStore.delete(key)));
  const failures = uniqueKeys
    .map((key, index) => ({ key, result: results[index] }))
    .filter((entry): entry is { key: string; result: PromiseRejectedResult } => entry.result.status === "rejected");
  if (!failures.length) return 0;
  // A malformed key can never be deleted, so retrying it is pointless (and the table rejects it).
  const retryable = failures.filter(({ key }) => objectKeyPattern.test(key));

  const now = (options.now ?? new Date()).toISOString();
  try {
    const database = getDatabase();
    for (const { key, result } of retryable) {
      await database
        .prepare(
          `INSERT INTO storage_delete_pending (object_key, first_failed_at, last_attempt_at, attempts, last_error)
           VALUES (?, ?, ?, 1, ?)
           ON CONFLICT (object_key) DO UPDATE SET
             last_attempt_at = excluded.last_attempt_at,
             attempts = storage_delete_pending.attempts + 1,
             last_error = excluded.last_error`,
        )
        .run(key, now, now, errorText(result.reason));
    }
  } catch (error) {
    // Before the migration (or if the database is down) the keys are only logged, as before.
    const reason = missingQueueTable(error) ? "the retry table isn't set up yet" : errorText(error);
    console.warn(`[storage] Could not queue ${failures.length} failed delete(s) for retry (${reason}): ${failures.map(({ key }) => key).join(", ")}`);
  }
  console.warn(`[storage] Could not delete ${failures.length} file(s); the daily cleanup will retry them.`);
  return failures.length;
}

/**
 * The smaller canvas copies made from these files (asset-variants), in batches. Most files never had
 * any (icons, exports), which Storage doesn't mind. Best effort: a leftover copy is only wasted space.
 */
async function deleteSmallerCopies(originalKeys: readonly string[]) {
  const variantKeys = assetVariantKeysFor(originalKeys);
  try {
    if (objectStore.deleteMany) await objectStore.deleteMany(variantKeys);
    else await Promise.allSettled(variantKeys.map((key) => objectStore.delete(key)));
  } catch (error) {
    console.warn(`[storage] Could not delete the smaller copies of ${originalKeys.length} file(s): ${errorText(error)}`);
  }
}

/**
 * Daily cron: retries queued deletes, oldest attempt first, in a bounded batch. A file that a handoff
 * asset refers to again is kept and dropped from the queue. Failed retries stay for the next run.
 */
export async function retryPendingStorageDeletes(options: { now?: Date; limit?: number } = {}) {
  const now = (options.now ?? new Date()).toISOString();
  const limit = options.limit ?? 500;
  const database = getDatabase();
  let pending: Array<{ objectKey: string }>;
  try {
    pending = (await database
      .prepare("SELECT object_key AS objectKey FROM storage_delete_pending ORDER BY last_attempt_at, object_key LIMIT ?")
      .all(limit)) as Array<{ objectKey: string }>;
  } catch (error) {
    if (missingQueueTable(error)) return { deleted: 0, keptInUse: 0, failed: 0 };
    throw error;
  }
  const keys = pending.map((row) => row.objectKey);
  if (!keys.length) return { deleted: 0, keptInUse: 0, failed: 0 };

  const inUse = new Set(((await database
    .prepare("SELECT DISTINCT object_key AS objectKey FROM handoff_asset WHERE object_key = ANY(?)")
    .all([keys])) as Array<{ objectKey: string }>).map((row) => row.objectKey));
  const toDelete = keys.filter((key) => !inUse.has(key));
  const results = await Promise.allSettled(toDelete.map((key) => objectStore.delete(key)));
  await deleteSmallerCopies(toDelete);

  const done = [...inUse, ...toDelete.filter((_, index) => results[index].status === "fulfilled")];
  if (done.length) await database.prepare("DELETE FROM storage_delete_pending WHERE object_key = ANY(?)").run([done]);

  let failed = 0;
  for (const [index, key] of toDelete.entries()) {
    const result = results[index];
    if (result.status === "fulfilled") continue;
    failed += 1;
    await database
      .prepare("UPDATE storage_delete_pending SET attempts = attempts + 1, last_attempt_at = ?, last_error = ? WHERE object_key = ?")
      .run(now, errorText(result.reason), key);
  }
  if (failed) console.warn(`[storage] ${failed} queued delete(s) failed again; retrying next run.`);
  return { deleted: toDelete.length - failed, keptInUse: inUse.size, failed };
}
