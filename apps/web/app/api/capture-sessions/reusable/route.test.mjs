import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import sharp from "sharp";
import { createPostgresTestDatabase } from "../../../../src/server/test-support/postgres-test-database.mjs";
import { getDatabase, setDatabasePoolForTests } from "../../../../src/server/db.ts";
import { LocalObjectStore } from "../../../../src/server/storage/local-object-store.ts";
import { setObjectStoreForTests } from "../../../../src/server/storage/supabase-object-store.ts";
import { createCaptureSession } from "../../../../src/server/repositories/capture-sessions.ts";

process.env.NODE_ENV = "test";
process.env.SUPABASE_STORAGE_URL ??= "https://storage.invalid";
process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
process.env.BETTER_AUTH_SECRET ??= "asbir-reusable-assets-test-secret-over-thirty-two-bytes";

let fixture;
let store;
let dataDirectory;
let routes;
let createSnapshotEnvelope;
let deleteHandoffVersionInDatabase;

before(async () => {
  dataDirectory = mkdtempSync(path.join(tmpdir(), "asbir-reusable-"));
  process.env.ASBIR_DATA_DIR = dataDirectory;
  fixture = await createPostgresTestDatabase();
  setDatabasePoolForTests(fixture.pool);
  store = new LocalObjectStore(path.join(dataDirectory, "objects"));
  // Signed upload URLs aren't used here: the test writes uploads straight into the store.
  store.createSignedUploadUrl = async (key) => ({ signedUrl: `https://storage.invalid/${key}`, token: `signed-${key}` });
  setObjectStoreForTests(store);
  const [reusable, uploads, finalize, contract, lifecycle] = await Promise.all([
    import("./route.ts"),
    import("../uploads/route.ts"),
    import("../snapshot/route.ts"),
    import("@asbir/snapshot-contract"),
    import("../../../../src/server/services/handoff-lifecycle.ts"),
  ]);
  routes = { reusable: reusable.POST, uploads: uploads.POST, finalize: finalize.POST };
  createSnapshotEnvelope = contract.createSnapshotEnvelope;
  deleteHandoffVersionInDatabase = lifecycle.deleteHandoffVersionInDatabase;
  const db = getDatabase();
  await db.prepare(`INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES ('owner', 'Olive', 'owner@example.invalid', true, now(), now())`).run();
  await db.prepare("INSERT INTO workspace (id, name, created_by_user_id, created_at) VALUES ('w', 'Asbir', 'owner', now())").run();
  await db.prepare("INSERT INTO workspace_membership VALUES ('w', 'owner', 'owner', now())").run();
  await db.prepare("INSERT INTO project (id, workspace_id, name, created_by_user_id, created_at) VALUES ('p', 'w', 'Tripket', 'owner', now())").run();
});

after(async () => {
  setObjectStoreForTests(undefined);
  setDatabasePoolForTests(undefined);
  await fixture?.close();
  if (dataDirectory) rmSync(dataDirectory, { recursive: true, force: true });
});

const png = (rgb) => sharp({ create: { width: 2, height: 2, channels: 3, background: rgb } }).png().toBuffer().then((buffer) => new Uint8Array(buffer));
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const measurement = (value = 0) => ({ value, unit: "px", provenance: "source", sourceProperty: "x" });

function asset(key, fileName, bytes) {
  return { key, fileName, contentType: "image/png", sizeBytes: bytes.byteLength, sha256: sha256(bytes), width: 2, height: 2 };
}

async function snapshotFor(files) {
  const bounds = { x: measurement(), y: measurement(), width: measurement(2), height: measurement(2) };
  const result = await createSnapshotEnvelope({
    schemaVersion: 1,
    source: "figma",
    sourceFileId: "file-id",
    sourceRevisionId: null,
    sourceFileName: "Tripket",
    capturedAt: "2026-12-02T00:00:00.000Z",
    overviewAssetKey: "overview",
    frames: [{
      sourceFrameId: "home",
      sourcePageId: "page",
      name: "Home",
      bounds,
      renderAssetKey: "home-render",
      nodes: [{
        sourceNodeId: "home", parentSourceNodeId: null, sourceFrameId: "home", name: "Home", type: "FRAME", visible: true, bounds,
        layout: { mode: null, direction: null, primaryAxisAlign: null, counterAxisAlign: null, wrap: null, constraints: {} },
        padding: { top: measurement(), right: measurement(), bottom: measurement(), left: measurement() },
        margins: { top: measurement(), right: measurement(), bottom: measurement(), left: measurement() },
        spacing: { rowGap: measurement(), columnGap: measurement(), itemGap: measurement() },
        fills: [], strokes: [], styleReferences: [], typography: null, tokens: [], sourcePayload: {},
      }],
    }],
    assets: [asset("overview", "overview.png", files.overview), asset("home-render", "home.png", files.home)],
    sourceMetadata: { sourceTool: "figma", captureScope: "file" },
  });
  assert.equal(result.success, true, JSON.stringify(result.error?.issues?.slice(0, 3)));
  return result.data;
}

