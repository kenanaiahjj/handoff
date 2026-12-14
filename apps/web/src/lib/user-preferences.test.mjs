import assert from "node:assert/strict";
import test from "node:test";
import { compactPreferences, defaultPreferences, isPreferenceKey, resolvePreferences, sanitizePreferences } from "./user-preferences.ts";

test("nothing stored means every default", () => {
  assert.deepEqual(resolvePreferences(undefined), defaultPreferences);
  assert.deepEqual(resolvePreferences(null), defaultPreferences);
  assert.deepEqual(resolvePreferences("rem"), defaultPreferences);
  assert.deepEqual(resolvePreferences(["measureUnit"]), defaultPreferences);
  assert.equal(defaultPreferences.measureUnit, "px");
  assert.equal(defaultPreferences.remBase, 16);
  assert.equal(defaultPreferences["canvas.screensPanel"], true);
  assert.equal(defaultPreferences.homeView, "folders");
  assert.equal(defaultPreferences.motion, "system");
  assert.equal(defaultPreferences.dateFormat, "relative");
  assert.equal(defaultPreferences["notifications.slack"], "all");
});

test("valid values are kept", () => {
  const stored = {
    measureUnit: "rem",
    remBase: 10,
    "canvas.screensPanel": false,
    "canvas.detailsPanel": false,
    "canvas.showChanges": false,
    homeView: "list",
    motion: "reduce",
    dateFormat: "absolute",
    "notifications.slack": "mentions",
  };
  assert.deepEqual(resolvePreferences(stored), stored);
});

test("unknown keys are dropped", () => {
  assert.deepEqual(sanitizePreferences({ theme: "light", measureUnit: "pt", __proto__: { motion: "reduce" } }), { measureUnit: "pt" });
  assert.equal(isPreferenceKey("toString"), false);
  assert.equal(isPreferenceKey("constructor"), false);
  assert.equal("theme" in resolvePreferences({ theme: "light" }), false);
});

test("bad values fall back to the default", () => {
  const resolved = resolvePreferences({
    measureUnit: "em",
    remBase: 64,
    "canvas.screensPanel": "0",
    homeView: "grid",
    motion: true,
    dateFormat: null,
    "notifications.slack": "loud",
  });
  assert.deepEqual(resolved, defaultPreferences);
  assert.equal(resolvePreferences({ remBase: 7 }).remBase, 16);
  assert.equal(resolvePreferences({ remBase: 33 }).remBase, 16);
  assert.equal(resolvePreferences({ remBase: 12.5 }).remBase, 16);
  assert.equal(resolvePreferences({ remBase: "10" }).remBase, 16);
  assert.equal(resolvePreferences({ remBase: 8 }).remBase, 8);
  assert.equal(resolvePreferences({ remBase: 32 }).remBase, 32);
});

test("only values that differ from the default are stored", () => {
  assert.deepEqual(compactPreferences({ measureUnit: "px", remBase: 10, homeView: "folders", motion: "reduce" }), { remBase: 10, motion: "reduce" });
  assert.deepEqual(compactPreferences(defaultPreferences), {});
  assert.deepEqual(compactPreferences({ measureUnit: "em" }), {});
});
