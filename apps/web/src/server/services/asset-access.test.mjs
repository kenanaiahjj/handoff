import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createPostgresTestFixture } from "../test-support/postgres-test-fixture.mjs";

const fixture = await createPostgresTestFixture();
const { database, pool } = fixture;

await pool.query(`
  CREATE TABLE workspace_membership (workspace_id TEXT, user_id TEXT, role TEXT, PRIMARY KEY (workspace_id, user_id));
  CREATE TABLE project (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, pd_in_charge_user_id TEXT);
  CREATE TABLE project_member (project_id TEXT, workspace_id TEXT, email TEXT);
  CREATE TABLE handoff (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, project_id TEXT NOT NULL, sharing_mode TEXT, review_share_id TEXT, published_version_id TEXT);
  CREATE TABLE handoff_invite (handoff_id TEXT, workspace_id TEXT, email TEXT, revoked_at TEXT, expires_at TEXT);
  CREATE TABLE handoff_version (id TEXT PRIMARY KEY, handoff_id TEXT NOT NULL);
  CREATE TABLE handoff_asset (id TEXT PRIMARY KEY, workspace_id TEXT, handoff_version_id TEXT, object_key TEXT, file_name TEXT, content_type TEXT, size_bytes INTEGER, sha256 TEXT);
`);

const run = (sql, ...values) => database.prepare(sql).run(...values);
for (const [userId, role] of [["olive", "owner"], ["dana", "designer"], ["riley", "reviewer"], ["rory", "reviewer"], ["devi", "developer"], ["quinn", "qa"], ["pat", "reviewer"], ["odd", "guest"]]) {
  await run("INSERT INTO workspace_membership VALUES ('w', ?, ?)", userId, role);
}
await run("INSERT INTO workspace_membership VALUES ('other', 'stranger', 'owner')");
await run("INSERT INTO project VALUES ('p1', 'w', NULL), ('p2', 'w', 'pat'), ('p3', 'w', NULL)");
await run("INSERT INTO project_member VALUES ('p3', 'w', 'quinn@example.invalid')");
// h1: invited Riley. h2: private (Pat leads its project). h3: shared with the workspace and published. h4: Quinn's project.
await run(`INSERT INTO handoff VALUES
  ('h1', 'w', 'p1', 'invite', NULL, NULL),
  ('h2', 'w', 'p2', 'invite', NULL, NULL),
  ('h3', 'w', 'p1', 'workspace', 'share-3', 'v3'),
  ('h4', 'w', 'p3', 'invite', NULL, NULL),
  ('h5', 'w', 'p1', 'workspace', 'share-5', NULL)`);
await run(`INSERT INTO handoff_invite VALUES
  ('h1', 'w', 'Riley@Example.invalid', NULL, NULL),
  ('h2', 'w', 'rory@example.invalid', '2026-01-01T00:00:00.000Z', NULL),
  ('h4', 'w', 'rory@example.invalid', NULL, '2020-01-01T00:00:00.000Z')`);
await run("INSERT INTO handoff_version VALUES ('v1', 'h1'), ('v2', 'h2'), ('v2b', 'h2'), ('v3', 'h3'), ('v4', 'h4'), ('v5', 'h5')");
const assetRows = [
  // The same image reused across handoffs h1 and h2 (unchanged screen, different file names).
  ["a1", "w", "v1", "w/shared.png", "home.png", "image/png", 10, "s1"],
  ["a2", "w", "v2", "w/shared.png", "home-renamed.png", "image/png", 10, "s1"],
  ["a3", "w", "v2", "w/h2-only.png", "private.png", "image/png", 11, "s2"],
  ["a4", "w", "v2b", "w/h2-only.png", "private.png", "image/png", 11, "s2"],
  ["a5", "w", "v3", "w/h3.png", "published.png", "image/png", 12, "s3"],
  ["a6", "w", "v4", "w/h4.svg", "icon.svg", "image/svg+xml", 13, "s4"],
  ["a7", "w", "v5", "w/h5.png", "unpublished.png", "image/png", 14, "s5"],
  ["a8", "other", "vx", "other/secret.png", "secret.png", "image/png", 15, "s6"],
];
for (const row of assetRows) await run("INSERT INTO handoff_asset VALUES (?, ?, ?, ?, ?, ?, ?, ?)", ...row);

const { findAssetForViewer } = await import("./asset-access.ts");
const { visibleHandoffIds } = await import("./review-visibility.ts");

after(async () => fixture.close());

