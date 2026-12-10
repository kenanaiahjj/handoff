import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client, Pool } from "pg";
import { createPgConfig, PglitePgConnection } from "@electric-sql/pglite/node-postgres";
import { PGlite } from "@electric-sql/pglite";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../../");

/**
 * Create an isolated, in-memory PostgreSQL database for tests. This never reads DATABASE_URL
 * and cannot connect to a hosted Supabase project.
 */
export async function createPostgresTestDatabase({ seed = false } = {}) {
  const postgres = await PGlite.create();
  // PGlite's adapter gives every pooled client the same connection object. After any SQL error the
  // pool discards that client and ends its connection, which also cuts off the next client that
  // reuses it ("Connection terminated", then mismatched replies or a hang). One connection per
  // client keeps an error confined to the query that caused it.
  class PgliteClient extends Client {
    constructor(config) {
      super({ ...config, connection: new PglitePgConnection({ pglite: postgres }) });
    }
  }
  const pool = new Pool({ ...createPgConfig(postgres), Client: PgliteClient });

  try {
    await postgres.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role BYPASSRLS;
      CREATE SCHEMA storage;
      CREATE TABLE storage.buckets (
        id text PRIMARY KEY,
        name text NOT NULL,
        public boolean NOT NULL DEFAULT false,
        file_size_limit bigint,
        allowed_mime_types text[]
      );
    `);

    // Every migration in order, like the local runtime and Supabase.
    const migrationsDirectory = path.join(repositoryRoot, "supabase/migrations");
    for (const name of (await readdir(migrationsDirectory)).filter((file) => file.endsWith(".sql")).sort()) {
      await postgres.exec(await readFile(path.join(migrationsDirectory, name), "utf8"));
    }

    if (seed) {
      await postgres.exec(await readFile(path.join(repositoryRoot, "supabase/seed.sql"), "utf8"));
    }

    return {
      pool,
      async close() {
        await pool.end();
        await postgres.close();
      },
    };
  } catch (error) {
    await pool.end().catch(() => undefined);
    await postgres.close().catch(() => undefined);
    throw error;
  }
}
