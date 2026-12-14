import { attachDatabasePool } from "@vercel/functions";
import { Pool, types, type PoolClient, type QueryResult, type QueryResultRow } from "pg";
import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";

type DatabaseGlobal = typeof globalThis & {
  __asbirDatabase?: Pool;
};

const globalForDatabase = globalThis as DatabaseGlobal;
const activeTransaction = new AsyncLocalStorage<{ pool: Pool; client: PoolClient }>();

types.setTypeParser(20, (value) => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new RangeError("PostgreSQL bigint result is outside JavaScript's safe integer range.");
  return parsed;
});

export type RunResult = { changes: number; lastInsertRowid: number | bigint | undefined };

/**
 * A transaction runs on one connection, which can only run one query at a time. Code inside a
 * transaction sometimes starts queries in parallel (Promise.all); pg 8 queues those with a deprecation
 * warning and pg 9 will reject them. Queue them here instead, in the order they were started, for as
 * long as the transaction holds the connection. Returns a function that restores the client.
 */
function serializeClientQueries(client: PoolClient) {
  const original = client.query;
  let tail: Promise<unknown> = Promise.resolve();
  const queued = ((...args: unknown[]) => {
    const run = tail.then(() => (original as (...queryArgs: unknown[]) => Promise<unknown>).apply(client, args));
    tail = run.catch(() => undefined);
    return run;
  }) as PoolClient["query"];
  client.query = queued;
  return () => {
    client.query = original;
  };
}

export class PostgresDatabase {
  constructor(private readonly pool: Pool) {}

  private getQueryable() {
    const transaction = activeTransaction.getStore();
    return transaction?.pool === this.pool ? transaction.client : this.pool;
  }

  query<T extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]) {
    return this.getQueryable().query<T>(text, values);
  }

  prepare(text: string) {
    const sql = translateSql(text);
    return {
      get: async <T extends QueryResultRow = QueryResultRow>(...values: unknown[]) => {
        const result = await this.query<T>(sql, normalizeValues(values));
        return result.rows[0];
      },
      all: async <T extends QueryResultRow = QueryResultRow>(...values: unknown[]) => {
        const result = await this.query<T>(sql, normalizeValues(values));
        return result.rows;
      },
      run: async (...values: unknown[]): Promise<RunResult> => {
        const result = await this.query(sql, normalizeValues(values));
        const insertedId = result.rows[0]?.id;
        return {
          changes: result.rowCount ?? 0,
          lastInsertRowid: typeof insertedId === "number" || typeof insertedId === "bigint" ? insertedId : undefined,
        };
      },
    };
  }

  transaction<T>(work: () => T | Promise<T>) {
    return async () => {
      const currentTransaction = activeTransaction.getStore();
      if (currentTransaction?.pool === this.pool) return work();

      const client = await this.pool.connect();
      const restore = serializeClientQueries(client);
      try {
        await client.query("BEGIN");
        const result = await activeTransaction.run({ pool: this.pool, client }, work);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        restore();
        client.release();
      }
    };
  }
}

function normalizeValues(values: unknown[]) {
  if (values.length === 1 && Array.isArray(values[0])) return values[0];
  return values;
}

