import { canvasImageVariantSrc, type CanvasImageSize } from "./canvas-screen-culling";

/** Must match CACHE in public/sw.js and deviceCacheName in src/client/device-cache.tsx. */
export const deviceCacheName = "asbir-device-cache-v1";

type PrefetchScreen = { id: string; imageSrc: string; fileName: string };

/**
 * Every image a canvas can draw, in the order to fetch them: each screen's small quarter copy first
 * (so a zoomed-out canvas works on a bad connection soon), then the full-quality originals, screens
 * nearest the start of the list first. Vectors have one file, and duplicates are fetched once.
 */
export function screenPrefetchPlan(screens: readonly PrefetchScreen[], firstIds: readonly string[] = []): string[] {
  const first = new Set(firstIds);
  const ordered = [...screens.filter((screen) => first.has(screen.id)), ...screens.filter((screen) => !first.has(screen.id))];
  const isVector = (screen: PrefetchScreen) => screen.fileName.toLowerCase().endsWith(".svg");
  const urls = [
    ...ordered.filter((screen) => !isVector(screen)).map((screen) => canvasImageVariantSrc(screen, 0.25)),
    ...ordered.map((screen) => canvasImageVariantSrc(screen, 1)),
  ];
  return [...new Set(urls)];
}

// Which image URLs are known to be on this device, so the canvas can draw a stored sharp copy
// instead of asking the network for a smaller one.
const stored = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

function markStored(url: string) {
  if (stored.has(url)) return;
  stored.add(url);
  version += 1;
  for (const listener of listeners) listener();
}

export function subscribeStoredScreens(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function storedScreensVersion() {
  return version;
}

export function isScreenImageStored(url: string) {
  return stored.has(url);
}

/**
 * The size to draw a screen at: the one the zoom needs, or a larger copy already on this device
 * (no network, and sharper). Never a smaller one, so zooming in still sharpens.
 */
export function storedOrNeededSize(screen: { imageSrc: string; fileName: string }, needed: CanvasImageSize, has: (url: string) => boolean = isScreenImageStored): CanvasImageSize {
  if (has(canvasImageVariantSrc(screen, needed))) return needed;
  for (const size of [0.5, 1] as const) {
    if (size > needed && has(canvasImageVariantSrc(screen, size))) return size;
  }
  return needed;
}

/** A slow or data-saving connection: leave the bandwidth to what's on screen. */
function connectionTooSlow() {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return Boolean(connection?.saveData) || /(^|-)2g$/.test(connection?.effectiveType ?? "");
}

async function roomToStore() {
  try {
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    return !quota || usage / quota < 0.8;
  } catch {
    return true;
  }
}

/**
 * Quietly downloads every screen image of a canvas into the device cache, a few at a time, so it
 * keeps working (and stays sharp) when the connection slows down. Images already stored are only
 * looked up. Stops when aborted, on a slow connection, or when the device is short of space.
 */
export async function prefetchScreenImages(urls: readonly string[], { signal, concurrency = 3 }: { signal: AbortSignal; concurrency?: number }) {
  if (typeof window === "undefined" || !("caches" in window)) return;
  let cache: Cache;
  try {
    cache = await caches.open(deviceCacheName);
  } catch {
    return;
  }
  let next = 0;
  let checksSinceRoom = 0;

  async function worker() {
    while (!signal.aborted && next < urls.length) {
      const url = urls[next++];
      try {
        if (await cache.match(url)) {
          markStored(url);
          continue;
        }
        if (connectionTooSlow()) return;
        if (checksSinceRoom++ % 20 === 0 && !(await roomToStore())) return;
        // CORS mode so the image (served from Storage after a redirect) can be read and kept.
        const response = await fetch(url, { mode: "cors", credentials: "same-origin", signal });
        if (!response.ok) continue;
        // The service worker stores what it fetches; without one in control yet, store it here.
        if (!navigator.serviceWorker?.controller) await cache.put(url, response);
        else await response.arrayBuffer();
        markStored(url);
      } catch {
        if (signal.aborted) return;
      }
    }
  }

  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
}
