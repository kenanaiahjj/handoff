import assert from "node:assert/strict";
import test from "node:test";
import {
  connectPageUrl,
  isAccount,
  isConnectPageUrl,
  loadCaptureTargets,
  newHandoffValue,
  PluginSignedOutError,
  pollSignIn,
  resolveDestination,
  startCaptureSession, loadProjectIcon } from "../src/plugin-account.ts";

const origin = "https://handoff.example.com";
const requestId = "0b6f3f8e-8c1f-4d55-9a49-1f0d9a3c2b10";

const workspaces = [
  { id: "w-empty", name: "Empty", projects: [] },
  {
    id: "w1",
    name: "Studio",
    projects: [
      { id: "p1", name: "App", handoffs: [{ id: "h1", name: "Checkout", latestVersionLabel: "2.0", suggestedVersion: "2.1" }] },
      { id: "p2", name: "Site", handoffs: [] },
    ],
  },
];

test("only this server's approval page may be opened", () => {
  const url = connectPageUrl(origin, requestId);
  assert.equal(url, `${origin}/plugin/connect?request=${requestId}`);
  assert.equal(isConnectPageUrl(url, origin), true);
  assert.equal(isConnectPageUrl(`https://evil.example.com/plugin/connect?request=${requestId}`, origin), false);
  assert.equal(isConnectPageUrl(`${origin}/workspace?request=${requestId}`, origin), false);
  assert.equal(isConnectPageUrl(`${origin}/plugin/connect?request=nope`, origin), false);
  assert.equal(isConnectPageUrl(42, origin), false);
});

test("validates the approval link in Figma's sandbox without the URL constructor", () => {
  const savedURL = globalThis.URL;
  try {
    globalThis.URL = undefined;
    assert.equal(isConnectPageUrl(`${origin}/plugin/connect?request=${requestId}`, origin), true);
  } finally {
    globalThis.URL = savedURL;
  }
});

test("picks the saved destination while it still exists, else a sensible default", () => {
  assert.deepEqual(resolveDestination(workspaces, null), { workspaceId: "w1", projectId: "p1", handoffId: "h1" });
  assert.deepEqual(resolveDestination(workspaces, { workspaceId: "w1", projectId: "p2" }), { workspaceId: "w1", projectId: "p2", handoffId: newHandoffValue });
  assert.deepEqual(resolveDestination(workspaces, { workspaceId: "w1", projectId: "p1", handoffId: newHandoffValue }), { workspaceId: "w1", projectId: "p1", handoffId: newHandoffValue });
  assert.deepEqual(resolveDestination(workspaces, { workspaceId: "w1", projectId: "gone", handoffId: "h1" }), { workspaceId: "w1", projectId: "p1", handoffId: "h1" });
  assert.deepEqual(resolveDestination(workspaces, { workspaceId: "w1", projectId: "p1", handoffId: "deleted" }), { workspaceId: "w1", projectId: "p1", handoffId: "h1" });
  assert.equal(resolveDestination([{ id: "w", name: "W", projects: [] }], null), null);
});

test("recognises a stored account", () => {
  assert.equal(isAccount({ token: "asbir_figma_abc", name: "Ana", email: "ana@example.com" }), true);
  assert.equal(isAccount({ token: "asbir_capture_abc", name: "Ana", email: "ana@example.com" }), false);
  assert.equal(isAccount(null), false);
});

function jsonFetcher(status, body, seen = []) {
  return async (url, init) => {
    seen.push({ url: String(url), init });
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  };
}

test("polling maps the server's answers", async () => {
  const request = { requestId, pollSecret: "asbir_poll_secret", code: "ABCD-EFGH", expiresAt: "" };
  assert.deepEqual(await pollSignIn(origin, request, jsonFetcher(200, { status: "pending" })), { status: "pending" });
  assert.deepEqual(await pollSignIn(origin, request, jsonFetcher(200, { status: "expired" })), { status: "expired" });
  assert.deepEqual(
    await pollSignIn(origin, request, jsonFetcher(200, { status: "approved", token: "asbir_figma_t", user: { name: "Ana", email: "ana@example.com" } })),
    { status: "approved", token: "asbir_figma_t", user: { name: "Ana", email: "ana@example.com" } },
  );
});

test("a rejected plugin token reads as signed out", async () => {
  await assert.rejects(loadCaptureTargets(origin, "asbir_figma_t", jsonFetcher(401, { error: "Sign in again" })), PluginSignedOutError);
  await assert.rejects(
    startCaptureSession(origin, "asbir_figma_t", { workspaceId: "w", projectId: "p", handoffId: null, handoffName: "X", versionLabel: "1.0", releaseNote: null }, jsonFetcher(401, {})),
    PluginSignedOutError,
  );
});

test("starting a capture sends the bearer token and returns the one-time token", async () => {
  const seen = [];
  const session = await startCaptureSession(
    origin,
    "asbir_figma_t",
    { workspaceId: "w", projectId: "p", handoffId: "h", handoffName: null, versionLabel: "2.1", releaseNote: null },
    jsonFetcher(201, { token: "asbir_capture_x", expiresAt: "2026-12-02T12:00:00.000Z" }, seen),
  );
  assert.equal(session.token, "asbir_capture_x");
  assert.equal(seen[0].url, `${origin}/api/capture-sessions/plugin/sessions`);
  assert.equal(seen[0].init.headers.Authorization, "Bearer asbir_figma_t");
  assert.equal(seen[0].init.credentials, "omit");
});

test("loads a project's logo with the plugin's token, and skips projects without one", async () => {
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push([url, init.headers.Authorization]);
    return new Response(new Blob([new Uint8Array([0x89, 0x50])], { type: "image/png" }), { status: 200 });
  };
  const blob = await loadProjectIcon("https://handoff.example", "asbir_figma_t", { id: "p1", iconVersion: "abc123" }, fetcher);
  assert.equal(blob?.type, "image/png");
  assert.deepEqual(calls, [["https://handoff.example/api/capture-sessions/plugin/projects/p1/icon?v=abc123", "Bearer asbir_figma_t"]]);
  assert.equal(await loadProjectIcon("https://handoff.example", "t", { id: "p2", iconVersion: null }, fetcher), null);
  assert.equal(calls.length, 1, "no request without a logo");
  const notImage = async () => new Response("<svg/>", { status: 200, headers: { "Content-Type": "image/svg+xml" } });
  assert.equal(await loadProjectIcon("https://handoff.example", "t", { id: "p3", iconVersion: "x" }, notImage), null);
});