function replaceQuestionPlaceholders(sql: string) {
  let result = "";
  let parameterIndex = 0;
  let state: "normal" | "single" | "double" | "line-comment" | "block-comment" = "normal";

  for (let index = 0; index < sql.length; index += 1) {
    const character = sql[index];
    const nextCharacter = sql[index + 1];

    if (state === "single") {
      result += character;
      if (character === "'" && nextCharacter === "'") {
        result += nextCharacter;
        index += 1;
      } else if (character === "'") {
        state = "normal";
      }
      continue;
    }

    if (state === "double") {
      result += character;
      if (character === '"' && nextCharacter === '"') {
        result += nextCharacter;
        index += 1;
      } else if (character === '"') {
        state = "normal";
      }
      continue;
    }

    if (state === "line-comment") {
      result += character;
      if (character === "\n") state = "normal";
      continue;
    }

    if (state === "block-comment") {
      result += character;
      if (character === "*" && nextCharacter === "/") {
        result += nextCharacter;
        index += 1;
        state = "normal";
      }
      continue;
    }

    if (character === "'" ) {
      state = "single";
      result += character;
    } else if (character === '"') {
      state = "double";
      result += character;
    } else if (character === "-" && nextCharacter === "-") {
      state = "line-comment";
      result += "--";
      index += 1;
    } else if (character === "/" && nextCharacter === "*") {
      state = "block-comment";
      result += "/*";
      index += 1;
    } else if (/[A-Za-z_]/.test(character)) {
      const start = index;
      let end = index + 1;
      while (end < sql.length && /[A-Za-z0-9_$]/.test(sql[end])) end += 1;
      const identifier = sql.slice(start, end);
      if (/[a-z]/.test(identifier) && /[A-Z]/.test(identifier)) {
        result += `"${identifier}"`;
      } else {
        result += identifier;
      }
      index = end - 1;
    } else if (character === "?") {
      parameterIndex += 1;
      result += `$${parameterIndex}`;
    } else {
      result += character;
    }
  }

  return result;
}

function translateSql(text: string) {
  const sql = text.trim().replace(/;\s*$/, "");
  return replaceQuestionPlaceholders(sql);
}

/** Local development only (file-backed database and objects); never bundled into deployed functions. */
export function getDataDirectory() {
  return path.resolve(
    /*turbopackIgnore: true*/ process.env.ASBIR_DATA_DIR ?? path.join(/*turbopackIgnore: true*/ process.cwd(), "data"),
  );
}

export function isUniqueConstraintViolation(error: unknown) {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as { code?: unknown; message?: unknown };
  return candidate.code === "23505" ||
    (typeof candidate.message === "string" && /UNIQUE constraint failed/.test(candidate.message));
}

function isLocalDatabaseUrl(connectionString: string) {
  const hostname = new URL(connectionString).hostname.toLowerCase();
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

/**
 * On Vercel every instance opens its own pool, and a canvas loading hundreds of images spins up many
 * instances at once. Supabase's pooler refuses everyone past 200 clients (EMAXCONN), so deployed
 * instances keep at most 2 connections whatever DATABASE_POOL_MAX says.
 */
export const MAX_SERVERLESS_POOL_SIZE = 2;

export function databasePoolMax(env: NodeJS.ProcessEnv = process.env) {
  const configured = Number(env.DATABASE_POOL_MAX ?? "");
  const size = Number.isInteger(configured) && configured >= 1 && configured <= 50 ? configured : 5;
  return env.VERCEL ? Math.min(size, MAX_SERVERLESS_POOL_SIZE) : size;
}

/**
 * How long an unused connection stays open. Supabase's pooler counts every open client against its
 * 200 limit, used or not. A canvas opening hundreds of images makes Vercel start many instances that
 * spend most of each request resizing images or talking to Storage, not querying; with a 10 s idle
 * timeout each kept its 2 connections open all that time and the instances together filled the
 * pooler (EMAXCONN). Deployed instances drop a connection after 1 s unused; the transaction pooler
 * makes reconnecting cheap. Local development keeps connections longer.
 */
export const SERVERLESS_IDLE_TIMEOUT_MS = 1_000;

export function databaseIdleTimeoutMs(env: NodeJS.ProcessEnv = process.env) {
  return env.VERCEL ? SERVERLESS_IDLE_TIMEOUT_MS : 10_000;
}

/** The database (or Supabase's pooler) is at its connection limit; it passes once requests finish. */
export function isConnectionLimitError(error: unknown) {
  const candidate = error as { code?: unknown; message?: unknown } | null;
  if (candidate?.code === "53300") return true; // too_many_connections
  return typeof candidate?.message === "string" &&
    /EMAXCONN|max client connections|too many clients|remaining connection slots/i.test(candidate.message);
}

export const connectionRetryDelaysMs = [100, 300, 700, 1500] as const;

type ConnectCallback = (error: Error | undefined, client?: PoolClient, done?: (release?: Error | boolean) => void) => void;

/**
 * A burst of requests (a big canvas loading every screen at once) can fill the pooler's 200
 * connections for a moment. Opening a connection is retried a few times with a short, jittered wait
 * instead of failing the request. Only opening is retried: no query has run, so it is always safe.
 * pg's pool.query opens its connection through pool.connect(callback), so both forms are covered.
 */
export function retryConnectionsWhenFull(
  pool: Pool,
  delaysMs: readonly number[] = connectionRetryDelaysMs,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
) {
  const connectOnce = pool.connect.bind(pool) as () => Promise<PoolClient>;
  const connectWithRetry = async () => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await connectOnce();
      } catch (error) {
        if (attempt >= delaysMs.length || !isConnectionLimitError(error)) throw error;
        await sleep(Math.round(delaysMs[attempt] * (0.75 + Math.random() * 0.5)));
      }
    }
  };
  pool.connect = ((callback?: ConnectCallback) => {
    if (!callback) return connectWithRetry();
    connectWithRetry().then(
      (client) => callback(undefined, client, (release) => client.release(release)),
      (error: Error) => callback(error),
    );
    return undefined;
  }) as Pool["connect"];
  return pool;
}

