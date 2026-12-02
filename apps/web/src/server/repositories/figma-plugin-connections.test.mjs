import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { after } from "node:test";
import {
  answerConnectRequest,
  createConnectCode,
  deleteStaleConnectRequests,
  getConnectRequest,
  listPluginConnections,
  pollConnectRequest,
  resolvePluginToken,
  revokePluginConnection,
  startConnectRequest,
} from "./figma-plugin-connections.ts";
import { createPostgresTestFixture } from "../test-support/postgres-test-fixture.mjs";

const fixture = await createPostgresTestFixture();
const { pool } = fixture;
after(() => fixture.close());

await pool.query(`
  CREATE TABLE "user" (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT);
  INSERT INTO "user" VALUES ('ana', 'Ana', 'ana@example.com'), ('ben', 'Ben', 'ben@example.com');
`);
await pool.query(await readFile(new URL("../../../../../supabase/migrations/20261202160000_figma_plugin_sign_in.sql", import.meta.url), "utf8"));

const t0 = new Date("2026-12-02T10:00:00.000Z");
const at = (minutes) => new Date(t0.getTime() + minutes * 60_000);

test("codes are easy to read aloud", () => {
  for (let index = 0; index < 50; index += 1) assert.match(createConnectCode(), /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
});

test("sign-in: pending until allowed, the token is handed out once, then it works until revoked", async () => {
  const request = await startConnectRequest(t0);
  assert.equal((await getConnectRequest(request.id, at(1))).status, "pending");
  assert.deepEqual(await pollConnectRequest({ id: request.id, pollSecret: request.pollSecret, now: at(1) }), { status: "pending" });
  assert.deepEqual(await pollConnectRequest({ id: request.id, pollSecret: "asbir_poll_wrong", now: at(1) }), { status: "unknown" });

  assert.equal(await answerConnectRequest({ id: request.id, userId: "ana", allow: true, now: at(2) }), true);
  assert.equal(await answerConnectRequest({ id: request.id, userId: "ben", allow: true, now: at(2) }), false, "answered once");

  const approved = await pollConnectRequest({ id: request.id, pollSecret: request.pollSecret, now: at(3) });
  assert.equal(approved.status, "approved");
  assert.match(approved.token, /^asbir_figma_/);
  assert.deepEqual(approved.user, { id: "ana", name: "Ana", email: "ana@example.com" });
  assert.deepEqual(await pollConnectRequest({ id: request.id, pollSecret: request.pollSecret, now: at(3) }), { status: "claimed" });

  const user = await resolvePluginToken(approved.token, at(4));
  assert.equal(user.userId, "ana");
  assert.equal(await resolvePluginToken("asbir_figma_nope", at(4)), null);
  assert.equal((await listPluginConnections("ana", at(4))).length, 1);
  assert.equal((await listPluginConnections("ben", at(4))).length, 0);

  assert.equal(await revokePluginConnection({ id: user.connectionId, userId: "ben" }), false, "only its own person");
  assert.equal(await revokePluginConnection({ id: user.connectionId, userId: "ana" }), true);
  assert.equal(await resolvePluginToken(approved.token, at(5)), null);
  assert.equal((await listPluginConnections("ana", at(5))).length, 0);
});

test("denied and expired requests never hand out a token", async () => {
  const denied = await startConnectRequest(t0);
  assert.equal(await answerConnectRequest({ id: denied.id, userId: "ana", allow: false, now: at(1) }), true);
  assert.deepEqual(await pollConnectRequest({ id: denied.id, pollSecret: denied.pollSecret, now: at(2) }), { status: "denied" });

  const late = await startConnectRequest(t0);
  assert.equal(await answerConnectRequest({ id: late.id, userId: "ana", allow: true, now: at(11) }), false);
  assert.deepEqual(await pollConnectRequest({ id: late.id, pollSecret: late.pollSecret, now: at(11) }), { status: "expired" });

  const allowedButLate = await startConnectRequest(t0);
  await answerConnectRequest({ id: allowedButLate.id, userId: "ana", allow: true, now: at(9) });
  assert.deepEqual(await pollConnectRequest({ id: allowedButLate.id, pollSecret: allowedButLate.pollSecret, now: at(11) }), { status: "expired" });
});

test("an unused sign-in expires; using it keeps it alive", async () => {
  const request = await startConnectRequest(t0);
  await answerConnectRequest({ id: request.id, userId: "ben", allow: true, now: at(1) });
  const { token } = await pollConnectRequest({ id: request.id, pollSecret: request.pollSecret, now: at(1) });
  const day = 24 * 60;
  assert.ok(await resolvePluginToken(token, at(170 * day)), "used on day 170 extends it");
  assert.ok(await resolvePluginToken(token, at(300 * day)), "still valid 130 days after last use");
  assert.equal(await resolvePluginToken(token, at(700 * day)), null);
});

test("cleanup removes requests a day after they expired", async () => {
  const removed = await deleteStaleConnectRequests(at(3 * 24 * 60));
  assert.ok(removed >= 4);
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM figma_plugin_connect_request");
  assert.equal(rows[0].n, 0);
});
