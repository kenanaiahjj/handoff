import assert from "node:assert/strict";
import test from "node:test";
import { gifDurationMs, hasHevcTrack, mp4SampleEntryTypes } from "./motion-file-probe.ts";

const ascii = (text) => [...text].map((char) => char.charCodeAt(0));
const u32 = (value) => [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
const box = (type, ...children) => {
  const body = children.flat();
  return [...u32(8 + body.length), ...ascii(type), ...body];
};
const stsd = (...codecs) => box("stsd", [0, 0, 0, 0], u32(codecs.length), ...codecs.map((codec) => box(codec, new Array(8).fill(0))));
const movie = (...codecs) => new Uint8Array([
  ...box("ftyp", ascii("qt  "), u32(0)),
  ...box("mdat", new Array(64).fill(7)),
  ...box("moov", box("mvhd", new Array(20).fill(0)), ...codecs.map((codec) => box("trak", box("mdia", box("minf", box("stbl", stsd(codec))))))),
]);

test("finds each track's codec in an MP4 or MOV, wherever the moov box is", () => {
  assert.deepEqual(mp4SampleEntryTypes(movie("avc1", "mp4a")), ["avc1", "mp4a"]);
  assert.equal(hasHevcTrack(movie("avc1")), false);
  assert.equal(hasHevcTrack(movie("hvc1", "mp4a")), true);
  assert.equal(hasHevcTrack(movie("hev1")), true);
  assert.deepEqual(mp4SampleEntryTypes(new Uint8Array([0, 0, 0, 3, 1, 2])), []);
});

test("adds up a GIF's frame delays", () => {
  const frame = (delay) => [
    0x21, 0xf9, 4, 0, delay & 255, delay >> 8, 0, 0,
    0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0,
    2, 2, 0x4c, 0x01, 0,
  ];
  const gif = new Uint8Array([
    ...ascii("GIF89a"), 1, 0, 1, 0, 0x80, 0, 0,
    0, 0, 0, 255, 255, 255,
    0x21, 0xff, 11, ...ascii("NETSCAPE2.0"), 3, 1, 0, 0, 0,
    ...frame(4), ...frame(150), ...frame(0),
    0x3b,
  ]);
  assert.equal(gifDurationMs(gif), 40 + 1500 + 100);
  assert.equal(gifDurationMs(new Uint8Array(ascii("not a gif at all"))), null);
  assert.equal(gifDurationMs(gif.subarray(0, 40)), null);
});
