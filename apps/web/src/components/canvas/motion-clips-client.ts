"use client";

import { uploadToSignedStorage, type SignedStorageUpload } from "@/src/components/storage-upload";
import type { CheckedMotionFile } from "./motion-file-check";

/** A clip as the canvas gets it (see MotionClipView on the server). */
export type MotionClip = {
  id: string;
  screenId: string;
  nodeId: string | null;
  title: string;
  note: string;
  prototypeUrl: string | null;
  contentType: string | null;
  sizeBytes: number | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  addedInVersionId: string;
  addedInVersionLabel: string | null;
  createdByName: string | null;
  createdAt: string;
  videoUrl: string | null;
  posterUrl: string | null;
};

export type MotionDraft = {
  screenId: string;
  nodeId: string | null;
  title: string;
  note: string;
  prototypeUrl: string;
  replaceClipId: string | null;
};

type UploadIntent = {
  clipId: string;
  storageUrl: string;
  bucket: string;
  uploadProtocol?: "tus" | "direct";
  video: { path: string; token: string; contentType: string };
  poster: { path: string; token: string; contentType: string } | null;
};

async function send<T>(url: string, init: RequestInit, fallback: string): Promise<T> {
  const response = await fetch(url, { ...init, headers: { "content-type": "application/json", ...init.headers } });
  const payload = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(payload.error ?? fallback);
  return payload;
}

/** Uploads a checked recording (and its poster) straight to Storage, then finishes it. Returns the latest version's clips. */
export async function addMotionRecording(input: {
  handoffBase: string;
  versionId: string;
  draft: MotionDraft;
  checked: CheckedMotionFile;
  onProgress: (ratio: number) => void;
  onStarted?: (clipId: string) => void;
}) {
  const { draft, checked } = input;
  const intent = await send<UploadIntent>(`${input.handoffBase}/motion/uploads`, {
    method: "POST",
    body: JSON.stringify({
      versionId: input.versionId,
      screenId: draft.screenId,
      nodeId: draft.nodeId,
      fileName: checked.file.name,
      contentType: checked.contentType,
      sizeBytes: checked.sizeBytes,
      sha256: checked.sha256,
      durationMs: checked.durationMs,
      width: checked.width,
      height: checked.height,
      posterSizeBytes: checked.poster?.size ?? null,
      title: draft.title,
      note: draft.note,
      prototypeUrl: draft.prototypeUrl.trim() || null,
    }),
  }, "The recording couldn’t be added.");
  input.onStarted?.(intent.clipId);
  const target = (part: { path: string; token: string; contentType: string }): SignedStorageUpload => ({
    storageUrl: intent.storageUrl,
    bucket: intent.bucket,
    uploadProtocol: intent.uploadProtocol,
    ...part,
  });
  const posterShare = intent.poster && checked.poster ? checked.poster.size / (checked.poster.size + checked.sizeBytes) : 0;
  if (intent.poster && checked.poster) {
    // The poster is optional: if it fails, the clip still works without a preview.
    await uploadToSignedStorage(checked.poster, target(intent.poster), (ratio) => input.onProgress(ratio * posterShare)).catch(() => undefined);
  }
  await uploadToSignedStorage(checked.file, target(intent.video), (ratio) => input.onProgress(posterShare + ratio * (1 - posterShare)));
  const finished = await send<{ clips: MotionClip[] }>(`${input.handoffBase}/motion/uploads/${encodeURIComponent(intent.clipId)}/finalize`, {
    method: "POST",
    body: JSON.stringify({ replaceClipId: draft.replaceClipId }),
  }, "The recording couldn’t be finished.");
  return finished.clips;
}

export async function addMotionLink(input: { handoffBase: string; versionId: string; draft: MotionDraft }) {
  const { draft } = input;
  const created = await send<{ clips: MotionClip[] }>(`${input.handoffBase}/motion`, {
    method: "POST",
    body: JSON.stringify({
      versionId: input.versionId,
      screenId: draft.screenId,
      nodeId: draft.nodeId,
      title: draft.title,
      note: draft.note,
      prototypeUrl: draft.prototypeUrl,
      replaceClipId: draft.replaceClipId,
    }),
  }, "The link couldn’t be added.");
  return created.clips;
}

export async function updateMotionClip(input: { handoffBase: string; versionId: string; clipId: string; title: string; note: string; prototypeUrl: string | null }) {
  const updated = await send<{ clips: MotionClip[] }>(`${input.handoffBase}/motion/${encodeURIComponent(input.clipId)}`, {
    method: "PATCH",
    body: JSON.stringify({ versionId: input.versionId, title: input.title, note: input.note, prototypeUrl: input.prototypeUrl }),
  }, "The clip couldn’t be saved.");
  return updated.clips;
}

export async function removeMotionClip(input: { handoffBase: string; versionId: string; clipId: string }) {
  const removed = await send<{ clips: MotionClip[] }>(
    `${input.handoffBase}/motion/${encodeURIComponent(input.clipId)}?versionId=${encodeURIComponent(input.versionId)}`,
    { method: "DELETE" },
    "The clip couldn’t be removed.",
  );
  return removed.clips;
}

/** Cancels an upload that hasn't finished (best effort; expired uploads are cleaned up anyway). */
export function cancelMotionUpload(input: { handoffBase: string; versionId: string; clipId: string }) {
  void fetch(`${input.handoffBase}/motion/${encodeURIComponent(input.clipId)}?versionId=${encodeURIComponent(input.versionId)}`, { method: "DELETE" }).catch(() => undefined);
}

/** True when the person asked for less motion: the OS setting, or the app's own preference on <html>. */
export function prefersReducedMotion() {
  if (typeof window === "undefined") return true;
  if (document.documentElement.dataset.motion === "reduce") return true;
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}
