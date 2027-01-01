import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { buildPackage, layoutScreens } from "../../../../../skills/push-to-handoff/scripts/package.mjs";

// The local object store stands in for Supabase Storage, in a folder of its own.
const dataDirectory = await mkdtemp(path.join(tmpdir(), "handoff-publish-"));
Object.assign(process.env, {
  NODE_ENV: "development", ASBIR_LOCAL_DEV_MODE: "1", ASBIR_DATA_DIR: dataDirectory,
  ASBIR_LOCAL_STORAGE_SECRET: "publish-tools-test-only-secret-value", BETTER_AUTH_URL: "http://localhost:3000",
});
const { registerPublishTools } = await import("./publish-tools.ts");
const { getDatabase, setDatabasePoolForTests } = await import("../db.ts");
const { objectStore } = await import("../storage/supabase-object-store.ts");
const { createPostgresTestDatabase } = await import("../test-support/postgres-test-database.mjs");

const fixture = await createPostgresTestDatabase();
setDatabasePoolForTests(fixture.pool);
after(async () => {
  setDatabasePoolForTests(undefined);
  await fixture.close();
  await rm(dataDirectory, { recursive: true, force: true });
});

const workspaceId = randomUUID();
const projectId = randomUUID();
const otherWorkspaceId = randomUUID();
const database = getDatabase();
for (const [id, role] of [["designer", "designer"], ["developer", "developer"]]) {
  await database.prepare(`INSERT INTO "user" (id, name, email) VALUES (?, ?, ?)`).run(id, id, `${id}@example.invalid`);
  if (id === "designer") {
    for (const workspace of [workspaceId, otherWorkspaceId]) await database.prepare("INSERT INTO workspace (id, name, created_by_user_id, created_at) VALUES (?, 'Team', ?, now()::text)").run(workspace, id);
    await database.prepare("INSERT INTO project (id, workspace_id, name, created_by_user_id, created_at) VALUES (?, ?, 'Shop', ?, now()::text)").run(projectId, workspaceId, id);
    await database.prepare("INSERT INTO workspace_membership (workspace_id, user_id, role, created_at) VALUES (?, ?, 'owner', now()::text)").run(otherWorkspaceId, id);
  }
  await database.prepare("INSERT INTO workspace_membership (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, now()::text)").run(workspaceId, id, role);
}

function toolsFor(createdBy, workspace = workspaceId) {
  const tools = {};
  registerPublishTools({ registerTool: (name, _options, run) => { tools[name] = async (args) => {
    const result = await run(args);
    return result.isError ? { error: result.content[0].text } : JSON.parse(result.content[0].text);
  }; } }, { workspaceId: workspace, createdBy, baseUrl: "http://localhost:3000" });
  return tools;
}

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
function screensZip(ids) {
  const screens = ids.map((id) => ({ id, name: id, group: null, path: `/${id}`, width: 100, height: 100, png, pixelWidth: 1, pixelHeight: 1, nodes: [] }));
  const zip = buildPackage({ app: "Shop", screens, overview: { png, width: 1, height: 1 }, layout: layoutScreens(screens) });
  return { zip, sizeBytes: zip.length, sha256: createHash("sha256").update(zip).digest("hex") };
}
async function upload(started, zip) {
  const url = new URL(started.uploadUrl);
  assert.ok(url.searchParams.get("token"));
  await objectStore.put(url.pathname.split("/").at(-1), zip, started.contentType);
}

test("a designer's AI client creates a handoff, then adds a version to it", async () => {
  const tools = toolsFor("designer");
  const first = screensZip(["home", "orders"]);
  const started = await tools.start_screen_upload({ projectId, handoffName: "Shop app", versionLabel: "v1", sizeBytes: first.sizeBytes, sha256: first.sha256 });
  assert.match((await tools.finish_screen_upload({ uploadId: started.uploadId })).error, /Upload the file/);
  await upload(started, first.zip);

  assert.equal((await toolsFor("designer", otherWorkspaceId).finish_screen_upload({ uploadId: started.uploadId })).error, "Upload not found.");
  const published = await tools.finish_screen_upload({ uploadId: started.uploadId });
  assert.equal(published.projectId, projectId);
  assert.equal(published.previousVersionId, null);
  assert.match(published.url, new RegExp(`/projects/${projectId}/handoffs/${published.handoffId}\\?versionId=${published.versionId}$`));
  assert.deepEqual(await tools.finish_screen_upload({ uploadId: started.uploadId }), published, "a repeated finish returns the same version");

  const second = screensZip(["home", "orders", "account"]);
  const input = { projectId, sizeBytes: second.sizeBytes, sha256: second.sha256 };
  assert.match((await tools.start_screen_upload({ ...input, handoffName: "Shop app", versionLabel: "v2" })).error, new RegExp(published.handoffId));
  assert.match((await tools.start_screen_upload({ ...input, handoffId: published.handoffId, versionLabel: "v1" })).error, /already has a version "v1"/);
  const next = await tools.start_screen_upload({ ...input, handoffId: published.handoffId, versionLabel: "v2", releaseNote: "Adds the account screen." });
  await upload(next, second.zip);
  const nextVersion = await tools.finish_screen_upload({ uploadId: next.uploadId });
  assert.equal(nextVersion.handoffId, published.handoffId);
  assert.equal(nextVersion.previousVersionId, published.versionId);
});

test("developers can't publish, and a Figma handoff doesn't take codebase screens", async () => {
  const { sizeBytes, sha256 } = screensZip(["home"]);
  const input = { projectId, versionLabel: "v9", sizeBytes, sha256 };
  assert.match((await toolsFor("developer").start_screen_upload({ ...input, handoffName: "Nope" })).error, /owners and designers/);

  const handoffId = randomUUID();
  await database.prepare("INSERT INTO handoff (id, workspace_id, project_id, name, created_by_user_id, created_at) VALUES (?, ?, ?, 'From Figma', 'designer', now()::text)").run(handoffId, workspaceId, projectId);
  await database.prepare(`INSERT INTO handoff_version (id, workspace_id, handoff_id, version_label, source, source_file_id, captured_at, content_hash, visual_only, snapshot_json, created_by_user_id, created_at)
    VALUES (?, ?, ?, 'v1', 'figma', 'file', now()::text, ?, false, ?, 'designer', now()::text)`).run(randomUUID(), workspaceId, handoffId, "a".repeat(64), JSON.stringify({ sourceMetadata: { sourceTool: "figma" } }));
  assert.match((await toolsFor("designer").start_screen_upload({ ...input, handoffId })).error, /another source/);
});
