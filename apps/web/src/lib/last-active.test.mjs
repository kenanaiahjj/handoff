import assert from "node:assert/strict";
import test from "node:test";
import { formatLastActive } from "./last-active.ts";

const now = Date.parse("2026-11-18T12:00:00.000Z");

test("last active reads as a short relative date", () => {
  assert.equal(formatLastActive(null, now), "Never signed in");
  assert.equal(formatLastActive("2026-11-18T08:00:00.000Z", now), "Today");
  assert.equal(formatLastActive("2026-11-17T08:00:00.000Z", now), "Yesterday");
  assert.equal(formatLastActive("2026-11-08T12:00:00.000Z", now), "10 days ago");
  assert.equal(formatLastActive("not a date", now), "Unknown");
  assert.match(formatLastActive("2026-08-01T12:00:00.000Z", now), /Aug/);
});

test("exact dates when the person prefers them", () => {
  assert.equal(formatLastActive(null, now, "absolute"), "Never signed in");
  assert.equal(formatLastActive("not a date", now, "absolute"), "Unknown");
  const recent = formatLastActive("2026-11-17T08:00:00.000Z", now, "absolute");
  assert.match(recent, /Nov/);
  assert.match(recent, /17/);
  assert.doesNotMatch(recent, /ago|Yesterday|2026/);
  assert.match(formatLastActive("2025-11-17T08:00:00.000Z", now, "absolute"), /2025/);
});

test("exact date and time", async () => {
  const { formatExactDate } = await import("./last-active.ts");
  const label = formatExactDate("2026-11-18T08:05:00.000Z", { now });
  assert.match(label, /Nov 18, /);
  assert.match(label, /:05/);
  assert.doesNotMatch(formatExactDate("2026-11-18T08:05:00.000Z", { now, time: false }), /:/);
  assert.doesNotMatch(formatExactDate("2024-03-02T08:05:00.000Z", { now }), /:/);
  assert.equal(formatExactDate("nope", { now }), "Unknown");
});
