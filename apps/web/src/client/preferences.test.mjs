import assert from "node:assert/strict";
import test from "node:test";

// A minimal browser: localStorage, events, timers, <html> and fetch.
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = Object.assign(new EventTarget(), {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id),
  matchMedia: () => ({ matches: false }),
});
globalThis.document = { documentElement: { dataset: {} } };
const requests = [];
let fetchFails = false;
globalThis.fetch = async (url, init = {}) => {
  const body = init.body ? JSON.parse(init.body) : undefined;
  requests.push({ url, method: init.method ?? "GET", body });
  if (fetchFails) return new Response("{}", { status: 500 });
  return Response.json({ preferences: { ...accountStore, ...body }, saved: true });
};
let accountStore = {};

// Choices this browser made before preferences moved to the account.
storage.set("asbir-measure-unit", "pt");
storage.set("asbir.canvas.screensPanel", "0");
storage.set("asbir-home-view", JSON.stringify("list"));

const store = await import("./preferences.ts");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("old per-browser choices are read when there's no cache yet", () => {
  assert.deepEqual(store.readLegacyPreferences((key) => storage.get(key) ?? null), { measureUnit: "pt", "canvas.screensPanel": false, homeView: "list" });
  assert.deepEqual(store.readLegacyPreferences(() => null), {});
  assert.deepEqual(store.readLegacyPreferences((key) => (key === "asbir-projects-view" ? "folders" : key === "asbir-home-view" ? '"list"' : null)), { homeView: "folders" });
  const prefs = store.getPreferences();
  assert.equal(prefs.measureUnit, "pt");
  assert.equal(prefs["canvas.screensPanel"], false);
  assert.equal(prefs.homeView, "list");
  assert.equal(prefs.remBase, 16);
});

test("an account with nothing saved gets this browser's choices, once", async () => {
  store.seedPreferences({ preferences: { "notifications.slack": "mentions" }, saved: false });
  await wait(10);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].method, "PATCH");
  assert.deepEqual(requests[0].body, { measureUnit: "pt", "canvas.screensPanel": false, homeView: "list" });
  // Slack comes from the account, not this browser.
  assert.equal(store.getPreferences()["notifications.slack"], "mentions");
  assert.deepEqual(JSON.parse(storage.get("asbir.preferences")), { measureUnit: "pt", "canvas.screensPanel": false, homeView: "list", "notifications.slack": "mentions" });
});

test("changes show at once and quick changes go to the account in one request", async () => {
  requests.length = 0;
  const first = store.setPreference("measureUnit", "rem");
  const second = store.setPreference("remBase", 10);
  assert.equal(store.getPreferences().measureUnit, "rem");
  assert.equal(store.getPreferences().remBase, 10);
  assert.equal(requests.length, 0);
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].body, { measureUnit: "rem", remBase: 10 });
  // Unchanged or invalid values send nothing.
  assert.equal(await store.setPreference("measureUnit", "rem"), true);
  assert.equal(await store.setPreference("measureUnit", "em"), false);
  assert.equal(requests.length, 1);
});

test("reduce motion marks <html>", async () => {
  await store.setPreference("motion", "reduce");
  assert.equal(document.documentElement.dataset.motion, "reduce");
  assert.equal(store.prefersReducedMotion(), true);
  await store.setPreference("motion", "system");
  assert.equal(document.documentElement.dataset.motion, undefined);
  assert.equal(store.prefersReducedMotion(), false);
});

test("a failed save puts the account's value back", async () => {
  fetchFails = true;
  const saved = await store.setPreference("dateFormat", "absolute");
  fetchFails = false;
  assert.equal(saved, false);
  assert.equal(store.getPreferences().dateFormat, "relative");
});

test("when the account has saved preferences they win over this browser", () => {
  requests.length = 0;
  store.seedPreferences({ preferences: { measureUnit: "dp", homeView: "folders", "notifications.slack": "off" }, saved: true });
  const prefs = store.getPreferences();
  assert.equal(prefs.measureUnit, "dp");
  assert.equal(prefs.remBase, 16);
  assert.equal(prefs.homeView, "folders");
  assert.equal(prefs["canvas.screensPanel"], true);
  assert.equal(requests.length, 0);
  assert.deepEqual(JSON.parse(storage.get("asbir.preferences")), { measureUnit: "dp", "notifications.slack": "off" });
});

