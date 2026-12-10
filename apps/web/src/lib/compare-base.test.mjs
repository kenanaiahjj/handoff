import assert from "node:assert/strict";
import test from "node:test";
import { compareFromVersion, fixedInVersions } from "./compare-base.ts";

const v = (id, compareBaseVersionId = null) => ({ id, compareBaseVersionId });

test("without a stored base, a version compares with the one just before", () => {
  const versions = [v("v3"), v("v2"), v("v1")];
  assert.equal(compareFromVersion(versions, "v3")?.id, "v2");
  assert.equal(compareFromVersion(versions, "v2")?.id, "v1");
  assert.equal(compareFromVersion(versions, "v1"), null);
  assert.equal(compareFromVersion(versions, "missing"), null);
});

test("a fix compares with its stored older version", () => {
  const versions = [v("v5", "v2"), v("v4", "v2"), v("v3"), v("v2"), v("v1")];
  assert.equal(compareFromVersion(versions, "v5")?.id, "v2");
  assert.equal(compareFromVersion(versions, "v4")?.id, "v2");
  assert.equal(compareFromVersion(versions, "v3")?.id, "v2");
});

test("a stored base that is gone, or not older, falls back to the version just before", () => {
  assert.equal(compareFromVersion([v("v4", "deleted"), v("v3"), v("v2")], "v4")?.id, "v3");
  assert.equal(compareFromVersion([v("v4"), v("v3", "v4"), v("v2")], "v3")?.id, "v2");
});

test("skipped versions point at the newest fix that skips them", () => {
  const versions = [v("v6"), v("v5", "v2"), v("v4", "v2"), v("v3"), v("v2"), v("v1")];
  const fixed = fixedInVersions(versions);
  assert.equal(fixed.get("v3")?.id, "v5");
  assert.equal(fixed.get("v4")?.id, "v5");
  assert.equal(fixed.has("v2"), false);
  assert.equal(fixed.has("v5"), false);
  assert.equal(fixed.size, 2);
});
