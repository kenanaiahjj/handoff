import assert from "node:assert/strict";
import test from "node:test";
import {
  formatMotionDuration,
  formatMotionSize,
  motionContentTypeForFileName,
  motionMagicBytesMatch,
  normalizePrototypeUrl,
  webpMagicBytesMatch,
} from "./motion-clip-files.ts";

const bytes = (...parts) => new Uint8Array(parts.flatMap((part) => typeof part === "string" ? [...part].map((char) => char.charCodeAt(0)) : part));

test("file names map to the supported recording types", () => {
  assert.equal(motionContentTypeForFileName("Tap.MP4"), "video/mp4");
  assert.equal(motionContentTypeForFileName("open.webm"), "video/webm");
  assert.equal(motionContentTypeForFileName("screen recording.mov"), "video/quicktime");
  assert.equal(motionContentTypeForFileName("loop.gif"), "image/gif");
  assert.equal(motionContentTypeForFileName("clip.avi"), null);
  assert.equal(motionContentTypeForFileName("noextension"), null);
});

test("magic bytes must match the declared type", () => {
  const mp4 = bytes([0, 0, 0, 0x20], "ftypisom", [0, 0, 0, 0]);
  const mov = bytes([0, 0, 0, 0x14], "ftypqt  ", [0, 0, 0, 0]);
  const webm = bytes([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 1, 0, 0, 0]);
  const gif = bytes("GIF89a", [1, 0, 1, 0, 0, 0]);
  assert.equal(motionMagicBytesMatch(mp4, "video/mp4"), true);
  assert.equal(motionMagicBytesMatch(mov, "video/quicktime"), true);
  assert.equal(motionMagicBytesMatch(webm, "video/webm"), true);
  assert.equal(motionMagicBytesMatch(gif, "image/gif"), true);
  assert.equal(motionMagicBytesMatch(gif, "video/mp4"), false);
  assert.equal(motionMagicBytesMatch(mp4, "video/webm"), false);
  assert.equal(motionMagicBytesMatch(mp4, "image/gif"), false);
  assert.equal(motionMagicBytesMatch(bytes("<html>"), "video/mp4"), false);
  assert.equal(motionMagicBytesMatch(bytes([0, 0]), "video/mp4"), false);
  assert.equal(motionMagicBytesMatch(mp4, "image/png"), false);
});

test("posters must be WebP", () => {
  assert.equal(webpMagicBytesMatch(bytes("RIFF", [0, 0, 0, 0], "WEBP")), true);
  assert.equal(webpMagicBytesMatch(bytes([0x89], "PNG", [0, 0, 0, 0, 0, 0, 0, 0])), false);
});

test("sizes, durations and prototype links read plainly", () => {
  assert.equal(formatMotionSize(12_400_000), "12 MB");
  assert.equal(formatMotionSize(4_250_000), "4.3 MB");
  assert.equal(formatMotionSize(820_000), "820 KB");
  assert.equal(formatMotionDuration(7_400), "0:07");
  assert.equal(formatMotionDuration(105_000), "1:45");
  assert.equal(normalizePrototypeUrl(" https://proto.example.com/checkout "), "https://proto.example.com/checkout");
  assert.equal(normalizePrototypeUrl("javascript:alert(1)"), null);
  assert.equal(normalizePrototypeUrl("ftp://x.example"), null);
  assert.equal(normalizePrototypeUrl("not a url"), null);
  assert.equal(normalizePrototypeUrl(""), null);
});
