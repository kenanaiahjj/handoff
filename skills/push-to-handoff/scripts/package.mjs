/** Builds the snapshot ZIP that Handoff imports (docs/snapshot-package.md). No browser needed here. */
import { createHash } from "node:crypto";
import { crc32, deflateRawSync } from "node:zlib";

export const MAX_PACKAGE_BYTES = 100_000_000;
const screenGap = 120;
// Leaves room for the group's name above its row when the canvas is zoomed far out.
const groupGap = 560;
const sectionPadding = 80;

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Same bytes as the snapshot contract's hashSnapshotPayload: JSON with sorted keys. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Groups become rows, in the order they first appear; screens run left to right. */
export function layoutScreens(screens) {
  const groups = [...new Set(screens.map((screen) => screen.group))];
  const positions = new Map();
  const sections = [];
  let y = 0;
  for (const group of groups) {
    const members = screens.filter((screen) => screen.group === group);
    let x = 0;
    for (const screen of members) {
      positions.set(screen.id, { x, y });
      x += screen.width + screenGap;
    }
    const rowHeight = Math.max(...members.map((screen) => screen.height));
    if (group) {
      sections.push({
        sourceSectionId: `group:${group}`, sourcePageId: null, name: group, fill: null, frameIds: members.map((screen) => screen.id),
        x: -sectionPadding, y: y - sectionPadding, width: x - screenGap + 2 * sectionPadding, height: rowHeight + 2 * sectionPadding,
      });
    }
    y += rowHeight + groupGap;
  }
  const boxes = [...screens.map((screen) => ({ ...positions.get(screen.id), width: screen.width, height: screen.height })), ...sections];
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const canvas = { x: left, y: top, width: Math.max(...boxes.map((box) => box.x + box.width)) - left, height: Math.max(...boxes.map((box) => box.y + box.height)) - top };
  return { positions, sections, canvas };
}

function bounds(box, source) {
  const value = (key) => ({ value: box[key], unit: "px", provenance: "source", sourceProperty: `${source}.${key}` });
  return { x: value("x"), y: value("y"), width: value("width"), height: value("height") };
}

export function zip(files) {
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const { name, bytes, compress } of files) {
    const nameBytes = Buffer.from(name, "utf8");
    const body = compress ? deflateRawSync(bytes) : bytes;
    const fields = Buffer.alloc(26);
    fields.writeUInt16LE(20, 0);
    fields.writeUInt16LE(0x0800, 2);
    fields.writeUInt16LE(compress ? 8 : 0, 4);
    fields.writeUInt16LE(0x21, 8);
    fields.writeUInt32LE(crc32(bytes), 10);
    fields.writeUInt32LE(body.length, 14);
    fields.writeUInt32LE(bytes.length, 18);
    fields.writeUInt16LE(nameBytes.length, 22);
    const local = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), fields, nameBytes]);
    const central = Buffer.alloc(46);
    central.write("PK\x01\x02", 0, "latin1");
    central.writeUInt16LE(20, 4);
    fields.copy(central, 6);
    central.writeUInt32LE(offset, 42);
    parts.push(local, body);
    directory.push(central, nameBytes);
    offset += local.length + body.length;
  }
  const directoryBytes = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", 0, "latin1");
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directoryBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directoryBytes, end]);
}

/**
 * `screens`: [{ id, name, group, path, width, height, png, pixelWidth, pixelHeight, nodes }].
 * `overview`: { png, width, height }, drawn from the same layoutScreens result.
 */
export function buildPackage({ app, screens, overview, layout, revision = null, capturedAt = new Date().toISOString(), renderer = null }) {
  const image = (key, fileName, bytes, width, height) => ({ key, fileName, contentType: "image/png", sizeBytes: bytes.length, sha256: sha256(bytes), width, height });
  const assets = [image("overview", "overview.png", overview.png, overview.width, overview.height)];
  const files = [{ name: "overview.png", bytes: overview.png }];
  const frames = screens.map((screen, index) => {
    const key = `frame-${String(index + 1).padStart(3, "0")}-${screen.id.replace(/[^a-z0-9_-]+/gi, "-").slice(0, 64)}`;
    const fileName = `frames/${key}.png`;
    assets.push(image(key, fileName, screen.png, screen.pixelWidth, screen.pixelHeight));
    files.push({ name: fileName, bytes: screen.png });
    return {
      sourceFrameId: screen.id, sourcePageId: null, name: screen.name,
      bounds: bounds({ ...layout.positions.get(screen.id), width: screen.width, height: screen.height }, "screen"),
      renderAssetKey: key, nodes: screen.nodes,
    };
  });
  const payload = {
    schemaVersion: 1, source: "bundle",
    sourceFileId: `codebase:${app.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "app"}`,
    sourceRevisionId: revision, sourceFileName: app, capturedAt, overviewAssetKey: "overview",
    canvasBounds: bounds(layout.canvas, "canvas"), frames, assets,
    sourceMetadata: {
      sourceTool: "codebase", renderer, revision, screenCount: screens.length, sections: layout.sections,
      screenPaths: Object.fromEntries(screens.map((screen) => [screen.id, screen.path])),
    },
  };
  const snapshot = { ...payload, contentHash: sha256(Buffer.from(canonicalJson(payload), "utf8")) };
  const manifest = { schemaVersion: 1, source: "bundle", snapshotFile: "snapshot.json", adapter: "push-to-handoff", adapterVersion: "0.1.0" };
  const json = (name, value) => ({ name, bytes: Buffer.from(JSON.stringify(value), "utf8"), compress: true });
  const all = [json("manifest.json", manifest), json("snapshot.json", snapshot), ...files];
  // Handoff counts the files unpacked.
  const expanded = all.reduce((sum, file) => sum + file.bytes.length, 0);
  if (expanded > MAX_PACKAGE_BYTES) {
    const megabytes = (list) => Math.round(list.reduce((sum, file) => sum + file.bytes.length, 0) / 1e6);
    const images = megabytes(files);
    throw new Error(`The screens come to ${Math.round(expanded / 1e6)} MB (images ${images}, layers ${Math.round(expanded / 1e6) - images}) and Handoff takes up to 100 MB. Use a smaller "scale" in screens.json (1.5 or 1), or split the app into two handoffs.`);
  }
  return zip(all);
}
