import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createPostgresTestFixture } from "../test-support/postgres-test-fixture.mjs";

const fixture = await createPostgresTestFixture();
const { database, pool } = fixture;
await pool.query(`
  CREATE TABLE "user" (id TEXT PRIMARY KEY, name TEXT, image TEXT);
  CREATE TABLE handoff_version (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    handoff_id TEXT NOT NULL,
    version_label TEXT NOT NULL,
    snapshot_json TEXT NOT NULL DEFAULT '{"frames":[]}',
    created_at TEXT NOT NULL
  );
  CREATE TABLE handoff_version_snapshot (version_id TEXT PRIMARY KEY, frame_index TEXT NOT NULL);
  CREATE TABLE handoff_comment (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    handoff_version_id TEXT NOT NULL REFERENCES handoff_version (id),
    frame_id TEXT NOT NULL,
    source_node_id TEXT,
    x DOUBLE PRECISION,
    y DOUBLE PRECISION,
    parent_comment_id TEXT REFERENCES handoff_comment (id),
    body TEXT NOT NULL,
    resolved_at TEXT,
    resolved_by_user_id TEXT,
    created_by_user_id TEXT,
    created_by_invite_id TEXT,
    author_label TEXT,
    author_role TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE comment_attachment (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    handoff_version_id TEXT NOT NULL,
    comment_id TEXT,
    content_type TEXT NOT NULL,
    bytes BYTEA NOT NULL,
    width INTEGER,
    height INTEGER,
    created_at TEXT NOT NULL
  );
`);

const frames = (list) => JSON.stringify(list.map(([sourceFrameId, name]) => ({ sourceFrameId, name })));
const addVersion = async (id, handoffId, label, createdAt, screens) => {
  await database.prepare("INSERT INTO handoff_version (id, workspace_id, handoff_id, version_label, created_at) VALUES (?, 'ws', ?, ?, ?)")
    .run(id, handoffId, label, createdAt);
  await database.prepare("INSERT INTO handoff_version_snapshot (version_id, frame_index) VALUES (?, ?)").run(id, frames(screens));
};
// v1: Home (1:1), Settings (1:2), Old (1:3). v2: Home kept, Settings rebuilt as 2:2, Old removed.
await addVersion("v1", "h1", "1.0", "2026-12-01T00:00:00.000Z", [["1:1", "Home"], ["1:2", "Settings"], ["1:3", "Old"]]);
await addVersion("v2", "h1", "1.1", "2026-12-05T00:00:00.000Z", [["1:1", "Home"], ["2:2", "Settings"]]);
await addVersion("v3", "h1", "1.2", "2026-12-09T00:00:00.000Z", [["1:1", "Home"], ["2:2", "Settings"]]);
await addVersion("other", "h2", "1.0", "2026-12-02T00:00:00.000Z", [["1:1", "Home"]]);

const comment = (id, versionId, frameId, { parent = null, resolvedAt = null, createdAt = "2026-12-02T00:00:00.000Z", x = 10, y = 20 } = {}) =>
  database.prepare(
    `INSERT INTO handoff_comment (id, workspace_id, handoff_version_id, frame_id, x, y, parent_comment_id, body, resolved_at, author_label, author_role, created_at)
     VALUES (?, 'ws', ?, ?, ?, ?, ?, ?, ?, 'Guest', 'qa', ?)`,
  ).run(id, versionId, frameId, x, y, parent, `body ${id}`, resolvedAt, createdAt);

await comment("open-home", "v1", "1:1");
await comment("reply-home", "v1", "1:1", { parent: "open-home", createdAt: "2026-12-03T00:00:00.000Z" });
await comment("open-settings", "v1", "1:2");
await comment("open-old", "v1", "1:3");
await comment("resolved-early", "v1", "1:1", { resolvedAt: "2026-12-04T00:00:00.000Z" });
await comment("resolved-later", "v1", "1:1", { resolvedAt: "2026-12-06T00:00:00.000Z" });
await comment("own-v2", "v2", "1:1", { createdAt: "2026-12-06T00:00:00.000Z" });
await comment("other-handoff", "other", "1:1");

const comments = await import("./comments.ts");
const { placeCarriedComments, pairEarlierScreens } = await import("../services/comment-carryover.ts");
const attachments = await import("../services/comment-attachments.ts");

after(async () => fixture.close());

const ids = (rows) => rows.map((row) => row.id).sort();

