import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

/**
 * Comparisons are saved in the database and served until comparisonAlgorithmVersion changes. If the
 * diff rules change without a bump, people keep seeing comparisons made by the old rules (this
 * happened on 2026-12-04: a fix to false "changed" screens stayed invisible). So any edit to diff.ts,
 * or to render-noise.ts (applied before a comparison is saved), must come with a version bump, and
 * then this lock is updated to match.
 */
const lock = {
  comparisonAlgorithmVersion: 9,
  diffSourceSha256: "e121cdeed10a4e76896698395a27368e1746a7f5fecc0f40affb5f8dd76f9736",
};

test("diff.ts and render-noise.ts changes come with a saved-comparison version bump", () => {
  const diffSource = Buffer.concat([readFileSync(new URL("./diff.ts", import.meta.url)), readFileSync(new URL("./render-noise.ts", import.meta.url))]);
  const cacheSource = readFileSync(new URL("./comparison-cache.ts", import.meta.url), "utf8");
  const version = Number(cacheSource.match(/const comparisonAlgorithmVersion = (\d+);/)?.[1]);
  const diffSha = createHash("sha256").update(diffSource).digest("hex");

  if (diffSha !== lock.diffSourceSha256) {
    assert.notEqual(version, lock.comparisonAlgorithmVersion,
      "diff.ts or render-noise.ts changed but comparisonAlgorithmVersion did not: bump it in comparison-cache.ts so saved comparisons recompute.");
    assert.fail(`diff.ts or render-noise.ts changed and the version is now ${version}: update this lock to { comparisonAlgorithmVersion: ${version}, diffSourceSha256: "${diffSha}" }.`);
  }
  assert.equal(version, lock.comparisonAlgorithmVersion, `comparisonAlgorithmVersion is ${version}: update this lock to match.`);
});

/**
 * Screen fingerprints are stored with each capture and tagged with designHashVersion; screens are
 * compared by fingerprint only when both were made by the same formula. A formula change without a
 * bump would compare old and new fingerprints as if they matched rules they don't.
 */
const designHashLock = {
  designHashVersion: 4,
  fingerprintSourceSha256: "4f1d8175a9efcc0c13fe2ca27d2ecce1710351dd5a67b7f15e5746231771ec98",
};

test("screen fingerprint formula changes come with a designHashVersion bump", () => {
  const source = readFileSync(new URL("../storage/snapshot-store.ts", import.meta.url), "utf8");
  const start = source.indexOf("function normalizeNumbers");
  const end = source.indexOf("/** The small per-screen index");
  assert.ok(start >= 0 && end > start, "the fingerprint code moved: update this guard's markers");
  const version = Number(source.match(/const designHashVersion = (\d+);/)?.[1]);
  const sha = createHash("sha256").update(source.slice(start, end)).digest("hex");

  if (sha !== designHashLock.fingerprintSourceSha256) {
    assert.notEqual(version, designHashLock.designHashVersion,
      "frameDesignHash changed but designHashVersion did not: bump it in snapshot-store.ts.");
    assert.fail(`The fingerprint formula changed and the version is now ${version}: update this lock to { designHashVersion: ${version}, fingerprintSourceSha256: "${sha}" }.`);
  }
  assert.equal(version, designHashLock.designHashVersion, `designHashVersion is ${version}: update this lock to match.`);
});
