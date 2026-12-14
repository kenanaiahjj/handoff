import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { after } from "node:test";
import { createPostgresTestFixture } from "../test-support/postgres-test-fixture.mjs";

const fixture = await createPostgresTestFixture();
const { pool } = fixture;

await pool.query(`
  CREATE TABLE "user" (id TEXT PRIMARY KEY, name TEXT, email TEXT);
  CREATE TABLE notification_preference (user_id TEXT PRIMARY KEY REFERENCES "user" (id) ON DELETE CASCADE, slack TEXT NOT NULL DEFAULT 'all' CHECK (slack IN ('all', 'mentions', 'off')), updated_at TEXT NOT NULL);
  INSERT INTO "user" VALUES ('ana', 'Ana', 'ana@lmf.ventures'), ('ben', 'Ben', 'ben@lmf.ventures');
`);

const { getPreferences, updatePreferences } = await import("./user-preferences.ts");
const { defaultPreferences } = await import("../../lib/user-preferences.ts");

after(() => fixture.close());

const storedRow = async (userId) => (await pool.query("SELECT prefs FROM user_preference WHERE user_id = $1", [userId])).rows[0]?.prefs;

test("before the migration runs everyone gets the defaults and saving doesn't fail", async () => {
  assert.deepEqual(await getPreferences("ana"), { preferences: defaultPreferences, saved: false });
  const result = await updatePreferences("ana", { measureUnit: "rem" });
  assert.equal(result.preferences.measureUnit, "rem");
  assert.equal(result.saved, false);
  // Slack has its own table, so it saves either way.
  assert.equal((await updatePreferences("ana", { "notifications.slack": "off" })).preferences["notifications.slack"], "off");
  await pool.query("DELETE FROM notification_preference");
});

test("the migration creates the table", async () => {
  await pool.query(readFileSync(new URL("../../../../../supabase/migrations/20261214100000_user_preferences.sql", import.meta.url), "utf8"));
  assert.deepEqual(await getPreferences("ana"), { preferences: defaultPreferences, saved: false });
});

test("a partial update merges into what is saved", async () => {
  await updatePreferences("ana", { measureUnit: "rem", remBase: 10 });
  const { preferences, saved } = await updatePreferences("ana", { homeView: "list", "canvas.screensPanel": false });
  assert.equal(saved, true);
  assert.equal(preferences.measureUnit, "rem");
  assert.equal(preferences.remBase, 10);
  assert.equal(preferences.homeView, "list");
  assert.equal(preferences["canvas.screensPanel"], false);
  assert.equal(preferences["canvas.detailsPanel"], true);
  assert.deepEqual(await storedRow("ana"), { measureUnit: "rem", remBase: 10, homeView: "list", "canvas.screensPanel": false });
  // Someone else is untouched.
  assert.deepEqual(await getPreferences("ben"), { preferences: defaultPreferences, saved: false });
});

test("setting a value back to its default removes it from the row", async () => {
  const { preferences } = await updatePreferences("ana", { measureUnit: "px", homeView: "folders" });
  assert.equal(preferences.measureUnit, "px");
  assert.deepEqual(await storedRow("ana"), { remBase: 10, "canvas.screensPanel": false });
});

test("unknown keys and bad values are ignored", async () => {
  const { preferences } = await updatePreferences("ana", { theme: "light", remBase: 99, motion: "reduce", dateFormat: "sometimes" });
  assert.equal(preferences.remBase, 10);
  assert.equal(preferences.motion, "reduce");
  assert.equal(preferences.dateFormat, "relative");
  assert.equal("theme" in preferences, false);
  assert.deepEqual(await storedRow("ana"), { remBase: 10, "canvas.screensPanel": false, motion: "reduce" });
});

test("a stored value that is no longer allowed reads as the default", async () => {
  await pool.query(`UPDATE user_preference SET prefs = prefs || '{"measureUnit":"em","old":1}'::jsonb WHERE user_id = 'ana'`);
  const { preferences } = await getPreferences("ana");
  assert.equal(preferences.measureUnit, "px");
  assert.equal("old" in preferences, false);
});

test("Slack passes through to notification_preference, which other services read", async () => {
  const { preferences } = await updatePreferences("ben", { "notifications.slack": "mentions" });
  assert.equal(preferences["notifications.slack"], "mentions");
  const slackRow = (await pool.query("SELECT slack FROM notification_preference WHERE user_id = 'ben'")).rows[0];
  assert.equal(slackRow.slack, "mentions");
  // Slack alone doesn't create a preferences row, and is never copied into it.
  assert.equal(await storedRow("ben"), undefined);
  await updatePreferences("ben", { "notifications.slack": "off", dateFormat: "absolute" });
  assert.deepEqual(await storedRow("ben"), { dateFormat: "absolute" });
  assert.equal((await getPreferences("ben")).preferences["notifications.slack"], "off");
});