test("a version shows its own threads and the ones still open when it was made", async () => {
  const visible = await comments.listVisibleComments({ workspaceId: "ws", versionId: "v2" });
  assert.deepEqual(ids(visible), ["open-home", "open-old", "open-settings", "own-v2", "reply-home", "resolved-later"]);
  assert.equal(visible.find((row) => row.id === "open-home").carriedFromVersionLabel, "1.0");
  assert.equal(visible.find((row) => row.id === "own-v2").carriedFromVersionLabel, null);
});

test("an earlier version doesn't show threads from later ones", async () => {
  const visible = await comments.listVisibleComments({ workspaceId: "ws", versionId: "v1" });
  assert.ok(!ids(visible).includes("own-v2"));
  assert.ok(ids(visible).includes("resolved-early"));
});

test("a review link carries threads only from versions it can see", async () => {
  const visible = await comments.listVisibleComments({ workspaceId: "ws", versionId: "v2", carryFromVersionIds: ["v2"] });
  assert.deepEqual(ids(visible), ["own-v2"]);
});

test("paging counts carried threads", async () => {
  const page = await comments.listVisibleCommentsPage({ workspaceId: "ws", versionId: "v3", offset: 0, limit: 2 });
  assert.equal(page.total, 5); // resolved-later was resolved before v3 was made
  assert.equal(page.items.length, 2);
});

test("carried threads land on the matching screen, or lose their pin when it is gone", async () => {
  const placed = await placeCarriedComments("v2", await comments.listVisibleComments({ workspaceId: "ws", versionId: "v2" }));
  const byId = new Map(placed.map((row) => [row.id, row]));
  assert.equal(byId.get("open-home").frameId, "1:1");
  assert.equal(byId.get("open-settings").frameId, "2:2");
  assert.equal(byId.get("open-settings").x, 10);
  assert.equal(byId.get("open-old").screenGone, true);
  assert.equal(byId.get("open-old").screenName, "Old");
  assert.equal(byId.get("open-old").x, null);
});

test("resolving a carried thread from a newer version resolves the one thread", async () => {
  assert.equal(await comments.setCommentResolved({ workspaceId: "ws", versionId: "v3", commentId: "open-settings", resolved: true, updatedBy: null }), true);
  const row = await database.prepare("SELECT resolved_at AS resolvedAt FROM handoff_comment WHERE id = ?").get("open-settings");
  assert.ok(row.resolvedAt);
  // Still shown (as resolved) on versions made before it was resolved.
  assert.ok(ids(await comments.listVisibleComments({ workspaceId: "ws", versionId: "v3" })).includes("open-settings"));
  // Another handoff's thread can't be resolved through this version.
  assert.equal(await comments.setCommentResolved({ workspaceId: "ws", versionId: "v3", commentId: "other-handoff", resolved: true, updatedBy: null }), false);
});

test("a thread is found for replies only where it is visible", async () => {
  const thread = await comments.findVisibleThread({ workspaceId: "ws", versionId: "v3", commentId: "open-home" });
  assert.equal(thread.versionId, "v1");
  assert.equal(await comments.findVisibleThread({ workspaceId: "ws", versionId: "v3", commentId: "resolved-early" }), null);
  assert.equal(await comments.findVisibleThread({ workspaceId: "ws", versionId: "v3", commentId: "reply-home" }), null);
});

test("images on carried threads can be loaded from the newer version", async () => {
  await database.prepare("INSERT INTO comment_attachment (id, workspace_id, handoff_version_id, comment_id, content_type, bytes, created_at) VALUES ('img', 'ws', 'v1', 'open-home', 'image/png', ?, '2026-12-02T00:00:00.000Z')")
    .run(Buffer.from([1, 2, 3]));
  assert.ok(await attachments.getCommentAttachment({ workspaceId: "ws", versionId: "v3", attachmentId: "img" }));
  assert.equal(await attachments.getCommentAttachment({ workspaceId: "ws", versionId: "other", attachmentId: "img" }), null);
  const listed = await attachments.withAttachments("ws", [{ id: "open-home" }]);
  assert.equal(listed[0].attachments.length, 1);
});

test("screens pair by id, then by a name unique on both sides", () => {
  const pairs = pairEarlierScreens(
    new Map([["a", "Home"], ["b", "Card"], ["c", "Card"], ["d", "Gone"]]),
    new Map([["a", "Home"], ["x", "Card"], ["y", "Card"]]),
  );
  assert.equal(pairs.get("a"), "a");
  assert.equal(pairs.get("b"), null);
  assert.equal(pairs.get("d"), null);
});
