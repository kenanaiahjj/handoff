import assert from "node:assert/strict";
import test from "node:test";
import { canvasSectionsFromMetadata, screenListTree } from "./canvas-sections.ts";

test("sections are placed with their page offset in the overview's coordinates", () => {
  const sections = canvasSectionsFromMetadata({
    sourceMetadata: {
      sections: [
        { sourceSectionId: "s1", sourcePageId: "page-2", name: "Onboarding", x: 10, y: 20, width: 300, height: 200, fill: "#FFFFFF", frameIds: ["a"] },
        { sourceSectionId: "s2", sourcePageId: "page-2", name: "Gone", x: 0, y: 0, width: 100, height: 100, fill: null, frameIds: ["removed"] },
      ],
    },
    frameIds: new Set(["a"]),
    pageOffsets: new Map([["page-2", { offsetX: 1000, offsetY: 0 }]]),
    origin: { x: 500, y: -50 },
  });
  assert.deepEqual(sections, [{ id: "s1", name: "Onboarding", x: 510, y: 70, width: 300, height: 200, fill: "#FFFFFF", frameIds: ["a"] }]);
});

test("versions without sections draw none", () => {
  assert.deepEqual(canvasSectionsFromMetadata({ sourceMetadata: {}, frameIds: new Set(), pageOffsets: new Map(), origin: { x: 0, y: 0 } }), []);
});

function canvasSection(id, frameIds, extra = {}) {
  return { id, name: id, x: 0, y: 0, width: 100, height: 100, fill: null, frameIds, ...extra };
}

/** The tree as nested arrays: folders as [name, ...items], screens as their id. */
function outline(items) {
  return items.map((item) => item.kind === "screen" ? item.frame.id : [item.folder.section.id, ...outline(item.folder.items)]);
}

test("nested sections draw after the section around them, and keep their parent", () => {
  const sections = canvasSectionsFromMetadata({
    sourceMetadata: {
      sections: [
        { sourceSectionId: "inner", sourcePageId: null, name: "Inner", x: 10, y: 10, width: 50, height: 50, fill: null, frameIds: ["b"], parentSectionId: "outer" },
        { sourceSectionId: "outer", sourcePageId: null, name: "Outer", x: 0, y: 0, width: 300, height: 200, fill: null, frameIds: ["a", "b"] },
      ],
    },
    frameIds: new Set(["a", "b"]),
    pageOffsets: new Map(),
    origin: { x: 0, y: 0 },
  });
  assert.deepEqual(sections.map((section) => [section.id, section.parentSectionId ?? null]), [["outer", null], ["inner", "outer"]]);
});

test("the screen list nests folders by parent section and lists each screen once, in its innermost section", () => {
  const sections = [
    canvasSection("shop", ["intro", "pay", "receipt", "offline", "help"], { width: 600 }),
    canvasSection("checkout", ["pay", "receipt", "offline"], { parentSectionId: "shop", width: 300 }),
    canvasSection("errors", ["offline"], { parentSectionId: "checkout", width: 50 }),
    canvasSection("other", ["x"]),
  ];
  const frames = ["intro", "pay", "loose", "receipt", "offline", "help", "x"].map((id) => ({ id }));
  const tree = screenListTree(sections, frames);
  assert.deepEqual(outline(tree.items), [
    ["shop", "intro", ["checkout", "pay", "receipt", ["errors", "offline"]], "help"],
    ["other", "x"],
  ]);
  assert.deepEqual(tree.loose.map((frame) => frame.id), ["loose"]);
  assert.deepEqual(tree.folders.get("shop").frames.map((frame) => frame.id), ["intro", "pay", "receipt", "offline", "help"], "a folder counts the screens in its nested folders");
  assert.deepEqual(tree.foldersOfScreen("offline"), ["shop", "checkout", "errors"]);
  assert.deepEqual(tree.foldersOfScreen("loose"), []);

  // Filtered down to one screen: only the folders leading to it show.
  const filtered = screenListTree(sections, [{ id: "offline" }]);
  assert.deepEqual(outline(filtered.items), [["shop", ["checkout", ["errors", "offline"]]]]);
  assert.deepEqual([...filtered.folders.keys()], ["shop", "checkout", "errors"]);
});

test("versions without parentSectionId keep flat folders, a screen in the smallest section", () => {
  const sections = [canvasSection("shop", ["intro", "pay"], { width: 600 }), canvasSection("checkout", ["pay"], { width: 300 })];
  const tree = screenListTree(sections, [{ id: "intro" }, { id: "pay" }]);
  assert.deepEqual(outline(tree.items), [["shop", "intro"], ["checkout", "pay"]]);
});

test("a nested section whose parent isn't shown sits at the top level", () => {
  const tree = screenListTree([canvasSection("checkout", ["pay"], { parentSectionId: "shop" })], [{ id: "pay" }]);
  assert.deepEqual(outline(tree.items), [["checkout", "pay"]]);
});
