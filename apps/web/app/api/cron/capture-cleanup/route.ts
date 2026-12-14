import { cleanupCaptureUploads } from "@/src/server/services/capture-cleanup";
import { deleteStaleConnectRequests } from "@/src/server/repositories/figma-plugin-connections";
import { retryPendingStorageDeletes } from "@/src/server/services/storage-delete-queue";
import { cleanupExpiredMotionUploads } from "@/src/server/services/motion-clips";
import { getDatabase } from "@/src/server/db";
import { objectStore } from "@/src/server/storage/supabase-object-store";

export const maxDuration = 300;

/**
 * Daily cleanup (17:00 UTC, 1 AM GMT+8) of Figma capture uploads that will never be saved, unfinished motion clip uploads, and retries of Storage
 * deletes that failed earlier, run by Vercel Cron (see vercel.json). Vercel sends "Authorization: Bearer $CRON_SECRET"; without it the route refuses.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "Not allowed." }, { status: 401 });
  }
  const result = await cleanupCaptureUploads();
  const staleSignIns = await deleteStaleConnectRequests().catch(() => 0);
  const expiredMotionUploads = await cleanupExpiredMotionUploads(getDatabase(), objectStore, new Date().toISOString()).catch(() => 0);
  const storageRetries = await retryPendingStorageDeletes().catch((error) => {
    console.warn("[storage] Retrying queued deletes failed:", error instanceof Error ? error.message : error);
    return null;
  });
  return Response.json({ ...result, staleSignIns, expiredMotionUploads, storageRetries });
}
