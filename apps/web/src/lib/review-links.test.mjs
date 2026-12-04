import assert from "node:assert/strict";
import test from "node:test";
import { newReviewLinkCode, parseReviewSegment, reviewPath } from "./review-links.ts";

test("link codes are 12 random letters and digits", () => {
  const codes = new Set(Array.from({ length: 500 }, () => newReviewLinkCode()));
  assert.equal(codes.size, 500);
  for (const code of codes) assert.match(code, /^[A-Za-z0-9]{12}$/);
});

test("review paths put the handoff name before the code", () => {
  assert.equal(reviewPath({ name: "Passenger details", reviewLinkCode: "k7Qm2xPa9zTb", reviewShareId: "x" }), "/review/passenger-details-k7Qm2xPa9zTb");
  assert.equal(reviewPath({ name: "日本語", reviewLinkCode: "k7Qm2xPa9zTb", reviewShareId: "x" }), "/review/k7Qm2xPa9zTb");
  assert.equal(reviewPath({ name: "Passenger details", reviewLinkCode: null, reviewShareId: "3f9c1e2a-0000-4000-8000-0026d98e829c" }), "/review/3f9c1e2a-0000-4000-8000-0026d98e829c");
});

test("segments give the code, and old share-id links are not read as codes", () => {
  assert.deepEqual(parseReviewSegment("passenger-details-k7Qm2xPa9zTb"), { code: "k7Qm2xPa9zTb", shareId: "passenger-details-k7Qm2xPa9zTb" });
  assert.deepEqual(parseReviewSegment("k7Qm2xPa9zTb"), { code: "k7Qm2xPa9zTb", shareId: "k7Qm2xPa9zTb" });
  assert.deepEqual(parseReviewSegment("7e69d36b-ca5b-42c7-9fe1-0026d98e829c"), { code: null, shareId: "7e69d36b-ca5b-42c7-9fe1-0026d98e829c" });
  assert.equal(parseReviewSegment("playground").code, null);
  assert.equal(parseReviewSegment("old-name-k7Qm2xPa9zTb").code, "k7Qm2xPa9zTb");
});