function createPool() {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error("DATABASE_URL must be set before the app can connect to PostgreSQL.");
  }
  const supabaseCa = process.env.SUPABASE_DB_SSL_CA?.trim();

  return retryConnectionsWhenFull(new Pool({
    connectionString,
    // One connection made every query on an instance wait in line (SQLite never had to), and a long
    // transaction could time out unrelated requests. Supabase's transaction pooler multiplexes these.
    max: databasePoolMax(),
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: databaseIdleTimeoutMs(),
    ssl: isLocalDatabaseUrl(connectionString)
      ? false
      : { rejectUnauthorized: true, ...(supabaseCa ? { ca: supabaseCa } : {}) },
  }));
}

/** Return the shared PostgreSQL pool. The Supabase transaction pooler needs no session state. */
export function getDatabasePool() {
  if (!globalForDatabase.__asbirDatabase) {
    globalForDatabase.__asbirDatabase = createPool();
    // Fluid Compute suspends idle instances; without this their idle clients stay connected and
    // pile up on the Supabase pooler until it refuses everyone (EMAXCONN, limit 200). Only at
    // runtime: VERCEL_REGION is unset during builds, where the helper's Date.now() breaks prerendering.
    if (process.env.VERCEL_REGION) attachDatabasePool(globalForDatabase.__asbirDatabase);
  }

  return globalForDatabase.__asbirDatabase;
}

const databaseHandles = new WeakMap<Pool, PostgresDatabase>();

/**
 * Async query facade backed by the shared PostgreSQL pool. One stable handle per pool, like the old
 * SQLite singleton: callers key per-database caches (such as parsed snapshots) on this object.
 */
export function getDatabase() {
  const pool = getDatabasePool();
  let handle = databaseHandles.get(pool);
  if (!handle) {
    handle = new PostgresDatabase(pool);
    databaseHandles.set(pool, handle);
  }
  return handle;
}

/** Run a unit test against its own Postgres-compatible pool. */
export function setDatabasePoolForTests(pool: Pool | undefined) {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Test database injection is unavailable in production.");
  }
  globalForDatabase.__asbirDatabase = pool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  values?: unknown[],
): Promise<QueryResult<T>> {
  // Joins an active transaction on this pool, like every other helper here.
  return getDatabase().query<T>(text, values);
}

export async function withTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const pool = getDatabasePool();
  const active = activeTransaction.getStore();
  if (active?.pool === pool) return work(active.client);
  const client = await pool.connect();
  const restore = serializeClientQueries(client);

  try {
    await client.query("BEGIN");
    const result = await activeTransaction.run({ pool, client }, () => work(client));
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    restore();
    client.release();
  }
}
