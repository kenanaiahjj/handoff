import assert from "node:assert/strict";
import test from "node:test";
import { createPostgresTestDatabase } from "../test-support/postgres-test-database.mjs";
import { getDatabase, setDatabasePoolForTests } from "../db.ts";
import { setObjectStoreForTests } from "../storage/supabase-object-store.ts";
import { deleteObjectsOrQueue, retryPendingStorageDeletes } from "./storage-delete-queue.ts";
import { assetVariantKeysFor } from "./asset-variants.ts";

process.env.NODE_ENV = "test";
const key = (character) => character.repeat(48);
/** Originals only: the smaller canvas copies are deleted alongside and checked in their own test. */
const originals = (deleted) => deleted.filter((objectKey) => !assetVariantKeysFor([key("a"), key("b"), key("c"), key("d"), key("e")]).includes(objectKey));
const now = new Date("2026-12-03T12:00:00.000Z");
const later = new Date("2026-12-04T17:00:00.000Z");

async function withDatabase(store, run) {
  const fixture = await createPostgresTestDatabase();
  setDatabasePoolForTests(fixture.pool);
  setObjectStoreForTests(store);
  try {
    await run(getDatabase());
  } finally {
    setObjectStoreForTests(undefined);
    setDatabasePoolForTests(undefined);
    await fixture.close();
  }
}

const queued = async (db) => (await db.prepare(
  "SELECT object_key AS key, attempts, last_error AS error FROM storage_delete_pending ORDER BY object_key",
).all());

test("failed deletes are queued; successful ones are not", async () => {
  const deleted = [];
  const failing = new Set([key("b"), key("c")]);
  await withDatabase({ async delete(objectKey) {
    if (failing.has(objectKey)) throw new Error("Supabase Storage delete failed: timeout");
    deleted.push(objectKey);
  } }, async (db) => {
    const failures = await deleteObjectsOrQueue([key("a"), key("b"), key("c"), key("a")], { now });
    assert.equal(failures, 2);
    assert.deepEqual(originals(deleted), [key("a")]);
    assert.deepEqual(await queued(db), [
      { key: key("b"), attempts: 1, error: "Supabase Storage delete failed: timeout" },
      { key: key("c"), attempts: 1, error: "Supabase Storage delete failed: timeout" },
    ]);

    // Failing again for the same file bumps its attempt count instead of adding a row.
    assert.equal(await deleteObjectsOrQueue([key("b")], { now }), 1);
    assert.equal((await queued(db)).find((row) => row.key === key("b")).attempts, 2);
  });
});

test("nothing to delete, or everything deleted, writes nothing", async () => {
  await withDatabase({ async delete() {} }, async (db) => {
    assert.equal(await deleteObjectsOrQueue([]), 0);
    assert.equal(await deleteObjectsOrQueue([key("a")]), 0);
    assert.deepEqual(await queued(db), []);
  });
});

test("a malformed key is not queued, since it can never be deleted", async () => {
  await withDatabase({ async delete() { throw new TypeError("Object keys must be 48 lowercase hexadecimal characters."); } }, async (db) => {
    assert.equal(await deleteObjectsOrQueue(["not-a-key", key("d")], { now }), 2);
    assert.deepEqual((await queued(db)).map((row) => row.key), [key("d")]);
  });
});

test("the cron retries queued deletes, keeps files in use, and leaves failures for next time", async () => {
  const deleted = [];
  let failE = true;
  await withDatabase({ async delete(objectKey) {
    if (objectKey === key("e") && failE) throw new Error("still down");
    deleted.push(objectKey);
  } }, async (db) => {
    const insert = (objectKey) => db.prepare(
      "INSERT INTO storage_delete_pending (object_key, first_failed_at, last_attempt_at) VALUES (?, ?, ?)",
    ).run(objectKey, now.toISOString(), now.toISOString());
    await insert(key("a"));
    await insert(key("e"));
    await insert(key("f"));

    // key f got used again by a new version before the retry ran: it must survive.
    await db.prepare(`INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES ('owner', 'Olive', 'owner@example.invalid', true, now(), now())`).run();
    await db.prepare("INSERT INTO workspace (id, name, created_by_user_id, created_at) VALUES ('w', 'Asbir', 'owner', now())").run();
    await db.prepare("INSERT INTO project (id, workspace_id, name, created_by_user_id, created_at) VALUES ('p', 'w', 'Tripket', 'owner', now())").run();
    await db.prepare("INSERT INTO handoff (id, workspace_id, project_id, name, created_by_user_id, created_at) VALUES ('h', 'w', 'p', 'Checkout', 'owner', now())").run();
    await db.prepare(
      `INSERT INTO handoff_version (id, workspace_id, handoff_id, version_label, source, source_file_id, captured_at, content_hash, snapshot_json, created_by_user_id, created_at)
       VALUES ('v', 'w', 'h', '1.0', 'figma', 'file', now(), ?, '{}', 'owner', now())`,
    ).run("a".repeat(64));
    await db.prepare(
      `INSERT INTO handoff_asset (id, workspace_id, handoff_version_id, asset_key, object_key, file_name, content_type, size_bytes, sha256, created_at)
       VALUES ('asset', 'w', 'v', 'frame', ?, 'frame.png', 'image/png', 10, ?, now())`,
    ).run(key("f"), "b".repeat(64));

    const first = await retryPendingStorageDeletes({ now: later });
    assert.deepEqual(first, { deleted: 1, keptInUse: 1, failed: 1 });
    assert.deepEqual(originals(deleted), [key("a")]);
    assert.deepEqual(await queued(db), [{ key: key("e"), attempts: 2, error: "still down" }]);

    failE = false;
    assert.deepEqual(await retryPendingStorageDeletes({ now: later }), { deleted: 1, keptInUse: 0, failed: 0 });
    assert.deepEqual(await queued(db), []);
    assert.deepEqual(await retryPendingStorageDeletes({ now: later }), { deleted: 0, keptInUse: 0, failed: 0 });
  });
});

test("deleting a file also deletes its smaller canvas copies, in one batch", async () => {
  const batches = [];
  const deleted = [];
  await withDatabase({
    async delete(objectKey) { deleted.push(objectKey); },
    async deleteMany(keys) { batches.push([...keys]); },
  }, async (db) => {
    assert.equal(await deleteObjectsOrQueue([key("a"), key("b")], { now }), 0);
    assert.deepEqual(deleted, [key("a"), key("b")]);
    assert.deepEqual(batches, [assetVariantKeysFor([key("a"), key("b")])]);
    assert.deepEqual(await queued(db), []);
  });
});

test("a failed copy delete is only logged; the originals still go", async () => {
  const deleted = [];
  await withDatabase({
    async delete(objectKey) { deleted.push(objectKey); },
    async deleteMany() { throw new Error("Supabase Storage delete failed: timeout"); },
  }, async (db) => {
    assert.equal(await deleteObjectsOrQueue([key("a")], { now }), 0);
    assert.deepEqual(deleted, [key("a")]);
    assert.deepEqual(await queued(db), []);
  });
});
