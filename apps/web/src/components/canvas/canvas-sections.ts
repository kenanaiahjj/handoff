import { captureSectionRecords, sectionAncestorIds } from "@asbir/snapshot-contract";

/** A captured Figma section, placed in the overview's own coordinates (like keepRects). */
export type CanvasSection = {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** CSS colour of the section's fill, or null to draw it as a plain outline. */
  fill: string | null;
  /** The version's screens in this section (screens in sections nested in it too). */
  frameIds: string[];
  /** The section this one sits in, for a nested section (versions captured before nesting leave it out). */
  parentSectionId?: string;
};

/**
 * Sections to draw under a version's screens. Only sections that still hold one of the version's
 * screens are drawn, at their Figma position plus their page's offset on the canvas. Outer
 * sections come before the sections nested in them, so nested ones draw on top.
 */
export function canvasSectionsFromMetadata(input: {
  sourceMetadata: Record<string, unknown>;
  frameIds: ReadonlySet<string>;
  pageOffsets: ReadonlyMap<string, { offsetX: number; offsetY: number }>;
  origin: { x: number; y: number };
}): CanvasSection[] {
  const records = captureSectionRecords(input.sourceMetadata);
  const parentOf = new Map(records.map((section) => [section.sourceSectionId, section.parentSectionId] as const));
  const depthOf = new Map(records.map((section) => [section.sourceSectionId, sectionAncestorIds(section.sourceSectionId, parentOf).length] as const));
  return [...records]
    .sort((a, b) => (depthOf.get(a.sourceSectionId) ?? 0) - (depthOf.get(b.sourceSectionId) ?? 0))
    .flatMap((section) => {
      if (section.width <= 0 || section.height <= 0) return [];
      if (!section.frameIds.some((id) => input.frameIds.has(id))) return [];
      const offset = section.sourcePageId ? input.pageOffsets.get(section.sourcePageId) : undefined;
      return [{
        id: section.sourceSectionId,
        name: section.name,
        x: section.x + (offset?.offsetX ?? 0) - input.origin.x,
        y: section.y + (offset?.offsetY ?? 0) - input.origin.y,
        width: section.width,
        height: section.height,
        fill: section.fill,
        frameIds: section.frameIds.filter((id) => input.frameIds.has(id)),
        ...(section.parentSectionId ? { parentSectionId: section.parentSectionId } : {}),
      }];
    });
}

/** A folder in the screen list: a section, with its screens and nested folders in list order. */
export type ScreenListFolder<T> = {
  section: CanvasSection;
  /** Screens and nested folders directly in this folder, in the order their first screen appears. */
  items: Array<ScreenListItem<T>>;
  /** Every screen in this folder and the folders nested in it, in list order. */
  frames: T[];
};

export type ScreenListItem<T> = { kind: "folder"; folder: ScreenListFolder<T> } | { kind: "screen"; frame: T };

/**
 * The screen list as folders. Folders nest by the sections' parentSectionId (as in Figma), and a
 * screen sits once, in the innermost section that holds it. Versions captured before nesting have
 * no parentSectionId, so their folders stay flat and a screen goes in the smallest section.
 * Folders come in the order their first screen appears; screens outside every section come last.
 */
export function screenListTree<T extends { id: string }>(sections: readonly CanvasSection[], frames: readonly T[]) {
  const byId = new Map(sections.map((section) => [section.id, section] as const));
  const parentOf = new Map(sections.map((section) => [section.id, section.parentSectionId && byId.has(section.parentSectionId) ? section.parentSectionId : undefined] as const));
  /** Outermost first. */
  const chainOf = new Map(sections.map((section) => [section.id, [...sectionAncestorIds(section.id, parentOf)].reverse().concat(section.id)] as const));
  const folderOfScreen = new Map<string, CanvasSection>();
  for (const section of sections) {
    const depth = chainOf.get(section.id)!.length;
    for (const frameId of section.frameIds) {
      const current = folderOfScreen.get(frameId);
      const currentDepth = current ? chainOf.get(current.id)!.length : -1;
      if (!current || depth > currentDepth || (depth === currentDepth && section.width * section.height < current.width * current.height)) {
        folderOfScreen.set(frameId, section);
      }
    }
  }
  const folders = new Map<string, ScreenListFolder<T>>();
  const items: Array<ScreenListItem<T>> = [];
  const loose: T[] = [];
  for (const frame of frames) {
    const section = folderOfScreen.get(frame.id);
    if (!section) {
      loose.push(frame);
      continue;
    }
    let siblings = items;
    let folder: ScreenListFolder<T> | undefined;
    for (const id of chainOf.get(section.id)!) {
      folder = folders.get(id);
      if (!folder) {
        folder = { section: byId.get(id)!, items: [], frames: [] };
        folders.set(id, folder);
        siblings.push({ kind: "folder", folder });
      }
      folder.frames.push(frame);
      siblings = folder.items;
    }
    siblings.push({ kind: "screen", frame });
  }
  return {
    /** Top-level folders (screens outside sections are in `loose`). */
    items,
    loose,
    /** Every folder shown, by section ID. */
    folders,
    /** The folders a screen sits in, outermost first (empty outside sections). */
    foldersOfScreen(frameId: string): string[] {
      const section = folderOfScreen.get(frameId);
      return section ? chainOf.get(section.id)! : [];
    },
  };
}
