import assert from "node:assert/strict";
import test from "node:test";
import { PostgresDatabase } from "../db.ts";
import { createPostgresTestDatabase } from "../test-support/postgres-test-database.mjs";
import { defaultCompareFromId, recordFixVersion, resolveFixBase, setCompareBase } from "./version-compare-base.ts";

const scope = { workspaceId: "workspace-1", handoffId: "handoff-1" };

async function createDatabase(versionCount) {
  const fixture = await createPostgresTestDatabase();
  const database = new PostgresDatabase(fixture.pool);
  await database.prepare(`INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
    VALUES ('user-1', 'Test designer', 'designer@example.invalid', true, now(), now())`).run();
  await database.prepare("INSERT INTO workspace (id, name, created_by_user_id, created_at) VALUES ('workspace-1', 'Workspace', 'user-1', now())").run();
  await database.prepare("INSERT INTO project (id, workspace_id, name, created_by_user_id, created_at) VALUES ('project-1', 'workspace-1', 'Project', 'user-1', now())").run();
  await database.prepare(`INSERT INTO handoff (id, workspace_id, project_id, name, created_by_user_id, created_at)
    VALUES ('handoff-1', 'workspace-1', 'project-1', 'Handoff', 'user-1', now())`).run();
  for (let number = 1; number <= versionCount; number += 1) await addVersion(database, number);
  return { fixture, database };
}

async function addVersion(database, number) {
  await database.prepare(`INSERT INTO handoff_version
    (id, workspace_id, handoff_id, version_label, source, source_file_id, captured_at,
     content_hash, snapshot_json, created_by_user_id, created_at)
    VALUES (?, 'workspace-1', 'handoff-1', ?, 'figma', 'file-1', now(), ?, '{}', 'user-1', ?)`)
    .run(`v${number}`, `${number}.0`, String(number).repeat(64).slice(0, 64), `2026-12-0${number}T00:00:00.000Z`);
}

/** What createHandoffVersion does for a ticked box: resolve, insert the version, record. */
async function captureFix(database, number) {
  await database.transaction(async () => {
    const { baseVersionId } = await resolveFixBase(database, scope);
    await addVersion(database, number);
    await recordFixVersion(database, { ...scope, versionId: `v${number}`, baseVersionId, userId: "user-1", now: new Date().toISOString() });
  })();
}

async function publish(database, versionId) {
  await database.prepare("UPDATE handoff SET published_version_id = ? WHERE id = 'handoff-1'").run(versionId);
}

const publishedVersion = async (database) =>
  (await database.prepare("SELECT published_version_id AS id FROM handoff WHERE id = 'handoff-1'").get()).id;

test("fixing twice in a row keeps comparing against the last good version", async () => {
  const { fixture, database } = await createDatabase(3);
  try {
    await captureFix(database, 4);
    assert.equal(await defaultCompareFromId(database, { ...scope, versionId: "v4" }), "v2");
    await captureFix(database, 5);
    assert.equal(await defaultCompareFromId(database, { ...scope, versionId: "v5" }), "v2");
    assert.equal(await defaultCompareFromId(database, { ...scope, versionId: "v3" }), "v2");
    // A later version without the box compares with the one just before, as before.
    await addVersion(database, 6);
    assert.equal(await defaultCompareFromId(database, { ...scope, versionId: "v6" }), "v5");
    await captureFix(database, 7);
    assert.equal(await defaultCompareFromId(database, { ...scope, versionId: "v7" }), "v5");
  } finally {
    await fixture.close();
  }
});

test("there is nothing to compare a fix of the first version against", async () => {
  const { fixture, database } = await createDatabase(1);
  try {
    await assert.rejects(resolveFixBase(database, scope), /first one/);
  } finally {
    await fixture.close();
  }
});

test("a fix takes over the review link only from a version it skips", async () => {
  const { fixture, database } = await createDatabase(3);
  try {
    await publish(database, "v3");
    await captureFix(database, 4);
    assert.equal(await publishedVersion(database), "v4");

    await publish(database, "v2");
    await captureFix(database, 5);
    assert.equal(await publishedVersion(database), "v2", "the base itself is not skipped");
  } finally {
    await fixture.close();
  }
});

test("an unpublished handoff stays unpublished", async () => {
  const { fixture, database } = await createDatabase(3);
  try {
    await captureFix(database, 4);
    assert.equal(await publishedVersion(database), null);
  } finally {
    await fixture.close();
  }
});

test("deleting either version removes the pointer and versions stay immutable", async () => {
  const { fixture, database } = await createDatabase(3);
  try {
    await captureFix(database, 4);
    await database.prepare("DELETE FROM handoff_version WHERE id = 'v2'").run();
    assert.equal(await defaultCompareFromId(database, { ...scope, versionId: "v4" }), "v3");
    const rows = await database.prepare("SELECT COUNT(*) AS count FROM handoff_version_compare_base").get();
    assert.equal(Number(rows.count), 0);
    await assert.rejects(
      database.prepare("UPDATE handoff_version SET version_label = 'Edited' WHERE id = 'v4'").run(),
      /Handoff versions are immutable/,
    );
  } finally {
    await fixture.close();
  }
});

test("the version menu can point at an older version, and refuses anything else", async () => {
  const { fixture, database } = await createDatabase(4);
  try {
    const input = { ...scope, versionId: "v4", userId: "user-1" };
    assert.deepEqual(await setCompareBase(database, { ...input, baseVersionId: "v1" }), { versionId: "v4", compareBaseVersionId: "v1" });
    assert.equal(await defaultCompareFromId(database, { ...scope, versionId: "v4" }), "v1");
    // The version just before is the default, so it clears the pointer.
    assert.deepEqual(await setCompareBase(database, { ...input, baseVersionId: "v3" }), { versionId: "v4", compareBaseVersionId: null });
    await setCompareBase(database, { ...input, baseVersionId: "v2" });
    await setCompareBase(database, { ...input, baseVersionId: null });
    assert.equal(await defaultCompareFromId(database, { ...scope, versionId: "v4" }), "v3");
    await assert.rejects(setCompareBase(database, { ...input, versionId: "v2", baseVersionId: "v4" }), /older version/);
    await assert.rejects(setCompareBase(database, { ...input, baseVersionId: "elsewhere" }), /from this handoff/);
    await assert.rejects(setCompareBase(database, { ...input, versionId: "missing", baseVersionId: null }), /not found/);
  } finally {
    await fixture.close();
  }
});
