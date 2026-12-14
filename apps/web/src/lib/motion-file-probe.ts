/**
 * Reads what the browser can't tell us about a recording, straight from its bytes: a GIF's total
 * frame time, and which codecs an MP4 or MOV holds (Safari plays HEVC, Chrome doesn't, so an HEVC
 * file passing the browser's own check on a Mac still has to be caught).
 */

/** Total display time of a GIF in milliseconds, from its frame delays; null when it can't be read. */
export function gifDurationMs(bytes: Uint8Array) {
  if (bytes.length < 13 || String.fromCharCode(...bytes.subarray(0, 4)) !== "GIF8") return null;
  let offset = 13;
  const packed = bytes[10];
  if (packed & 0x80) offset += 3 * 2 ** ((packed & 0x07) + 1);
  let total = 0;
  const skipSubBlocks = () => {
    while (offset < bytes.length) {
      const size = bytes[offset];
      offset += 1;
      if (size === 0) return true;
      offset += size;
    }
    return false;
  };
  while (offset < bytes.length) {
    const marker = bytes[offset];
    if (marker === 0x3b) return total;
    if (marker === 0x21) {
      const label = bytes[offset + 1];
      if (label === 0xf9 && bytes[offset + 2] === 4) {
        // Delay in hundredths of a second; browsers treat 0 or 1 as 10 (100 ms).
        const delay = bytes[offset + 4] | (bytes[offset + 5] << 8);
        total += (delay <= 1 ? 10 : delay) * 10;
      }
      offset += 2;
      if (!skipSubBlocks()) return null;
    } else if (marker === 0x2c) {
      const localPacked = bytes[offset + 9];
      offset += 10;
      if (localPacked & 0x80) offset += 3 * 2 ** ((localPacked & 0x07) + 1);
      offset += 1; // LZW minimum code size
      if (!skipSubBlocks()) return null;
    } else {
      return null;
    }
  }
  return null;
}

const containers = new Set(["moov", "trak", "mdia", "minf", "stbl"]);

/** The sample entry types (codec four-character codes) of every track in an MP4 or MOV. */
export function mp4SampleEntryTypes(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const found: string[] = [];
  const fourcc = (at: number) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
  const walk = (start: number, end: number, depth: number) => {
    let offset = start;
    while (offset + 8 <= end && depth < 8) {
      let size = view.getUint32(offset);
      const type = fourcc(offset + 4);
      let header = 8;
      if (size === 1) {
        if (offset + 16 > end) return;
        const high = view.getUint32(offset + 8);
        size = high * 2 ** 32 + view.getUint32(offset + 12);
        header = 16;
      } else if (size === 0) {
        size = end - offset;
      }
      if (size < header) return;
      const boxEnd = Math.min(end, offset + size);
      if (containers.has(type)) {
        walk(offset + header, boxEnd, depth + 1);
      } else if (type === "stsd" && offset + header + 8 <= boxEnd) {
        const count = view.getUint32(offset + header + 4);
        let entry = offset + header + 8;
        for (let index = 0; index < count && entry + 8 <= boxEnd; index += 1) {
          const entrySize = view.getUint32(entry);
          found.push(fourcc(entry + 4));
          if (entrySize < 8) break;
          entry += entrySize;
        }
      }
      offset += size;
    }
  };
  walk(0, bytes.length, 0);
  return found;
}

const hevcTypes = new Set(["hvc1", "hev1", "dvh1", "dvhe"]);

export function hasHevcTrack(bytes: Uint8Array) {
  return mp4SampleEntryTypes(bytes).some((type) => hevcTypes.has(type));
}
