import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createPostgresTestDatabase } from "./postgres-test-database.mjs";

const migrationsDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../../supabase/migrations");

/** Tables the migrations leave behind, read from their CREATE/DROP TABLE lines in order. */
async function tablesFromMigrations() {
  const tables = new Set();
  for (const name of (await readdir(migrationsDirectory)).filter((file) => file.endsWith(".sql")).sort()) {
    const sql = await readFile(path.join(migrationsDirectory, name), "utf8");
    // Quoted names keep their case ("oauthClient"); unquoted ones fold to lower case, as in Postgres.
    for (const [, verb, quoted, bare] of sql.matchAll(/\b(create|drop)\s+table\s+(?:if\s+(?:not\s+)?exists\s+)?(?:public\.)?(?:"([^"]+)"|([a-z_][a-z0-9_]*))/gi)) {
      const table = quoted ?? bare.toLowerCase();
      if (verb.toLowerCase() === "create") tables.add(table);
      else tables.delete(table);
    }
  }
  return [...tables].sort();
}

test("PostgreSQL test databases are isolated and load the production schema", async () => {
  const left = await createPostgresTestDatabase();
  const right = await createPostgresTestDatabase();

  try {
    await left.pool.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
       VALUES ('left-user', 'Left User', 'left@example.invalid', true, now(), now())`,
    );

    const { rows } = await right.pool.query(`SELECT id FROM "user"`);
    assert.deepEqual(rows, []);

    const { rows: relations } = await left.pool.query(`
      SELECT table_name AS name
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `);
    // Every table the migrations create (minus ones they drop), and nothing else.
    assert.deepEqual(relations.map((row) => row.name).sort(), await tablesFromMigrations());
  } finally {
    await Promise.all([left.close(), right.close()]);
  }
});

test("a failed query fails on its own and the database keeps working", async () => {
  const { pool, close } = await createPostgresTestDatabase();
  try {
    await pool.query("CREATE TABLE recovery_check (id integer PRIMARY KEY)");
    await pool.query("INSERT INTO recovery_check VALUES ($1)", [1]);
    await assert.rejects(pool.query("INSERT INTO recovery_check VALUES ($1)", [1]), /duplicate key/);
    await assert.rejects(pool.query("SELECT missing_column FROM recovery_check"), /does not exist/);

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await assert.rejects(client.query("SELECT 1 / 0"), /division by zero/);
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }

    const { rows } = await pool.query("SELECT count(*)::integer AS count FROM recovery_check");
    assert.deepEqual(rows, [{ count: 1 }]);
  } finally {
    await close();
  }
});
