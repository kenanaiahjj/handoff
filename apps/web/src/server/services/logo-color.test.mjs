import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { themeForHue, themeForLogo } from "./logo-color.ts";

const square = (background, size = 64) => sharp({ create: { width: size, height: size, channels: 4, background } }).png().toBuffer();

test("hues snap to the nearest glassy folder colour", () => {
  assert.equal(themeForHue(5), "coral");
  assert.equal(themeForHue(355), "coral");
  assert.equal(themeForHue(45), "amber");
  assert.equal(themeForHue(215), "blue");
  assert.equal(themeForHue(335), "rose");
});

test("a logo's strong colour wins over its white background", async () => {
  const logo = await sharp({ create: { width: 64, height: 64, channels: 4, background: "#ffffff" } })
    .composite([{ input: await square("#ff6a1a", 32), top: 16, left: 16 }])
    .png()
    .toBuffer();
  assert.equal(await themeForLogo(logo), "coral");
  assert.equal(await themeForLogo(await square("#2f6bff")), "blue");
});

test("grey, black, white and see-through logos have no colour", async () => {
  assert.equal(await themeForLogo(await square("#808080")), null);
  assert.equal(await themeForLogo(await square("#000000")), null);
  assert.equal(await themeForLogo(await square("#ffffff")), null);
  assert.equal(await themeForLogo(await square({ r: 255, g: 0, b: 0, alpha: 0 })), null);
});
