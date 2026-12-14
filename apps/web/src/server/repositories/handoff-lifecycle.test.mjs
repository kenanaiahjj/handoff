import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createPostgresTestFixture } from "../test-support/postgres-test-fixture.mjs";
import {
  assertReusableAssetReferences,
  deleteHandoffInDatabase,
  deleteHandoffVersionInDatabase,
} from "../services/handoff-lifecycle.ts";
import { isWorkspaceRoleAllowed } from "../services/workspace-role-policy.ts";

const fixture = await createPostgresTestFixture();
const { database, pool } = fixture;

await pool.query(`
  CREATE TABLE project (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, UNIQUE (id, workspace_id));
  CREATE TABLE handoff_version (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    handoff_id TEXT NOT NULL,
    version_label TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (id, workspace_id)
  );
  CREATE TABLE handoff (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    review_share_id TEXT,
    review_link_code TEXT,
    published_version_id TEXT,
    published_at TEXT,
    published_by_user_id TEXT,
    sharing_mode TEXT NOT NULL DEFAULT 'workspace',
    UNIQUE (id, workspace_id),
    FOREIGN KEY (project_id, workspace_id) REFERENCES project (id, workspace_id) ON DELETE CASCADE
  );
  ALTER TABLE handoff_version
    ADD CONSTRAINT handoff_version_handoff_fk
    FOREIGN KEY (handoff_id, workspace_id) REFERENCES handoff (id, workspace_id) ON DELETE CASCADE;
  ALTER TABLE handoff
    ADD CONSTRAINT handoff_published_version_fk
    FOREIGN KEY (published_version_id) REFERENCES handoff_version (id) ON DELETE SET NULL;
  CREATE TABLE IF NOT EXISTS handoff_version_snapshot (version_id TEXT PRIMARY KEY, encoding TEXT NOT NULL, compressed BYTEA NOT NULL, raw_bytes INTEGER NOT NULL, frame_index TEXT NOT NULL);
  CREATE TABLE handoff_asset (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    handoff_version_id TEXT NOT NULL,
    object_key TEXT NOT NULL,
    FOREIGN KEY (handoff_version_id, workspace_id) REFERENCES handoff_version (id, workspace_id) ON DELETE CASCADE
  );
  CREATE TABLE handoff_invite (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    handoff_id TEXT NOT NULL,
    FOREIGN KEY (handoff_id, workspace_id) REFERENCES handoff (id, workspace_id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS project_member (project_id TEXT, workspace_id TEXT, email TEXT, role TEXT, added_by_user_id TEXT, created_at TEXT);
  CREATE TABLE handoff_comment (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    handoff_version_id TEXT NOT NULL,
    FOREIGN KEY (handoff_version_id, workspace_id) REFERENCES handoff_version (id, workspace_id) ON DELETE CASCADE
  );
  CREATE TABLE motion_clip (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    handoff_id TEXT NOT NULL,
    screen_id TEXT NOT NULL,
    object_key TEXT UNIQUE,
    poster_object_key TEXT UNIQUE,
    prototype_url TEXT,
    status TEXT NOT NULL DEFAULT 'ready',
    added_in_version_id TEXT NOT NULL REFERENCES handoff_version (id) ON DELETE RESTRICT,
    removed_in_version_id TEXT REFERENCES handoff_version (id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (handoff_id, workspace_id) REFERENCES handoff (id, workspace_id) ON DELETE CASCADE
  );
`);

