"use client";

import {
  MOTION_MAX_BYTES,
  MOTION_MAX_DURATION_MS,
  MOTION_POSTER_MAX_BYTES,
  motionContentTypeForFileName,
  type MotionContentType,
} from "@/src/lib/motion-clip-files";
import { gifDurationMs, hasHevcTrack } from "@/src/lib/motion-file-probe";

export type CheckedMotionFile = {
  file: File;
  contentType: MotionContentType;
  sizeBytes: number;
  durationMs: number;
  width: number;
  height: number;
  sha256: string;
  /** A WebP frame from about 0.5 s in; null for GIFs (the GIF is its own preview) or when the browser can't make one. */
  poster: Blob | null;
  /** For showing the file in the dialog; revoke when done. */
  previewUrl: string;
};

export const unplayableVideoMessage = "This video won’t play in browsers. Export it as H.264 MP4.";

export class MotionFileError extends Error {}

const posterMaxWidth = 1280;

function hex(buffer: ArrayBuffer) {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function waitFor(target: HTMLMediaElement, event: string, timeoutMs: number) {
  return new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => done(new MotionFileError(unplayableVideoMessage)), timeoutMs);
    const onEvent = () => done();
    const onError = () => done(new MotionFileError(unplayableVideoMessage));
    function done(error?: Error) {
      window.clearTimeout(timer);
      target.removeEventListener(event, onEvent);
      target.removeEventListener("error", onError);
      if (error) reject(error);
      else resolve();
    }
    target.addEventListener(event, onEvent, { once: true });
    target.addEventListener("error", onError, { once: true });
  });
}

/** Some WebM files report an infinite duration until the browser has seeked to the end once. */
async function readDuration(video: HTMLVideoElement) {
  if (Number.isFinite(video.duration)) return video.duration;
  video.currentTime = Number.MAX_SAFE_INTEGER;
  await waitFor(video, "seeked", 10_000).catch(() => undefined);
  const duration = video.duration;
  video.currentTime = 0;
  return Number.isFinite(duration) ? duration : 0;
}

async function grabPoster(video: HTMLVideoElement, durationSeconds: number) {
  try {
    video.currentTime = Math.min(0.5, Math.max(0, durationSeconds / 2));
    await waitFor(video, "seeked", 10_000);
    const scale = Math.min(1, posterMaxWidth / video.videoWidth);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.8));
    // Browsers that can't encode WebP hand back a PNG; skip the poster rather than mislabel it.
    if (!blob || blob.type !== "image/webp" || blob.size > MOTION_POSTER_MAX_BYTES) return null;
    return blob;
  } catch {
    return null;
  }
}

function imageSize(url: string) {
  return new Promise<{ width: number; height: number }>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => reject(new MotionFileError("This GIF couldn’t be read."));
    image.src = url;
  });
}

/**
 * Checks a recording in the browser before anything is uploaded: type, size, that it actually plays
 * here (HEVC MOVs from iPhones and QuickTime don't in Chrome), length, and reads its size, a poster
 * frame and its SHA-256. Throws MotionFileError with a message to show.
 */
export async function checkMotionFile(file: File): Promise<CheckedMotionFile> {
  const contentType = motionContentTypeForFileName(file.name);
  if (!contentType) throw new MotionFileError("Upload an MP4, WebM, MOV or GIF.");
  if (file.size > MOTION_MAX_BYTES) throw new MotionFileError("This recording is larger than 100 MB.");
  if (file.size === 0) throw new MotionFileError("This file is empty.");

  const bytes = new Uint8Array(await file.arrayBuffer());
  const sha256Promise = crypto.subtle.digest("SHA-256", bytes).then(hex);
  const previewUrl = URL.createObjectURL(file);

  try {
    if (contentType === "image/gif") {
      const { width, height } = await imageSize(previewUrl);
      const durationMs = gifDurationMs(bytes) ?? 0;
      if (durationMs > MOTION_MAX_DURATION_MS) throw new MotionFileError("Keep recordings to 2 minutes or less.");
      return { file, contentType, sizeBytes: file.size, durationMs, width, height, sha256: await sha256Promise, poster: null, previewUrl };
    }

    if ((contentType === "video/mp4" || contentType === "video/quicktime") && hasHevcTrack(bytes)) {
      throw new MotionFileError(unplayableVideoMessage);
    }
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.src = previewUrl;
    await waitFor(video, "loadeddata", 20_000);
    if (!video.videoWidth || !video.videoHeight) throw new MotionFileError(unplayableVideoMessage);
    const durationSeconds = await readDuration(video);
    const durationMs = Math.round(durationSeconds * 1000);
    if (durationMs > MOTION_MAX_DURATION_MS) throw new MotionFileError("Keep recordings to 2 minutes or less.");
    const poster = await grabPoster(video, durationSeconds);
    const result = {
      file,
      contentType,
      sizeBytes: file.size,
      durationMs,
      width: video.videoWidth,
      height: video.videoHeight,
      sha256: await sha256Promise,
      poster,
      previewUrl,
    };
    video.removeAttribute("src");
    video.load();
    return result;
  } catch (error) {
    URL.revokeObjectURL(previewUrl);
    throw error instanceof MotionFileError ? error : new MotionFileError(unplayableVideoMessage);
  }
}
