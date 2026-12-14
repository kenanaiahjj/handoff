/** Limits and file checks for motion clips, shared by the add dialog and the upload routes. */

export const MOTION_MAX_BYTES = 100_000_000;
export const MOTION_MAX_DURATION_MS = 120_000;
export const MOTION_POSTER_MAX_BYTES = 2_000_000;
export const MOTION_UPLOAD_LIFETIME_MS = 2 * 60 * 60 * 1000;

export const motionContentTypes = ["video/mp4", "video/webm", "video/quicktime", "image/gif"] as const;
export type MotionContentType = (typeof motionContentTypes)[number];

/** What the file input accepts. */
export const motionAccept = ".mp4,.webm,.mov,.gif,video/mp4,video/webm,video/quicktime,image/gif";

/** The content type for a file name, or null when it isn't a supported recording. */
export function motionContentTypeForFileName(fileName: string): MotionContentType | null {
  const extension = fileName.split(".").at(-1)?.toLowerCase();
  switch (extension) {
    case "mp4":
    case "m4v": return "video/mp4";
    case "webm": return "video/webm";
    case "mov": return "video/quicktime";
    case "gif": return "image/gif";
    default: return null;
  }
}

/**
 * Checks a file's first bytes against its declared type: `ftyp` at offset 4 for MP4 and MOV,
 * the EBML header `1A 45 DF A3` for WebM, `GIF8` for GIF. Needs at least 12 bytes.
 */
export function motionMagicBytesMatch(bytes: Uint8Array, contentType: string) {
  const ascii = (start: number, text: string) => [...text].every((char, index) => bytes[start + index] === char.charCodeAt(0));
  switch (contentType) {
    case "video/mp4":
    case "video/quicktime":
      return bytes.length >= 8 && ascii(4, "ftyp");
    case "video/webm":
      return bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
    case "image/gif":
      return bytes.length >= 4 && ascii(0, "GIF8");
    default:
      return false;
  }
}

/** WebP posters start with `RIFF....WEBP`. */
export function webpMagicBytesMatch(bytes: Uint8Array) {
  const ascii = (start: number, text: string) => [...text].every((char, index) => bytes[start + index] === char.charCodeAt(0));
  return bytes.length >= 12 && ascii(0, "RIFF") && ascii(8, "WEBP");
}

/** "12.4 MB", "820 KB". */
export function formatMotionSize(bytes: number) {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(bytes >= 10_000_000 ? 0 : 1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1000))} KB`;
}

/** "0:07", "1:45". */
export function formatMotionDuration(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** A prototype link must be an absolute http(s) URL. Returns the normalized URL or null. */
export function normalizePrototypeUrl(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.toString();
  } catch {
    return null;
  }
}