/** The checks the image route made before, one query at a time, kept here as the reference. */
async function previousRules(objectKey, viewer) {
  const asset = await database.prepare(
    `SELECT handoff_asset.id, handoff_asset.workspace_id AS workspaceId, handoff_asset.handoff_version_id AS versionId,
            handoff_asset.object_key AS objectKey, handoff_asset.file_name AS fileName, handoff_asset.content_type AS contentType,
            handoff_asset.size_bytes AS sizeBytes, handoff_asset.sha256
     FROM handoff_asset WHERE handoff_asset.object_key = ?`,
  ).get(objectKey);
  if (!asset) return { status: 404, error: "Asset not found." };
  const membership = await database.prepare("SELECT role FROM workspace_membership WHERE workspace_id = ? AND user_id = ?").get(asset.workspaceId, viewer.id);
  if (!membership) return { status: 404, error: "Workspace not found." };
  if (!["owner", "designer", "reviewer", "developer", "qa"].includes(membership.role)) return { status: 403, error: "Only owners and designers can do this." };
  const visible = await visibleHandoffIds(asset.workspaceId, { id: viewer.id, email: viewer.email, role: membership.role });
  if (visible) {
    const handoffIds = await database.prepare(
      `SELECT DISTINCT handoff_version.handoff_id AS handoffId FROM handoff_asset
       JOIN handoff_version ON handoff_version.id = handoff_asset.handoff_version_id
       WHERE handoff_asset.object_key = ? AND handoff_asset.workspace_id = ?`,
    ).all(objectKey, asset.workspaceId);
    if (!handoffIds.some((row) => visible.has(row.handoffId))) return { status: 404, error: "Asset not found." };
  }
  return { status: 200, objectKey: asset.objectKey, workspaceId: asset.workspaceId, contentType: asset.contentType, sizeBytes: asset.sizeBytes, sha256: asset.sha256 };
}

function summary(result) {
  if (!result.ok) return { status: result.status, error: result.error };
  const { objectKey, workspaceId, contentType, sizeBytes, sha256 } = result.asset;
  return { status: 200, objectKey, workspaceId, contentType, sizeBytes, sha256 };
}

const viewers = ["olive", "dana", "riley", "rory", "devi", "quinn", "pat", "odd", "stranger", "nobody"]
  .map((id) => ({ id, email: `${id}@example.invalid` }));
const keys = [...new Set(assetRows.map((row) => row[3]))].concat("w/missing.png");

test("every person and file gets the same answer as before", async () => {
  let compared = 0;
  for (const viewer of viewers) {
    for (const key of keys) {
      assert.deepEqual(summary(await findAssetForViewer(key, viewer)), await previousRules(key, viewer), `${viewer.id} → ${key}`);
      compared += 1;
    }
  }
  assert.equal(compared, viewers.length * keys.length);
});

test("spot checks of who can open what", async () => {
  const open = async (id, key) => summary(await findAssetForViewer(key, { id, email: `${id}@example.invalid` })).status;
  assert.equal(await open("olive", "w/h2-only.png"), 200, "owners see everything in their workspace");
  assert.equal(await open("dana", "w/h5.png"), 200, "designers see unpublished handoffs");
  assert.equal(await open("riley", "w/shared.png"), 200, "an invite to one handoff opens an image it shares with another");
  assert.equal(await open("riley", "w/h2-only.png"), 404, "but not images only in handoffs they can't see");
  assert.equal(await open("rory", "w/h2-only.png"), 404, "a revoked invite gives nothing");
  assert.equal(await open("rory", "w/h4.svg"), 404, "an expired invite gives nothing");
  assert.equal(await open("rory", "w/h3.png"), 200, "a published workspace-shared handoff is open to every member");
  assert.equal(await open("rory", "w/h5.png"), 404, "an unpublished one is not");
  assert.equal(await open("quinn", "w/h4.svg"), 200, "project members see their project");
  assert.equal(await open("pat", "w/h2-only.png"), 200, "the PD in charge sees their project");
  assert.equal(await open("odd", "w/h3.png"), 403, "an unknown role is refused");
  assert.equal(await open("stranger", "w/h3.png"), 404, "another workspace's owner can't open it");
  assert.equal(await open("olive", "other/secret.png"), 404, "nor can this workspace's owner open theirs");
  assert.equal(await open("olive", "w/missing.png"), 404);
});

test("owners and designers need only one query; reviewers keep the visibility check", async () => {
  const original = pool.query.bind(pool);
  let count = 0;
  pool.query = (...args) => { count += 1; return original(...args); };
  try {
    await findAssetForViewer("w/shared.png", { id: "olive", email: "olive@example.invalid" });
    assert.equal(count, 1);
    count = 0;
    await findAssetForViewer("w/shared.png", { id: "riley", email: "riley@example.invalid" });
    assert.equal(count, 3);
  } finally {
    pool.query = original;
  }
});
