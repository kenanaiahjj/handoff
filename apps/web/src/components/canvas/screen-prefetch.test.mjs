import assert from "node:assert/strict";
import test from "node:test";
import { screenPrefetchPlan, storedOrNeededSize } from "./screen-prefetch.ts";

const screen = (id, fileName = `${id}.png`) => ({ id, imageSrc: `/api/assets/${id}`, fileName });

test("fetches every small copy first, then the full-quality originals, starting with the open screen", () => {
  const plan = screenPrefetchPlan([screen("a"), screen("b"), screen("c")], ["b"]);
  assert.deepEqual(plan, [
    "/api/assets/b?size=quarter", "/api/assets/a?size=quarter", "/api/assets/c?size=quarter",
    "/api/assets/b", "/api/assets/a", "/api/assets/c",
  ]);
});

test("vector screens have one file and duplicates are fetched once", () => {
  assert.deepEqual(screenPrefetchPlan([screen("v", "v.svg"), screen("a"), screen("a")]), [
    "/api/assets/a?size=quarter", "/api/assets/v", "/api/assets/a",
  ]);
});

test("draws a sharper copy already on the device, never a smaller one", () => {
  const stored = (urls) => (url) => urls.includes(url);
  const a = screen("a");
  // Nothing stored: whatever the zoom needs.
  assert.equal(storedOrNeededSize(a, 0.5, stored([])), 0.5);
  // The full original is stored: use it instead of fetching a half copy.
  assert.equal(storedOrNeededSize(a, 0.5, stored(["/api/assets/a"])), 1);
  // Zoomed in, a stored quarter copy is too soft to use.
  assert.equal(storedOrNeededSize(a, 1, stored(["/api/assets/a?size=quarter"])), 1);
  // The exact size is stored: keep it.
  assert.equal(storedOrNeededSize(a, 0.25, stored(["/api/assets/a?size=quarter", "/api/assets/a"])), 0.25);
});
