import assert from "node:assert/strict";
import test from "node:test";
import { PostgresDatabase } from "../db.ts";
import { createPostgresTestDatabase } from "../test-support/postgres-test-database.mjs";

const { createMotionClipHandlers } = await import("./motion-clip-handlers.ts");

const workspaceId = "motion-workspace";
const projectId = "motion-project";
const handoffId = "motion-handoff";
const params = { workspaceId, projectId, handoffId };
const designer = "motion-designer";
const reviewer = "motion-reviewer";
const mp4Head = new Uint8Array([0, 0, 0, 0x20, ..."ftypisom".split("").map((char) => char.charCodeAt(0)), 0, 0, 2, 0]);
const webpHead = new Uint8Array([..."RIFF".split("").map((char) => char.charCodeAt(0)), 0, 0, 0, 0, ..."WEBP".split("").map((char) => char.charCodeAt(0))]);

function accessError(message, status) {
  return Object.assign(new Error(message), { name: "WorkspaceAccessError", status });
}

async function setup() {
  const fixture = await createPostgresTestDatabase();
  const database = new PostgresDatabase(fixture.pool);
  const now = new Date().toISOString();
  await fixture.pool.query(`INSERT INTO "user" (id, name, email) VALUES ($1, 'Dana Designer', 'dana@example.invalid'), ($2, 'Riley', 'riley@example.invalid')`, [designer, reviewer]);
  await fixture.pool.query(`INSERT INTO workspace (id, name, created_by_user_id, created_at) VALUES ($1, 'W', $2, $3)`, [workspaceId, designer, now]);
  await fixture.pool.query(`INSERT INTO project (id, workspace_id, name, created_by_user_id, created_at) VALUES ($1, $2, 'P', $3, $4)`, [projectId, workspaceId, designer, now]);
  await fixture.pool.query(`INSERT INTO handoff (id, workspace_id, project_id, name, created_by_user_id, created_at) VALUES ($1, $2, $3, 'H', $4, $5)`, [handoffId, workspaceId, projectId, designer, now]);

  const state = {
    fixture,
    database,
    user: designer,
    hidden: false,
    objects: new Map(),
    deleted: [],
    async addVersion(versionId, createdAt, screens = ["screen-1", "screen-2"]) {
      await fixture.pool.query(
        `INSERT INTO handoff_version (id, workspace_id, handoff_id, version_label, source, source_file_id, captured_at, content_hash, snapshot_json, created_by_user_id, created_at)
         VALUES ($1, $2, $3, $4, 'figma', 'file', $5, $6, $7, $8, $5)`,
        [versionId, workspaceId, handoffId, versionId.toUpperCase(), createdAt, "a".repeat(64), JSON.stringify({ frames: screens.map((sourceFrameId) => ({ sourceFrameId, name: sourceFrameId })) }), designer],
      );
    },
  };
  state.handlers = createMotionClipHandlers({
    getDatabase: () => database,
    requireHandoffAccess: async (_request, input) => {
      if (state.hidden) throw accessError("Handoff not found.", 404);
      if (input.manage && state.user !== designer) throw accessError("Only owners and designers can do this.", 403);
      return { userId: state.user, workspaceId, role: state.user === designer ? "designer" : "reviewer", email: "x@example.invalid" };
    },
    storage: {
      async createSignedUploadUrl(key) { return { signedUrl: `https://storage.example.invalid/upload/${key}`, token: `token-${key}` }; },
      async createSignedDownloadUrl(key, options) { return `https://storage.example.invalid/sign/${key}?expires=${options?.expiresIn}`; },
      async delete(key) { state.deleted.push(key); state.objects.delete(key); },
    },
    getStorageUrl: () => "https://storage.example.invalid",
    getObjectInfo: async (key) => {
      const object = state.objects.get(key);
      return object ? { size: object.size, contentType: object.contentType } : null;
    },
    readObjectHead: async (key, length) => state.objects.get(key)?.head.slice(0, length) ?? null,
    deleteObjects: async (keys) => {
      for (const key of keys) { state.deleted.push(key); state.objects.delete(key); }
      return 0;
    },
  });
  await state.addVersion("v1", "2026-12-01T00:00:00.000Z");
  await state.addVersion("v2", "2026-12-02T00:00:00.000Z");
  return state;
}