const objectKey = "a".repeat(48);
const now = "2026-11-09T12:00:00.000Z";
for (const [projectId, handoffId] of [["project-a", "handoff-a"], ["project-b", "handoff-b"]]) {
  await database.prepare("INSERT INTO project (id, workspace_id) VALUES (?, ?)").run(projectId, "workspace-a");
  await database.prepare(`INSERT INTO handoff
    (id, workspace_id, project_id, name, created_at, review_share_id, published_version_id, published_at, published_by_user_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(handoffId, "workspace-a", projectId, handoffId, now, `share-${handoffId}`, null, null, null);
}
for (const [handoffId, versionId, label, createdAt] of [
  ["handoff-a", "version-a1", "1", "2026-11-09T10:00:00.000Z"],
  ["handoff-a", "version-a2", "2", "2026-11-09T11:00:00.000Z"],
  ["handoff-b", "version-b1", "1", "2026-11-09T11:30:00.000Z"],
]) {
  await database.prepare("INSERT INTO handoff_version (id, workspace_id, handoff_id, version_label, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(versionId, "workspace-a", handoffId, label, createdAt);
  await database.prepare("INSERT INTO handoff_asset (id, workspace_id, handoff_version_id, object_key) VALUES (?, ?, ?, ?)")
    .run(`asset-${versionId}`, "workspace-a", versionId, objectKey);
}
await database.prepare("UPDATE handoff SET published_version_id = ? WHERE id = ?").run("version-a1", "handoff-a");
await database.prepare("INSERT INTO handoff_invite (id, workspace_id, handoff_id) VALUES (?, ?, ?)").run("invite-a", "workspace-a", "handoff-a");
await database.prepare("INSERT INTO handoff_comment (id, workspace_id, handoff_version_id) VALUES (?, ?, ?)").run("comment-a", "workspace-a", "version-a1");

after(async () => fixture.close());

test("deleting a version preserves shared assets and unpublishes that version", async () => {
  const result = await deleteHandoffVersionInDatabase(database, {
    workspaceId: "workspace-a",
    projectId: "project-a",
    handoffId: "handoff-a",
    versionId: "version-a1",
  });

  assert.deepEqual(result, {
    deletedVersionId: "version-a1",
    remainingLatestVersionId: "version-a2",
    unreferencedObjectKeys: [],
  });
  assert.equal((await database.prepare("SELECT published_version_id AS id FROM handoff WHERE id = ?").get("handoff-a")).id, null);
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM handoff_comment WHERE id = ?").get("comment-a")).count, 0);
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM handoff_asset WHERE object_key = ?").get(objectKey)).count, 2);
  await assert.rejects(assertReusableAssetReferences(database, {
      workspaceId: "workspace-a",
      handoffId: "handoff-a",
      sourceVersionId: "version-a1",
      objectKeys: [objectKey],
    }), /Reusable asset source version is no longer available/);
});

test("deleting a handoff keeps assets referenced elsewhere and cascades its data", async () => {
  const result = await deleteHandoffInDatabase(database, { workspaceId: "workspace-a", projectId: "project-a", handoffId: "handoff-a" });

  assert.deepEqual(result, { handoffId: "handoff-a", unreferencedObjectKeys: [] });
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM handoff WHERE id = ?").get("handoff-a")).count, 0);
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM handoff_invite WHERE id = ?").get("invite-a")).count, 0);
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM handoff_version WHERE handoff_id = ?").get("handoff-a")).count, 0);
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM handoff_asset WHERE object_key = ?").get(objectKey)).count, 1);
});

test("deleting the last reference returns its object key for cleanup", async () => {
  const result = await deleteHandoffInDatabase(database, { workspaceId: "workspace-a", projectId: "project-b", handoffId: "handoff-b" });

  assert.deepEqual(result, { handoffId: "handoff-b", unreferencedObjectKeys: [objectKey] });
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM handoff_asset WHERE object_key = ?").get(objectKey)).count, 0);
});

async function motionHandoff(handoffId, versionCount) {
  const projectId = `project-${handoffId}`;
  await database.prepare("INSERT INTO project (id, workspace_id) VALUES (?, ?)").run(projectId, "workspace-a");
  await database.prepare("INSERT INTO handoff (id, workspace_id, project_id, name, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(handoffId, "workspace-a", projectId, handoffId, now);
  const versionIds = [];
  for (let index = 1; index <= versionCount; index += 1) {
    const versionId = `${handoffId}-v${index}`;
    await database.prepare("INSERT INTO handoff_version (id, workspace_id, handoff_id, version_label, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(versionId, "workspace-a", handoffId, String(index), `2026-12-0${index}T00:00:00.000Z`);
    versionIds.push(versionId);
  }
  return { projectId, versionIds };
}

async function addClip(id, handoffId, { added, removed = null, keyChar = null, linkOnly = false }) {
  await database.prepare(`INSERT INTO motion_clip
    (id, workspace_id, handoff_id, screen_id, object_key, poster_object_key, prototype_url, added_in_version_id, removed_in_version_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, "workspace-a", handoffId, "screen-1", linkOnly ? null : keyChar.repeat(48), linkOnly ? null : `${keyChar}${"0".repeat(47)}`, linkOnly ? "https://proto.example.com" : null, added, removed, now);
}

const stamps = async (id) => database.prepare(
  "SELECT added_in_version_id AS added, removed_in_version_id AS removed FROM motion_clip WHERE id = ?",
).get(id);

test("deleting a handoff deletes its motion clips and returns their files", async () => {
  const { projectId, versionIds: [v1, v2] } = await motionHandoff("handoff-motion-1", 2);
  await addClip("clip-1a", "handoff-motion-1", { added: v1, removed: v2, keyChar: "b" });
  await addClip("clip-1b", "handoff-motion-1", { added: v2, keyChar: "c" });
  await addClip("clip-1c", "handoff-motion-1", { added: v1, linkOnly: true });

  const result = await deleteHandoffInDatabase(database, { workspaceId: "workspace-a", projectId, handoffId: "handoff-motion-1" });

  assert.deepEqual(new Set(result.unreferencedObjectKeys), new Set(["b".repeat(48), `b${"0".repeat(47)}`, "c".repeat(48), `c${"0".repeat(47)}`]));
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM motion_clip WHERE handoff_id = ?").get("handoff-motion-1")).count, 0);
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM handoff_version WHERE handoff_id = ?").get("handoff-motion-1")).count, 0);
});

test("deleting a middle version moves motion stamps to the next newer version", async () => {
  const { projectId, versionIds: [v1, v2, v3] } = await motionHandoff("handoff-motion-2", 3);
  await addClip("clip-2a", "handoff-motion-2", { added: v2, keyChar: "d" });
  await addClip("clip-2b", "handoff-motion-2", { added: v1, removed: v2, keyChar: "e" });
  // Only ever shown on v2: added there and removed in v3.
  await addClip("clip-2c", "handoff-motion-2", { added: v2, removed: v3, keyChar: "f" });

  const result = await deleteHandoffVersionInDatabase(database, { workspaceId: "workspace-a", projectId, handoffId: "handoff-motion-2", versionId: v2 });

  assert.deepEqual(await stamps("clip-2a"), { added: v3, removed: null });
  assert.deepEqual(await stamps("clip-2b"), { added: v1, removed: v3 });
  assert.equal(await stamps("clip-2c"), undefined);
  assert.deepEqual(new Set(result.unreferencedObjectKeys), new Set(["f".repeat(48), `f${"0".repeat(47)}`]));
});

test("deleting the latest version drops clips added there and brings back clips removed there", async () => {
  const { projectId, versionIds: [v1, v2] } = await motionHandoff("handoff-motion-3", 2);
  await addClip("clip-3a", "handoff-motion-3", { added: v2, keyChar: "1" });
  await addClip("clip-3b", "handoff-motion-3", { added: v1, removed: v2, keyChar: "2" });
  await addClip("clip-3c", "handoff-motion-3", { added: v1, keyChar: "3" });

  const result = await deleteHandoffVersionInDatabase(database, { workspaceId: "workspace-a", projectId, handoffId: "handoff-motion-3", versionId: v2 });

  assert.equal(result.remainingLatestVersionId, v1);
  assert.equal(await stamps("clip-3a"), undefined);
  assert.deepEqual(await stamps("clip-3b"), { added: v1, removed: null });
  assert.deepEqual(await stamps("clip-3c"), { added: v1, removed: null });
  assert.deepEqual(new Set(result.unreferencedObjectKeys), new Set(["1".repeat(48), `1${"0".repeat(47)}`]));
});

test("a version can't be deleted behind the motion stamps' back", async () => {
  const { versionIds: [v1] } = await motionHandoff("handoff-motion-4", 1);
  await addClip("clip-4a", "handoff-motion-4", { added: v1, linkOnly: true });
  await assert.rejects(database.prepare("DELETE FROM handoff_version WHERE id = ?").run(v1), /foreign key|violates/i);
});

test("strict role checks allow only owners and designers", () => {
  assert.equal(isWorkspaceRoleAllowed("owner", ["owner", "designer"]), true);
  assert.equal(isWorkspaceRoleAllowed("designer", ["owner", "designer"]), true);
  assert.equal(isWorkspaceRoleAllowed("reviewer", ["owner", "designer"]), false);
  assert.equal(isWorkspaceRoleAllowed("developer", ["owner", "designer"]), false);
  assert.equal(isWorkspaceRoleAllowed("qa", ["owner", "designer"]), false);
});
