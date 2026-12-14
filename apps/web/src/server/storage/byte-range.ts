/**
 * Parses a single-range `Range: bytes=…` header against a body of `size` bytes.
 * Returns null when there's no usable header (send the whole body), "unsatisfiable" for a range
 * outside the body (416), or the inclusive start and end to send (206).
 */
export function parseByteRange(header: string | null, size: number): { start: number; end: number } | "unsatisfiable" | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  // Multiple ranges and other units fall back to the whole body, which HTTP allows.
  if (!match || (!match[1] && !match[2])) return null;
  if (size === 0) return "unsatisfiable";
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (suffix === 0) return "unsatisfiable";
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (start >= size || end < start) return "unsatisfiable";
  return { start, end };
}
