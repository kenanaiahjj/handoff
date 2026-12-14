import { createHash } from "node:crypto";
import { after } from "next/server";
import { objectStore } from "../storage/supabase-object-store";

/**
 * Smaller WebP copies of a raster screen render, for drawing the canvas below full resolution.
 * They're made in the background right after a version is uploaded (makeAssetVariantsLater), and
 * otherwise on first request, and kept in Storage under a key derived from the original's key and
 * the size, so every later request reuses them. The original is never changed: full-size display,
 * downloads and exports keep serving the captured PNG.
 *
 * Making them at upload matters: opening a big canvas for the first time used to resize hundreds of
 * images at once, which started many server instances together and filled the database pooler.
 */
export const assetVariantSizes = { half: 0.5, quarter: 0.25 } as const;
export type AssetVariantSize = keyof typeof assetVariantSizes;

const rasterTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
/** Variants are small; one is roughly half or a quarter of the original's width. */
const webpQuality = 86;

export function parseAssetVariantSize(value: string | null): AssetVariantSize | null {
  return value === "half" || value === "quarter" ? value : null;
}

export function canMakeAssetVariant(contentType: string) {
  return rasterTypes.has(contentType);
}

/** A Storage key (48 lowercase hex characters, like the originals) for one size of one asset. */
export function assetVariantKey(objectKey: string, size: AssetVariantSize) {
  return createHash("sha256").update(`variant:v1:${size}:${objectKey}`).digest("hex").slice(0, 48);
}

/** Keys this server instance has already made or found, so it doesn't look them up again. */
const knownVariants = new Set<string>();
/** Variants being made right now, so concurrent requests for the same one share the work. */
const pendingVariants = new Map<string, Promise<void>>();

/** Every size of one original, smallest first (the zoomed-out canvas asks for those first). */
const allSizes = (Object.keys(assetVariantSizes) as AssetVariantSize[]).sort((a, b) => assetVariantSizes[a] - assetVariantSizes[b]);

/** Whether a file is stored, without downloading it when the store can tell (Supabase, local disk). */
async function isStored(key: string) {
  return objectStore.exists ? objectStore.exists(key) : Boolean(await objectStore.get(key));
}

/** Makes the missing sizes of one original from a single download and decode. */
async function makeVariants(objectKey: string, sizes: readonly AssetVariantSize[]) {
  const missing: AssetVariantSize[] = [];
  for (const size of sizes) {
    if (!(await isStored(assetVariantKey(objectKey, size)))) missing.push(size);
  }
  if (!missing.length) return;
  const original = await objectStore.get(objectKey);
  if (!original) throw new Error("The original image is missing.");
  const { default: sharp } = await import("sharp");
  const image = sharp(Buffer.from(original.bytes), { limitInputPixels: 16384 * 16384 });
  const metadata = await image.metadata();
  if (!metadata.width) throw new Error("The original image has no width.");
  for (const size of missing) {
    const variantKey = assetVariantKey(objectKey, size);
    const width = Math.max(1, Math.round(metadata.width * assetVariantSizes[size]));
    const bytes = await image.clone().resize({ width, kernel: "lanczos3" }).webp({ quality: webpQuality, effort: 4 }).toBuffer();
    try {
      await objectStore.put(variantKey, new Uint8Array(bytes), "image/webp");
    } catch (error) {
      // Another instance stored it first; that copy is just as good.
      if (!(await isStored(variantKey))) throw error;
    }
  }
}

/** Shares the work when several requests (or the upload warm-up) want the same original at once. */
function makeVariantsOnce(objectKey: string, sizes: readonly AssetVariantSize[]) {
  const id = `${objectKey}:${sizes.join(",")}`;
  let pending = pendingVariants.get(id);
  if (!pending) {
    pending = makeVariants(objectKey, sizes).finally(() => pendingVariants.delete(id));
    pendingVariants.set(id, pending);
  }
  return pending;
}

/** Makes sure the variant exists in Storage and returns its key. Throws if it can't be made. */
export async function ensureAssetVariant(objectKey: string, size: AssetVariantSize) {
  const variantKey = assetVariantKey(objectKey, size);
  if (knownVariants.has(variantKey)) return variantKey;
  await makeVariantsOnce(objectKey, [size]);
  knownVariants.add(variantKey);
  return variantKey;
}

/** The variant keys of these originals, for deleting them with the originals. */
export function assetVariantKeysFor(objectKeys: readonly string[]) {
  return objectKeys.flatMap((objectKey) => allSizes.map((size) => assetVariantKey(objectKey, size)));
}

/**
 * Makes every size of these originals, a few at a time, stopping once the time budget is spent
 * (whatever is left is made on first view, as before). Never throws; returns what it did.
 */
export async function makeAssetVariants(objectKeys: readonly string[], options: { budgetMs?: number; concurrency?: number; now?: () => number } = {}) {
  const now = options.now ?? Date.now;
  const deadline = now() + (options.budgetMs ?? 120_000);
  const queue = [...new Set(objectKeys)];
  let made = 0;
  let failed = 0;
  const worker = async () => {
    while (queue.length && now() < deadline) {
      const objectKey = queue.shift()!;
      try {
        await makeVariantsOnce(objectKey, allSizes);
        for (const size of allSizes) knownVariants.add(assetVariantKey(objectKey, size));
        made += 1;
      } catch (error) {
        failed += 1;
        console.warn("[assets] Could not make smaller copies at upload:", error instanceof Error ? error.message : error);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, options.concurrency ?? 2) }, worker));
  return { made, failed, skipped: queue.length };
}

/**
 * After a version is saved: makes the smaller copies of its new screen images once the response has
 * been sent (after() keeps the function alive for it on Vercel), so nobody waits for them.
 */
export function makeAssetVariantsLater(objectKeys: readonly string[]) {
  if (!objectKeys.length) return;
  const run = async () => {
    const result = await makeAssetVariants(objectKeys);
    if (result.failed || result.skipped) {
      console.warn(`[assets] Smaller copies at upload: ${result.made} made, ${result.failed} failed, ${result.skipped} left for first view.`);
    }
  };
  try {
    after(run);
  } catch {
    // Outside a request (scripts, tests): the copies are made on first view instead.
  }
}
