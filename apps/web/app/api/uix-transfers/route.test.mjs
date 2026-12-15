import assert from "node:assert/strict";
import test from "node:test";
import { createPostgresTestDatabase } from "../../../src/server/test-support/postgres-test-database.mjs";
import { getDatabase, setDatabasePoolForTests } from "../../../src/server/db.ts";

process.env.NODE_ENV = "test";
const { POST } = await import("./route.ts");
const { POST: poll } = await import("./poll/route.ts");

const input = {
  sourceProjectName: "Hospitality",
  fileName: "Hospitality-screens.zip",
  sizeBytes: 4096,
  sha256: "a".repeat(64),
  screenCount: 3,
  preferredWorkspaceId: "workspace-1",
  preferredProjectId: "project-1",
  preferredHandoffId: null,
};

async function withDatabase(run) {
  const fixture = await createPostgresTestDatabase();
  setDatabasePoolForTests(fixture.pool);
  try {
    await run(getDatabase());
  } finally {
    setDatabasePoolForTests(undefined);
    await fixture.close();
  }
}

function request(body) {
  return new Request("https://asbir-handoff.vercel.app/api/uix-transfers", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("UIX transfer requests return a production approval URL and keep only a hash of the poll secret", async () => {
  const previousUrl = process.env.BETTER_AUTH_URL;
  process.env.BETTER_AUTH_URL = "https://asbir-handoff.vercel.app/sign-in";
  try {
    await withDatabase(async (database) => {
      const response = await POST(request(input));
      assert.equal(response.status, 201);
      const result = await response.json();
      assert.match(result.requestId, /^[0-9a-f-]{36}$/i);
      assert.match(result.pollSecret, /^[A-Za-z0-9_-]{43}$/);
      assert.match(result.code, /^[23456789A-HJ-NP-Z]{4}-[23456789A-HJ-NP-Z]{4}$/);
      assert.equal(new URL(result.authorizationUrl).origin, "https://asbir-handoff.vercel.app");
      assert.equal(new URL(result.authorizationUrl).pathname, "/uix-transfer");

      const stored = await database.prepare(
        "SELECT poll_secret_hash AS hash, status, screen_count AS screenCount FROM uix_transfer_request WHERE id = ?",
      ).get(result.requestId);
      assert.notEqual(stored.hash, result.pollSecret);
      assert.match(stored.hash, /^[a-f0-9]{64}$/);
      assert.equal(stored.status, "pending");
      assert.equal(stored.screenCount, input.screenCount);

      const pending = await poll(new Request("https://asbir-handoff.vercel.app/api/uix-transfers/poll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: result.requestId, pollSecret: result.pollSecret }),
      }));
      assert.equal(pending.status, 200);
      assert.deepEqual(await pending.json(), { status: "pending" });

      const wrongSecret = await poll(new Request("https://asbir-handoff.vercel.app/api/uix-transfers/poll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: result.requestId, pollSecret: "x".repeat(43) }),
      }));
      assert.equal(wrongSecret.status, 404);
    });
  } finally {
    if (previousUrl === undefined) delete process.env.BETTER_AUTH_URL;
    else process.env.BETTER_AUTH_URL = previousUrl;
  }
});

test("UIX transfer creation rejects invalid metadata and expired transfers stop polling", async () => {
  await withDatabase(async (database) => {
    assert.equal((await POST(request({ ...input, screenCount: 0 }))).status, 400);
    const created = await POST(request(input));
    assert.equal(created.status, 201);
    const result = await created.json();
    await database.prepare("UPDATE uix_transfer_request SET expires_at = ? WHERE id = ?")
      .run("2020-01-01T00:00:00.000Z", result.requestId);

    const expired = await poll(new Request("https://asbir-handoff.vercel.app/api/uix-transfers/poll", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId: result.requestId, pollSecret: result.pollSecret }),
    }));
    assert.equal(expired.status, 200);
    assert.deepEqual(await expired.json(), { status: "expired" });
  });
});
