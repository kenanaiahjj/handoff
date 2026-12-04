import { isUuid, slugify } from "./route-slugs.ts";

/**
 * Readable review addresses: `/review/passenger-details-k7Qm2xPa9zTb`. The name part is only for
 * people; the code after the last dash finds the handoff, so renaming never breaks a link. Links made
 * before codes (`/review/<review_share_id>`) still open and redirect to the readable address.
 */

const codeAlphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const codeLength = 12;
const codePattern = /^[A-Za-z0-9]{12}$/;

/** A new random link code: 12 letters and digits, about 71 bits, so links can't be guessed. */
export function newReviewLinkCode() {
  const bytes = new Uint8Array(codeLength * 2);
  let code = "";
  while (code.length < codeLength) {
    crypto.getRandomValues(bytes);
    // 248 is the largest multiple of 62 below 256: skipping bytes above it keeps every letter equally likely.
    for (const byte of bytes) if (byte < 248 && code.length < codeLength) code += codeAlphabet[byte % 62];
  }
  return code;
}

type ReviewLinkTarget = { name: string; reviewLinkCode?: string | null; reviewShareId: string };

/** The address of a handoff's review canvas. Without a code (not migrated yet) it uses the share id. */
export function reviewPath(handoff: ReviewLinkTarget) {
  if (!handoff.reviewLinkCode) return `/review/${encodeURIComponent(handoff.reviewShareId)}`;
  const name = slugify(handoff.name);
  return `/review/${name ? `${name}-` : ""}${handoff.reviewLinkCode}`;
}

/**
 * What a `/review/<segment>` address names: the link code after the last dash (null for an old
 * share-id link, whose UUID also ends in 12 characters), and the whole segment as a share id, which
 * older links use. Look the code up first, then the share id.
 */
export function parseReviewSegment(segment: string): { code: string | null; shareId: string } {
  let decoded = segment;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    // Keep the raw segment.
  }
  const code = decoded.slice(decoded.lastIndexOf("-") + 1);
  return { code: !isUuid(decoded) && codePattern.test(code) ? code : null, shareId: decoded };
}
