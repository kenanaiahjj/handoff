import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import pg from "pg";
import { databaseIdleTimeoutMs, databasePoolMax, isConnectionLimitError, retryConnectionsWhenFull } from "./db.ts";

const emaxconn = () => Object.assign(new Error("(EMAXCONN) max client connections reached, limit: 200"), { code: "XX000", severity: "FATAL" });

/** A pg Pool whose connections are faked: the first `failures` attempts hit the connection limit. */
function poolThatIsFullFor(failures, failWith = emaxconn) {
  const pool = new pg.Pool();
  let attempts = 0;
  const released = [];
  pool.connect = async () => {
    attempts += 1;
    if (attempts <= failures) throw failWith();
    const client = Object.assign(new EventEmitter(), {
      query: (text, values, callback) => callback(undefined, { rows: [{ answer: text }], rowCount: 1 }),
      release: (error) => released.push(error ?? null),
    });
    return client;
  };
  const sleeps = [];
  retryConnectionsWhenFull(pool, [10, 20, 30], async (ms) => { sleeps.push(ms); });
  return { pool, sleeps, released, attempts: () => attempts };
}

test("a query waits out a full connection pooler instead of failing", async () => {
  const { pool, sleeps, released, attempts } = poolThatIsFullFor(2);
  const result = await pool.query("SELECT 1");
  assert.deepEqual(result.rows, [{ answer: "SELECT 1" }]);
  assert.equal(attempts(), 3);
  assert.equal(sleeps.length, 2);
  assert.deepEqual(released, [null], "the connection goes back to the pool");
});

test("pool.connect() is retried the same way (transactions and Better Auth use it)", async () => {
  const { pool, attempts } = poolThatIsFullFor(1);
  const client = await pool.connect();
  assert.equal(typeof client.query, "function");
  assert.equal(attempts(), 2);
});

test("after the last retry the original error is returned", async () => {
  const { pool, attempts } = poolThatIsFullFor(10);
  await assert.rejects(pool.query("SELECT 1"), /EMAXCONN/);
  assert.equal(attempts(), 4);
});

test("other connection errors fail straight away", async () => {
  const { pool, attempts } = poolThatIsFullFor(1, () => Object.assign(new Error("password authentication failed"), { code: "28P01" }));
  await assert.rejects(pool.query("SELECT 1"), /password authentication failed/);
  assert.equal(attempts(), 1);
});

test("recognises the connection-limit errors Postgres and Supabase send", () => {
  assert.equal(isConnectionLimitError(emaxconn()), true);
  assert.equal(isConnectionLimitError({ code: "53300", message: "sorry, too many clients already" }), true);
  assert.equal(isConnectionLimitError(new Error("remaining connection slots are reserved")), true);
  assert.equal(isConnectionLimitError(new Error("syntax error at or near")), false);
  assert.equal(isConnectionLimitError(null), false);
});

test("a real Postgres pool still runs queries and transactions normally once wrapped", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const { createPgConfig } = await import("@electric-sql/pglite/node-postgres");
  const { getDatabase, setDatabasePoolForTests, withTransaction } = await import("./db.ts");
  const postgres = await PGlite.create();
  const pool = retryConnectionsWhenFull(new pg.Pool(createPgConfig(postgres)));
  setDatabasePoolForTests(pool);
  try {
    await pool.query("CREATE TABLE note (id INTEGER PRIMARY KEY, body TEXT NOT NULL)");
    await withTransaction(async (client) => { await client.query("INSERT INTO note VALUES (1, 'kept')"); });
    await assert.rejects(withTransaction(async (client) => {
      await client.query("INSERT INTO note VALUES (2, 'rolled back')");
      throw new Error("stop");
    }), /stop/);
    const rows = await getDatabase().prepare("SELECT id, body FROM note ORDER BY id").all();
    assert.deepEqual(rows, [{ id: 1, body: "kept" }]);
  } finally {
    setDatabasePoolForTests(undefined);
    await pool.end();
    await postgres.close();
  }
});

test("deployed instances keep few connections and drop unused ones quickly", () => {
  assert.equal(databasePoolMax({ VERCEL: "1", DATABASE_POOL_MAX: "20" }), 2);
  assert.equal(databasePoolMax({ DATABASE_POOL_MAX: "20" }), 20);
  assert.equal(databaseIdleTimeoutMs({ VERCEL: "1" }), 1_000);
  assert.equal(databaseIdleTimeoutMs({}), 10_000);
});
