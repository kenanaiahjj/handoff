import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createPostgresTestFixture } from "../test-support/postgres-test-fixture.mjs";

const fixture = await createPostgresTestFixture();
const { pool } = fixture;
after(() => fixture.close());
process.env.BETTER_AUTH_SECRET ??= "asbir-figma-plugin-test-secret-over-thirty-two-bytes";
process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
// Loaded after the test database exists: the auth module connects on import.
const { bearerToken, CaptureSessionInputError, listCaptureTargets, pluginProjectIcon, startCaptureSessionFor } = await import("./figma-plugin.ts");
const { WorkspaceAccessError } = await import("../workspace-access.ts");

const ids = {
  w1: "00000000-0000-4000-8000-000000000001",
  w2: "00000000-0000-4000-8000-000000000002",
  p1: "00000000-0000-4000-8000-000000000011",
  p2: "00000000-0000-4000-8000-000000000012",
  p3: "00000000-0000-4000-8000-000000000013",
  h1: "00000000-0000-4000-8000-000000000021",
  h2: "00000000-0000-4000-8000-000000000022",
  hArchived: "00000000-0000-4000-8000-000000000023",
};

await pool.query(`
  CREATE TABLE "user" (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT);
  CREATE TABLE workspace (id TEXT PRIMARY KEY, name TEXT NOT NULL);
  CREATE TABLE workspace_membership (workspace_id TEXT, user_id TEXT, role TEXT, created_at TEXT DEFAULT '');
  CREATE TABLE project (id TEXT PRIMARY KEY, workspace_id TEXT, name TEXT);
  CREATE TABLE handoff (id TEXT PRIMARY KEY, workspace_id TEXT, project_id TEXT, name TEXT, created_at TEXT, archived_at TEXT, review_share_id TEXT, review_link_code TEXT, published_version_id TEXT, published_at TEXT, published_by_user_id TEXT, sharing_mode TEXT);
  CREATE TABLE handoff_version (id TEXT PRIMARY KEY, workspace_id TEXT, handoff_id TEXT, version_label TEXT, created_at TEXT);
  CREATE TABLE handoff_version_compare_base (version_id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, base_version_id TEXT NOT NULL, set_by_user_id TEXT, set_at TEXT NOT NULL);
  CREATE TABLE capture_session (id TEXT PRIMARY KEY, workspace_id TEXT, project_id TEXT, handoff_id TEXT, handoff_name TEXT,
    version_label TEXT, release_note TEXT, fixes_current_version BOOLEAN NOT NULL DEFAULT false, created_by_user_id TEXT, token_hash TEXT, expires_at TEXT, used_at TEXT, created_at TEXT);
  CREATE TABLE project_icon (project_id TEXT PRIMARY KEY, content_type TEXT, bytes BYTEA, sha256 TEXT, updated_by_user_id TEXT, updated_at TEXT);
  INSERT INTO "user" VALUES ('ana', 'Ana', 'ana@example.com');
  INSERT INTO workspace VALUES ('${ids.w1}', 'Studio'), ('${ids.w2}', 'Client');
  INSERT INTO workspace_membership (workspace_id, user_id, role) VALUES ('${ids.w1}', 'ana', 'designer'), ('${ids.w2}', 'ana', 'reviewer');
  INSERT INTO project VALUES ('${ids.p1}', '${ids.w1}', 'App'), ('${ids.p2}', '${ids.w1}', 'Site'), ('${ids.p3}', '${ids.w2}', 'Hidden');
  INSERT INTO handoff VALUES
    ('${ids.h1}', '${ids.w1}', '${ids.p1}', 'Checkout', '2026-11-01', NULL),
    ('${ids.h2}', '${ids.w1}', '${ids.p1}', 'Onboarding', '2026-11-02', NULL),
    ('${ids.hArchived}', '${ids.w1}', '${ids.p1}', 'Old', '2026-10-01', '2026-11-05');
  INSERT INTO handoff_version VALUES
    ('v1', '${ids.w1}', '${ids.h1}', '2.0.4 · Totals', '2026-11-20'),
    ('v2', '${ids.w1}', '${ids.h1}', '2.0.5 · Coupons', '2026-11-28');
  INSERT INTO project_icon VALUES
    ('${ids.p1}', 'image/png', '\\x89504e47'::bytea, 'abcdef0123456789abcdef', 'ana', '2026-11-01'),
    ('${ids.p3}', 'image/png', '\\x89504e47'::bytea, 'fedcba9876543210fedcba', 'ana', '2026-11-01');
`);

test("lists only workspaces the person can capture into, newest handoff first, with the next version", async () => {
  const workspaces = await listCaptureTargets("ana");
  assert.equal(workspaces.length, 1, "reviewer workspaces are left out");
  const [workspace] = workspaces;
  assert.deepEqual(workspace.projects.map((project) => project.name), ["App", "Site"]);
  const app = workspace.projects[0];
  assert.deepEqual(app.handoffs.map((handoff) => [handoff.name, handoff.latestVersionLabel, handoff.suggestedVersion]), [
    ["Checkout", "2.0.5 · Coupons", "2.0.6"],
    ["Onboarding", null, "1.0"],
  ]);
  assert.deepEqual(workspace.projects[1].handoffs, []);
  assert.deepEqual(workspace.projects.map((project) => project.iconVersion), ["abcdef012345", null], "a logo's fingerprint, or null without one");
});

test("the plugin gets a project's logo only where it could capture", async () => {
  const icon = await pluginProjectIcon("ana", ids.p1);
  assert.equal(icon?.contentType, "image/png");
  assert.deepEqual([...icon.bytes], [0x89, 0x50, 0x4e, 0x47]);
  assert.equal(await pluginProjectIcon("ana", ids.p3), null, "reviewer-only workspace");
  assert.equal(await pluginProjectIcon("ana", ids.p2), null, "no logo");
  assert.equal(await pluginProjectIcon("someone-else", ids.p1), null, "not a member");
});

test("starting a capture follows the same rules as the web form", async () => {
  const session = await startCaptureSessionFor({ userId: "ana", workspaceId: ids.w1, projectId: ids.p1, handoffId: ids.h1, versionLabel: "2.0.6" });
  assert.match(session.token, /^asbir_capture_/);
  await assert.rejects(startCaptureSessionFor({ userId: "ana", workspaceId: ids.w2, projectId: ids.p3, handoffName: "X", versionLabel: "1" }), (error) => error instanceof WorkspaceAccessError && error.status === 403);
  await assert.rejects(startCaptureSessionFor({ userId: "ana", workspaceId: ids.w1, projectId: ids.p3, handoffName: "X", versionLabel: "1" }), (error) => error instanceof CaptureSessionInputError && error.status === 404);
  await assert.rejects(startCaptureSessionFor({ userId: "ana", workspaceId: ids.w1, projectId: ids.p1, versionLabel: "1" }), (error) => error instanceof CaptureSessionInputError && error.status === 400);
});

test("reads a bearer token", () => {
  assert.equal(bearerToken(new Request("https://x", { headers: { Authorization: "Bearer asbir_figma_abc" } })), "asbir_figma_abc");
  assert.equal(bearerToken(new Request("https://x")), null);
});
