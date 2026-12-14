import assert from "node:assert/strict";
import test from "node:test";
import { isMotionClipVisible, motionChangesBetween, motionVersionOrder, visibleMotionClips } from "./motion-clips-visibility.ts";

const versions = [
  { id: "v3", createdAt: "2026-12-03T00:00:00.000Z" },
  { id: "v1", createdAt: "2026-12-01T00:00:00.000Z" },
  { id: "v2", createdAt: "2026-12-02T00:00:00.000Z" },
];
const clip = (overrides = {}) => ({ id: "c", screenId: "s1", status: "ready", addedInVersionId: "v1", removedInVersionId: null, ...overrides });

test("versions are ordered by created_at, then id", () => {
  const order = motionVersionOrder([...versions, { id: "v2b", createdAt: "2026-12-02T00:00:00.000Z" }]);
  assert.deepEqual([...order.entries()].sort((a, b) => a[1] - b[1]).map(([id]) => id), ["v1", "v2", "v2b", "v3"]);
});

test("a clip shows from the version it was added in onwards", () => {
  const order = motionVersionOrder(versions);
  const added = clip({ addedInVersionId: "v2" });
  assert.equal(isMotionClipVisible(added, "v1", order), false);
  assert.equal(isMotionClipVisible(added, "v2", order), true);
  assert.equal(isMotionClipVisible(added, "v3", order), true);
});

test("a removed clip stays on versions before its removal only", () => {
  const order = motionVersionOrder(versions);
  const removed = clip({ removedInVersionId: "v3" });
  assert.equal(isMotionClipVisible(removed, "v1", order), true);
  assert.equal(isMotionClipVisible(removed, "v2", order), true);
  assert.equal(isMotionClipVisible(removed, "v3", order), false);
});

test("pending uploads, unknown versions and missing screens hide a clip", () => {
  const order = motionVersionOrder(versions);
  assert.equal(isMotionClipVisible(clip({ status: "pending" }), "v3", order), false);
  assert.equal(isMotionClipVisible(clip(), "nope", order), false);
  assert.equal(isMotionClipVisible(clip({ addedInVersionId: "gone" }), "v3", order), false);
  assert.equal(isMotionClipVisible(clip({ removedInVersionId: "gone" }), "v3", order), false);
  assert.equal(isMotionClipVisible(clip(), "v3", order, new Set(["s2"])), false);
  assert.equal(isMotionClipVisible(clip(), "v3", order, new Set(["s1"])), true);
});

test("visibleMotionClips filters a list for one version", () => {
  const clips = [clip({ id: "a" }), clip({ id: "b", addedInVersionId: "v3" }), clip({ id: "c", removedInVersionId: "v2" })];
  assert.deepEqual(visibleMotionClips(clips, "v1", versions).map((item) => item.id), ["a", "c"]);
  assert.deepEqual(visibleMotionClips(clips, "v3", versions).map((item) => item.id), ["a", "b"]);
});

test("motion changes between two versions come from the stamps", () => {
  const clips = [
    clip({ id: "kept" }),
    clip({ id: "new", addedInVersionId: "v3" }),
    clip({ id: "gone", removedInVersionId: "v3" }),
    clip({ id: "replaced-old", removedInVersionId: "v2" }),
    clip({ id: "replaced-new", addedInVersionId: "v2" }),
    clip({ id: "new-screen", screenId: "s9", addedInVersionId: "v3" }),
  ];
  const changes = motionChangesBetween(clips, {
    beforeVersionId: "v2",
    afterVersionId: "v3",
    versions,
    beforeScreenIds: new Set(["s1"]),
    afterScreenIds: new Set(["s1", "s9"]),
  });
  assert.deepEqual(changes.added.map((item) => item.id), ["new"]);
  assert.deepEqual(changes.removed.map((item) => item.id), ["gone"]);
  const acrossTwo = motionChangesBetween(clips, { beforeVersionId: "v1", afterVersionId: "v3", versions });
  assert.deepEqual(acrossTwo.added.map((item) => item.id).sort(), ["new", "new-screen", "replaced-new"]);
  assert.deepEqual(acrossTwo.removed.map((item) => item.id).sort(), ["gone", "replaced-old"]);
});
