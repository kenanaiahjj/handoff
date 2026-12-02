import type { FolderTheme } from "@/src/components/shell/folder-theme";

/** Where each glassy folder colour sits on the hue wheel. Frost and graphite are neutrals, so a logo never picks them. */
const themeHues: Array<[FolderTheme, number]> = [
  ["coral", 10],
  ["amber", 42],
  ["mint", 150],
  ["glass", 175],
  ["sky", 198],
  ["blue", 220],
  ["indigo", 238],
  ["violet", 262],
  ["rose", 330],
];

function hueDistance(a: number, b: number) {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/** The folder colour nearest a hue in degrees. */
export function themeForHue(hue: number): FolderTheme {
  let best = themeHues[0];
  for (const entry of themeHues) if (hueDistance(hue, entry[1]) < hueDistance(hue, best[1])) best = entry;
  return best[0];
}

/**
 * The logo's main colour as a folder colour: the most common strong hue, skipping see-through, white,
 * black and grey pixels (backgrounds and outlines). Null when the logo has no clear colour.
 */
export function themeForPixels(pixels: Uint8Array | Buffer, channels: number): FolderTheme | null {
  const bins = new Float64Array(36);
  const hueSums = new Float64Array(36);
  for (let index = 0; index + channels - 1 < pixels.length; index += channels) {
    if (channels === 4 && pixels[index + 3] < 128) continue;
    const r = pixels[index] / 255;
    const g = pixels[index + 1] / 255;
    const b = pixels[index + 2] / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const lightness = (max + min) / 2;
    const chroma = max - min;
    if (chroma < 0.18 || lightness < 0.1 || lightness > 0.94) continue;
    let hue = max === r ? ((g - b) / chroma) % 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
    hue = (hue * 60 + 360) % 360;
    const bin = Math.floor(hue / 10) % 36;
    bins[bin] += chroma;
    hueSums[bin] += hue * chroma;
  }
  let top = -1;
  for (let bin = 0; bin < 36; bin += 1) if (bins[bin] > 0 && (top < 0 || bins[bin] > bins[top])) top = bin;
  const total = bins.reduce((sum, value) => sum + value, 0);
  // A few coloured pixels in a mostly grey logo are not its colour.
  if (top < 0 || total < 6) return null;
  return themeForHue(hueSums[top] / bins[top]);
}

/** Reads a PNG, JPEG or WebP logo and returns its folder colour, or null when it has none. */
export async function themeForLogo(bytes: Uint8Array): Promise<FolderTheme | null> {
  const { default: sharp } = await import("sharp");
  const { data, info } = await sharp(bytes).resize(48, 48, { fit: "inside" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return themeForPixels(data, info.channels);
}