function post(route, url, token, body) {
  return route(new Request(`http://localhost/api/capture-sessions/${url}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  }));
}

/** Uploads what the server asks for (skipping files it already stores) and finalizes, like the plugin. */
async function capture({ handoffId, files, name = "Checkout", label, beforeFinalize }) {
  const { token, id: sessionId } = await createCaptureSession({
    workspaceId: "w", projectId: "p", handoffId, handoffName: handoffId ? null : name,
    versionLabel: label ?? (handoffId ? "2.0" : "1.0"), releaseNote: null, createdBy: "owner",
  });
  const snapshot = await snapshotFor(files);
  const bytesByKey = { overview: files.overview, "home-render": files.home };
  const declared = snapshot.assets.map((item) => ({ assetKey: item.key, fileName: item.fileName, contentType: item.contentType, sizeBytes: item.sizeBytes, sha256: item.sha256 }));

  const stored = await (await post(routes.reusable, "reusable", token, { assets: declared })).json();
  const toUpload = declared.filter((item) => !stored.objectKeys[item.assetKey]);
  const snapshotBytes = new TextEncoder().encode(JSON.stringify(snapshot));
  const intent = await post(routes.uploads, "uploads", token, { snapshot: { sizeBytes: snapshotBytes.byteLength, sha256: sha256(snapshotBytes) }, assets: toUpload });
  assert.equal(intent.status, 200, await intent.clone().text());

  const rows = await getDatabase()
    .prepare(`SELECT upload_kind AS kind, asset_key AS "assetKey", object_key AS "objectKey" FROM capture_upload WHERE capture_session_id = ? AND is_current`)
    .all(sessionId);
  const assetPaths = {};
  let snapshotPath = "";
  for (const row of rows) {
    if (row.kind === "snapshot") {
      snapshotPath = row.objectKey;
      await store.put(row.objectKey, snapshotBytes, "application/json");
    } else {
      assetPaths[row.assetKey] = row.objectKey;
      await store.put(row.objectKey, bytesByKey[row.assetKey], "image/png");
    }
  }
  await beforeFinalize?.();
  const response = await post(routes.finalize, "snapshot", token, {
    snapshotPath,
    assets: assetPaths,
    ...(Object.keys(stored.objectKeys).length ? { reusedAssets: { versionId: stored.versionId, objectKeys: stored.objectKeys } } : {}),
  });
  return { response, body: await response.json(), stored, uploadedKeys: Object.keys(assetPaths) };
}

// Outside Next, the post-save `after()` hook throws, so the route answers 200 with the version it saved.
const saved = (response) => response.status === 201 || response.status === 200;

const versionAssets = (versionId) => getDatabase()
  .prepare(`SELECT asset_key AS "assetKey", object_key AS "objectKey" FROM handoff_asset WHERE handoff_version_id = ? ORDER BY asset_key`)
  .all(versionId);

test("capturing the whole file again uploads only what changed and shares the unchanged screens", async () => {
  const home = await png({ r: 255, g: 138, b: 61 });
  const first = await capture({ handoffId: null, files: { overview: await png({ r: 10, g: 10, b: 10 }), home } });
  assert.ok(saved(first.response), JSON.stringify(first.body));
  assert.deepEqual(first.stored.objectKeys, {}, "a new handoff has nothing stored yet");
  assert.deepEqual(first.uploadedKeys.sort(), ["home-render", "overview"]);

  // Only the overview changed; Home's render is byte for byte the same.
  const second = await capture({ handoffId: first.body.handoffId, files: { overview: await png({ r: 200, g: 200, b: 200 }), home } });
  assert.ok(saved(second.response), JSON.stringify(second.body));
  assert.equal(second.stored.versionId, first.body.versionId);
  assert.deepEqual(Object.keys(second.stored.objectKeys), ["home-render"]);
  assert.deepEqual(second.uploadedKeys, ["overview"], "the unchanged screen isn't uploaded again");

  const before = await versionAssets(first.body.versionId);
  const now = await versionAssets(second.body.versionId);
  const homeBefore = before.find((row) => row.assetKey === "home-render").objectKey;
  assert.equal(now.find((row) => row.assetKey === "home-render").objectKey, homeBefore, "the new version points at the stored copy");
  assert.notEqual(now.find((row) => row.assetKey === "overview").objectKey, before.find((row) => row.assetKey === "overview").objectKey);

  // Deleting the first version must keep the file the second still uses.
  const deleted = await deleteHandoffVersionInDatabase(getDatabase(), { workspaceId: "w", projectId: "p", handoffId: first.body.handoffId, versionId: first.body.versionId });
  assert.ok(!deleted.unreferencedObjectKeys.includes(homeBefore));
  assert.ok(await store.get(homeBefore), "the shared screen file is still stored");
});

test("finalizing with files from a version that is no longer the latest asks to upload again", async () => {
  const home = await png({ r: 1, g: 2, b: 3 });
  const first = await capture({ handoffId: null, name: "Wallet", files: { overview: await png({ r: 4, g: 5, b: 6 }), home } });
  assert.ok(saved(first.response), JSON.stringify(first.body));
  // While this capture uploads, a teammate saves a newer version of the same handoff.
  const stale = await capture({
    handoffId: first.body.handoffId,
    label: "1.2",
    files: { overview: await png({ r: 7, g: 8, b: 9 }), home },
    beforeFinalize: async () => {
      const other = await capture({ handoffId: first.body.handoffId, label: "1.1", files: { overview: await png({ r: 9, g: 9, b: 9 }), home } });
      assert.ok(saved(other.response), JSON.stringify(other.body));
    },
  });
  assert.equal(stale.stored.versionId, first.body.versionId);
  assert.equal(stale.response.status, 409, JSON.stringify(stale.body));
  assert.equal(stale.body.code, "reused_assets_stale");
});
