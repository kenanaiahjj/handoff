import assert from "node:assert/strict";
import test from "node:test";
import { CompareLoadError, isRetryableCompareFailure, loadComparisonWithRetry } from "./compare-retry.ts";

const comparison = { diff: { frames: [], changes: [] }, frames: [] };
const noPause = async () => {};

function sequence(...answers) {
  const calls = [];
  const fetcher = async (url) => {
    calls.push(url);
    const answer = answers.shift();
    if (answer instanceof Error) throw answer;
    return Response.json(answer.body, { status: answer.status });
  };
  return { fetcher, calls };
}

test("a busy database answers 500 once; the comparison still loads on the next try", async () => {
  const { fetcher, calls } = sequence(
    { status: 500, body: { error: "Failed to get session" } },
    { status: 200, body: comparison },
  );
  const result = await loadComparisonWithRetry("/compare?from=a&to=b", { signal: new AbortController().signal, fetcher, pause: noPause });
  assert.deepEqual(result, comparison);
  assert.equal(calls.length, 2);
});

test("a dropped connection is retried too", async () => {
  const { fetcher, calls } = sequence(new TypeError("Failed to fetch"), { status: 503, body: {} }, { status: 200, body: comparison });
  assert.deepEqual(await loadComparisonWithRetry("/compare", { signal: new AbortController().signal, fetcher, pause: noPause }), comparison);
  assert.equal(calls.length, 3);
});

test("no access or not found is not asked again", async () => {
  const { fetcher, calls } = sequence({ status: 403, body: { error: "Forbidden" } });
  await assert.rejects(loadComparisonWithRetry("/compare", { signal: new AbortController().signal, fetcher, pause: noPause }), (error) => error instanceof CompareLoadError && error.status === 403);
  assert.equal(calls.length, 1);
});

test("gives up after the last retry, waiting longer each time", async () => {
  const waits = [];
  const { fetcher, calls } = sequence(...Array.from({ length: 4 }, () => ({ status: 500, body: {} })));
  await assert.rejects(loadComparisonWithRetry("/compare", {
    signal: new AbortController().signal,
    fetcher,
    delaysMs: [10, 20, 30],
    pause: async (ms) => { waits.push(ms); },
  }));
  assert.equal(calls.length, 4);
  assert.deepEqual(waits, [10, 20, 30]);
});

test("leaving the page stops the retries", async () => {
  const controller = new AbortController();
  const { fetcher, calls } = sequence({ status: 500, body: {} }, { status: 200, body: comparison });
  await assert.rejects(loadComparisonWithRetry("/compare", {
    signal: controller.signal,
    fetcher,
    pause: async () => { controller.abort(); throw new DOMException("Aborted", "AbortError"); },
  }), (error) => error.name === "AbortError");
  assert.equal(calls.length, 1);
});

test("which failures are worth retrying", () => {
  assert.equal(isRetryableCompareFailure(new CompareLoadError("x", null)), true);
  assert.equal(isRetryableCompareFailure(new CompareLoadError("x", 502)), true);
  assert.equal(isRetryableCompareFailure(new CompareLoadError("x", 429)), true);
  assert.equal(isRetryableCompareFailure(new CompareLoadError("x", 404)), false);
  assert.equal(isRetryableCompareFailure(new DOMException("Aborted", "AbortError")), false);
});