function request(method, body, url = "https://app.example.invalid/api/motion") {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const upload = (overrides = {}) => ({
  versionId: "v2",
  screenId: "screen-1",
  fileName: "open-sheet.mp4",
  contentType: "video/mp4",
  sizeBytes: 5_000_000,
  sha256: "b".repeat(64),
  durationMs: 4_000,
  width: 1170,
  height: 2532,
  posterSizeBytes: 40_000,
  title: "Open sheet",
  note: "spring 0.4s",
  ...overrides,
});

async function startUpload(state, overrides) {
  const response = await state.handlers.createUpload(request("POST", upload(overrides)), params);
  assert.equal(response.status, 201);
  return response.json();
}

async function listOn(state, versionId) {
  const response = await state.handlers.list(request("GET"), { ...params, versionId });
  assert.equal(response.status, 200);
  return response.json();
}

test("a recording uploads straight to Storage, is checked on finalize, and shows on the latest version", async () => {
  const state = await setup();
  try {
    const intent = await startUpload(state);
    assert.equal(intent.storageUrl, "https://storage.example.invalid");
    assert.match(intent.video.path, /^[a-f0-9]{48}$/);
    assert.equal(intent.video.contentType, "video/mp4");
    assert.equal(intent.poster.contentType, "image/webp");
    assert.equal((await listOn(state, "v2")).clips.length, 0, "a pending clip isn't shown");

    state.objects.set(intent.video.path, { size: 5_000_000, contentType: "video/mp4", head: mp4Head });
    state.objects.set(intent.poster.path, { size: 40_000, contentType: "image/webp", head: webpHead });
    const finalized = await state.handlers.finalize(request("POST"), params, intent.clipId);
    assert.equal(finalized.status, 201);
    const { clips } = await finalized.json();
    assert.equal(clips.length, 1);
    assert.equal(clips[0].title, "Open sheet");
    assert.equal(clips[0].addedInVersionLabel, "V2");
    assert.equal(clips[0].createdByName, "Dana Designer");
    assert.match(clips[0].videoUrl, /expires=3600$/);
    assert.ok(clips[0].posterUrl);
    assert.equal("objectKey" in clips[0], false, "Storage keys stay on the server");

    const replay = await state.handlers.finalize(request("POST"), params, intent.clipId);
    assert.equal(replay.status, 200);
    const listed = await listOn(state, "v2");
    assert.equal(listed.isLatest, true);
    assert.equal(listed.clips.length, 1);
    assert.equal((await listOn(state, "v1")).clips.length, 0, "an older version doesn't gain the clip");
  } finally {
    await state.fixture.close();
  }
});

test("finalize rejects a file whose bytes aren't a video and drops a bad poster", async () => {
  const state = await setup();
  try {
    const fake = await startUpload(state);
    state.objects.set(fake.video.path, { size: 5_000_000, contentType: "video/mp4", head: new TextEncoder().encode("<html><body>hi") });
    const rejected = await state.handlers.finalize(request("POST"), params, fake.clipId);
    assert.equal(rejected.status, 400);
    assert.ok(state.deleted.includes(fake.video.path));
    const row = await state.database.prepare("SELECT id FROM motion_clip WHERE id = ?").get(fake.clipId);
    assert.equal(row, undefined);

    const mismatch = await startUpload(state);
    state.objects.set(mismatch.video.path, { size: 4_000_000, contentType: "video/mp4", head: mp4Head });
    assert.equal((await state.handlers.finalize(request("POST"), params, mismatch.clipId)).status, 400);

    const missing = await startUpload(state);
    assert.equal((await state.handlers.finalize(request("POST"), params, missing.clipId)).status, 409);

    const badPoster = await startUpload(state);
    state.objects.set(badPoster.video.path, { size: 5_000_000, contentType: "video/mp4", head: mp4Head });
    state.objects.set(badPoster.poster.path, { size: 40_000, contentType: "image/webp", head: new Uint8Array(12) });
    assert.equal((await state.handlers.finalize(request("POST"), params, badPoster.clipId)).status, 201);
    const stored = await state.database.prepare("SELECT poster_object_key AS posterKey FROM motion_clip WHERE id = ?").get(badPoster.clipId);
    assert.equal(stored.posterKey, null);
    assert.ok(state.deleted.includes(badPoster.poster.path));
  } finally {
    await state.fixture.close();
  }
});

test("upload intents check size, length, type, version, screen and permission", async () => {
  const state = await setup();
  try {
    const status = async (overrides) => (await state.handlers.createUpload(request("POST", upload(overrides)), params)).status;
    assert.equal(await status({ sizeBytes: 100_000_001 }), 413);
    assert.equal(await status({ durationMs: 120_001 }), 400);
    assert.equal(await status({ fileName: "clip.avi" }), 415);
    assert.equal(await status({ fileName: "clip.webm" }), 415, "the extension must match the declared type");
    assert.equal(await status({ versionId: "v1" }), 409, "only the latest version takes new clips");
    assert.equal(await status({ screenId: "not-a-screen" }), 400);
    assert.equal(await status({ prototypeUrl: "javascript:alert(1)" }), 400);
    const oversized = new Request("https://app.example.invalid/api/motion", { method: "POST", body: " ".repeat(16_001) });
    assert.equal((await state.handlers.createUpload(oversized, params)).status, 413);

    state.user = reviewer;
    assert.equal(await status({}), 403);
    state.user = designer;
    const staged = await state.database.prepare("SELECT count(*)::integer AS count FROM motion_clip").get();
    assert.equal(staged.count, 0);

    assert.equal((await state.handlers.createUpload(request("POST", upload()), { ...params, projectId: "other-project" })).status, 404);
  } finally {
    await state.fixture.close();
  }
});

test("unfinished uploads expire after their window and are cleaned up by the next intent", async () => {
  const state = await setup();
  try {
    const stale = await startUpload(state);
    state.objects.set(stale.video.path, { size: 5_000_000, contentType: "video/mp4", head: mp4Head });
    await state.database.prepare("UPDATE motion_clip SET expires_at = ? WHERE id = ?").run("2026-01-01T00:00:00.000Z", stale.clipId);
    assert.equal((await state.handlers.finalize(request("POST"), params, stale.clipId)).status, 410);

    const abandoned = await startUpload(state);
    await state.database.prepare("UPDATE motion_clip SET expires_at = ? WHERE id = ?").run("2026-01-01T00:00:00.000Z", abandoned.clipId);
    await startUpload(state);
    assert.ok(state.deleted.includes(abandoned.video.path));
    assert.ok(state.deleted.includes(abandoned.poster.path));
    assert.equal(await state.database.prepare("SELECT id FROM motion_clip WHERE id = ?").get(abandoned.clipId), undefined);
  } finally {
    await state.fixture.close();
  }
});

test("link-only clips: add, edit, replace and remove on the latest version only", async () => {
  const state = await setup();
  try {
    const created = await state.handlers.createLink(request("POST", { versionId: "v1", screenId: "screen-1", prototypeUrl: "https://proto.example.com/a" }), params);
    assert.equal(created.status, 409);
    const missingLink = await state.handlers.createLink(request("POST", { versionId: "v2", screenId: "screen-1", prototypeUrl: "" }), params);
    assert.equal(missingLink.status, 400);

    const first = await (await state.handlers.createLink(request("POST", { versionId: "v2", screenId: "screen-2", nodeId: "node-9", title: "Swipe", prototypeUrl: "https://proto.example.com/a" }), params)).json();
    assert.equal(first.clips[0].nodeId, "node-9");
    assert.equal(first.clips[0].videoUrl, null);

    const edited = await state.handlers.update(request("PATCH", { versionId: "v2", title: "Swipe to dismiss", note: "0.3s ease-out" }), params, first.clipId);
    assert.equal(edited.status, 200);
    assert.equal((await edited.json()).clips[0].title, "Swipe to dismiss");
    assert.equal((await state.handlers.update(request("PATCH", { versionId: "v2", prototypeUrl: null }), params, first.clipId)).status, 400, "a link-only clip keeps its link");

    // A new version arrives: the clip carries forward, and removing it there keeps it on v2.
    await state.addVersion("v3", "2026-12-03T00:00:00.000Z");
    assert.equal((await state.handlers.update(request("PATCH", { versionId: "v2", title: "x" }), params, first.clipId)).status, 409);
    assert.equal((await listOn(state, "v3")).clips.length, 1);
    const replaced = await (await state.handlers.createLink(request("POST", { versionId: "v3", screenId: "screen-2", title: "Swipe v2", prototypeUrl: "https://proto.example.com/b", replaceClipId: first.clipId }), params)).json();
    assert.deepEqual(replaced.clips.map((clip) => clip.title), ["Swipe v2"]);
    assert.deepEqual((await listOn(state, "v2")).clips.map((clip) => clip.title), ["Swipe to dismiss"], "the older version keeps what it had");

    // Removing a clip added in this same version deletes it outright.
    const removed = await state.handlers.remove(request("DELETE", undefined, `https://app.example.invalid/api/motion?versionId=v3`), params, replaced.clipId);
    assert.equal(removed.status, 200);
    assert.equal(await state.database.prepare("SELECT id FROM motion_clip WHERE id = ?").get(replaced.clipId), undefined);
    const stamped = await state.database.prepare("SELECT removed_in_version_id AS removed FROM motion_clip WHERE id = ?").get(first.clipId);
    assert.equal(stamped.removed, "v3");
    assert.equal((await state.handlers.remove(request("DELETE", undefined, `https://app.example.invalid/api/motion?versionId=v3`), params, first.clipId)).status, 404, "already off the latest version");
  } finally {
    await state.fixture.close();
  }
});

test("reviewers can watch but not change clips, and hidden handoffs answer 404", async () => {
  const state = await setup();
  try {
    await state.handlers.createLink(request("POST", { versionId: "v2", screenId: "screen-1", prototypeUrl: "https://proto.example.com/a" }), params);
    state.user = reviewer;
    assert.equal((await listOn(state, "v2")).clips.length, 1);
    assert.equal((await state.handlers.createLink(request("POST", { versionId: "v2", screenId: "screen-1", prototypeUrl: "https://proto.example.com/b" }), params)).status, 403);
    assert.equal((await state.handlers.list(request("GET"), { ...params, versionId: "not-a-version" })).status, 404);
    state.hidden = true;
    assert.equal((await state.handlers.list(request("GET"), { ...params, versionId: "v2" })).status, 404);
  } finally {
    await state.fixture.close();
  }
});
