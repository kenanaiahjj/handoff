import assert from "node:assert/strict";
import test from "node:test";
import { hashSnapshotPayload } from "../../../packages/snapshot-contract/src/hash.ts";
import { importSnapshotPackage } from "../../../apps/web/src/server/services/import-snapshot.ts";
import { readConfig } from "../scripts/config.mjs";
import { buildPackage, canonicalJson, layoutScreens, sha256 } from "../scripts/package.mjs";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const screen = (id, group, height = 100) => ({ id, name: `Screen ${id}`, group, path: `/${id}`, width: 200, height, png, pixelWidth: 1, pixelHeight: 1, nodes: [] });

test("the package is one Handoff's own importer accepts, hash included", async () => {
  const screens = [screen("home", "Main"), screen("auth/sign-in", "Auth")];
  const layout = layoutScreens(screens);
  const zip = buildPackage({ app: "Café — Demo", screens, overview: { png, width: 1, height: 1 }, layout, revision: "abc123" });
  const { snapshot, assets } = await importSnapshotPackage(new Uint8Array(zip));
  assert.deepEqual(snapshot.frames.map((frame) => frame.sourceFrameId), ["home", "auth/sign-in"]);
  assert.equal(snapshot.sourceMetadata.sourceTool, "codebase");
  assert.equal(snapshot.sourceRevisionId, "abc123");
  assert.equal(assets.length, 3);
});

test("canonical JSON hashes like the snapshot contract", async () => {
  const payload = { b: [1, 0.1, -0, null, true], a: { z: "é\u2028\"\\", y: undefined, x: 1e21 } };
  assert.equal(sha256(Buffer.from(canonicalJson(payload))), await hashSnapshotPayload(payload));
});

test("groups are laid out as rows that don't overlap", () => {
  const { positions, sections, canvas } = layoutScreens([screen("a", "One", 300), screen("b", "Two"), screen("c", "One")]);
  assert.deepEqual(positions.get("c"), { x: 320, y: 0 });
  assert.equal(sections.length, 2);
  assert.ok(sections[0].y + sections[0].height <= sections[1].y);
  assert.ok(canvas.x === sections[0].x && canvas.y === sections[0].y);
});

test("a config with mistakes lists all of them", () => {
  assert.throws(() => readConfig({ app: "A", baseUrl: "http://localhost:1", screens: [
    { id: "home", name: "Home", path: "/" },
    { id: "home", name: "Home", path: "https://example.com/" },
    { id: "x", name: "X", path: "//example.com/", actions: [{ tap: "a" }] },
  ] }), (error) => ["has this id", "is named", "stay on the app", "exactly one of"].every((part) => error.message.includes(part)));
});

test("presets are shared settings a screen can add to", () => {
  const { screens } = readConfig({ app: "A", baseUrl: "http://localhost:1", presets: { phone: { mobile: true, viewport: { width: 390, height: 844 } }, member: { localStorage: { user: "1", theme: "a" } } },
    screens: [{ id: "home", name: "Home", path: "/", use: ["phone", "member"], localStorage: { theme: "b" } }] });
  assert.equal(screens[0].viewport.width, 390);
  assert.deepEqual(screens[0].localStorage, { user: "1", theme: "b" });
  assert.throws(() => readConfig({ app: "A", baseUrl: "http://localhost:1", screens: [{ id: "x", name: "X", path: "/", use: "gone" }] }), /no preset "gone"/);
});
