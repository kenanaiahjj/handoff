import { createClient } from "@supabase/supabase-js";
import { objectStore } from "./supabase-object-store";

function isLocalDevelopment() {
  return process.env.NODE_ENV === "development" && process.env.ASBIR_LOCAL_DEV_MODE === "1";
}

export function storageBucket() {
  return process.env.SUPABASE_STORAGE_BUCKET?.trim() || "handoff-assets";
}

function storageClient() {
  const url = process.env.SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceRoleKey) throw new Error("Supabase Storage is not configured.");
  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { headers: { "X-Client-Info": "asbir-handoff-server" } },
  });
}

/** A stored object's size and content type without downloading it; null when it isn't there. */
export async function getStorageObjectInfo(objectKey: string) {
  if (isLocalDevelopment()) {
    const stored = await objectStore.get(objectKey);
    return stored ? { size: stored.bytes.byteLength, contentType: stored.contentType } : null;
  }

  const { data, error } = await storageClient().storage.from(storageBucket()).info(objectKey);
  if (error) {
    const status = "statusCode" in error ? Number(error.statusCode) : Number.NaN;
    if (status === 404 || /not found/i.test(error.message)) return null;
    throw error;
  }
  const size = Number(data.size);
  if (!Number.isSafeInteger(size) || typeof data.contentType !== "string") {
    throw new Error("Supabase Storage returned invalid object metadata.");
  }
  return { size, contentType: data.contentType };
}

/**
 * The first `length` bytes of a stored object, read with a Range request on a short-lived signed URL
 * so a 100 MB recording isn't downloaded to check its header. Null when the object isn't there.
 */
export async function readStorageObjectHead(objectKey: string, length = 32) {
  if (isLocalDevelopment()) {
    const stored = await objectStore.get(objectKey);
    return stored ? stored.bytes.slice(0, length) : null;
  }
  const url = await objectStore.createSignedDownloadUrl(objectKey, { expiresIn: 60 });
  const response = await fetch(url, { headers: { Range: `bytes=0-${length - 1}` }, cache: "no-store" });
  if (response.status === 404 || response.status === 400) return null;
  if (!response.ok || !response.body) throw new Error(`Storage returned HTTP ${response.status} reading the file header.`);
  const reader = response.body.getReader();
  const head = new Uint8Array(length);
  let filled = 0;
  try {
    while (filled < length) {
      const { done, value } = await reader.read();
      if (done) break;
      const take = Math.min(value.byteLength, length - filled);
      head.set(value.subarray(0, take), filled);
      filled += take;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return head.slice(0, filled);
}
