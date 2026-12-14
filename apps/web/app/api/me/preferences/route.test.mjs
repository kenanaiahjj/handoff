import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { after } from "node:test";
import { createPostgresTestFixture } from "../../../../src/server/test-support/postgres-test-fixture.mjs";

const priorSecret = process.env.BETTER_AUTH_SECRET;
const priorBaseUrl = process.env.BETTER_AUTH_URL;
process.env.BETTER_AUTH_SECRET ??= "asbir-handoff-preferences-route-test-secret-over-thirty-two";
process.env.BETTER_AUTH_URL = "http://localhost:3000";
const fixture = await createPostgresTestFixture();
const { pool } = fixture;

await pool.query(`
  CREATE TABLE "user" (id TEXT PRIMARY KEY, name TEXT, email TEXT);
  CREATE TABLE IF NOT EXISTS user_presence (user_id TEXT PRIMARY KEY, last_seen_at TIMESTAMPTZ);
  CREATE TABLE notification_preference (user_id TEXT PRIMARY KEY REFERENCES "user" (id) ON DELETE CASCADE, slack TEXT NOT NULL DEFAULT 'all' CHECK (slack IN ('all', 'mentions', 'off')), updated_at TEXT NOT NULL);
  INSERT INTO "user" VALUES ('ana', 'Ana', 'ana@lmf.ventures');
`);
await pool.query(readFileSync(new URL("../../../../../../supabase/migrations/20261214100000_user_preferences.sql", import.meta.url), "utf8"));

const { auth } = await import("@/src/server/auth.ts");
const originalGetSession = auth.api.getSession;
let currentSession = { user: { id: "ana", email: "ana@lmf.ventures" } };
auth.api.getSession = async () => currentSession;
const { GET, PATCH } = await import("./route.ts");
const notifications = await import("../notifications/route.ts");

const url = "http://localhost:3000/api/me/preferences";
const patch = (body) => PATCH(new Request(url, { method: "PATCH", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) }));

after(async () => {
  auth.api.getSession = originalGetSession;
  await fixture.close();
  if (priorSecret === undefined) delete process.env.BETTER_AUTH_SECRET;
  else process.env.BETTER_AUTH_SECRET = priorSecret;
  if (priorBaseUrl === undefined) delete process.env.BETTER_AUTH_URL;
  else process.env.BETTER_AUTH_URL = priorBaseUrl;
});

test("signed-out requests are refused", async () => {
  currentSession = null;
  assert.equal((await GET(new Request(url))).status, 401);
  assert.equal((await patch({ measureUnit: "pt" })).status, 401);
  currentSession = { user: { id: "ana", email: "ana@lmf.ventures" } };
});

test("GET answers every preference with defaults and whether the account has saved any", async () => {
  const response = await GET(new Request(url));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  assert.equal(body.saved, false);
  assert.equal(body.preferences.measureUnit, "px");
  assert.equal(body.preferences["notifications.slack"], "all");
});

test("PATCH merges a partial update and answers with everything", async () => {
  await patch({ measureUnit: "rem" });
  const response = await patch({ remBase: 10, junk: true });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.saved, true);
  assert.equal(body.preferences.measureUnit, "rem");
  assert.equal(body.preferences.remBase, 10);
  assert.equal("junk" in body.preferences, false);
});

test("PATCH needs an object", async () => {
  assert.equal((await patch("not json")).status, 400);
  assert.equal((await patch([1, 2])).status, 400);
  assert.equal((await patch("null")).status, 400);
});

test("Slack set here shows in the old notifications route, and the other way round", async () => {
  await patch({ "notifications.slack": "mentions" });
  const viaOld = await (await notifications.GET(new Request("http://localhost:3000/api/me/notifications"))).json();
  assert.deepEqual(viaOld, { slack: "mentions" });

  const put = await notifications.PUT(new Request("http://localhost:3000/api/me/notifications", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ slack: "off" }) }));
  assert.deepEqual(await put.json(), { slack: "off" });
  const body = await (await GET(new Request(url))).json();
  assert.equal(body.preferences["notifications.slack"], "off");
  assert.equal(body.preferences.measureUnit, "rem");
});
