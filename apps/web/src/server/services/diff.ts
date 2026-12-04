import type {
  SnapshotEnvelope,
  SnapshotFrame,
  SnapshotNode,
  VisualOnlySnapshot,
} from "@asbir/snapshot-contract";
import { formatFigmaCaptureScope, normalizeFigmaCaptureScope, typographyFromTextSegments } from "@asbir/snapshot-contract";

export type DiffCategory =
  | "geometry"
  | "layout"
  | "style"
  | "text"
  | "token"
  | "structure"
  | "visual";

export type VersionSnapshot = SnapshotEnvelope | VisualOnlySnapshot;

export type SnapshotDiffChange = {
  frameId: string;
  sourceFileId: string;
  sourceNodeId: string | null;
  sourceNodeName?: string | null;
  path: string;
  before: unknown;
  after: unknown;
  category: DiffCategory;
};

export type FrameDiff = {
  frameId: string;
  beforeFrameId: string | null;
  afterFrameId: string | null;
  sourceFileId: string;
  name: string;
  status: "added" | "removed" | "changed" | "unchanged" | "only-in-before-capture" | "only-in-after-capture";
};

export type FrameMatch = {
  beforeFrameId: string;
  afterFrameId: string;
};

export type NodeMatch = {
  beforeFrameId: string;
  afterFrameId: string;
  beforeNodeId: string;
  afterNodeId: string;
};

export type SnapshotSourceIdentity = "exact" | "inferred" | "different";

export type CaptureScopeComparison =
  | { status: "different"; before: string; after: string }
  | { status: "unrecorded"; before: string | null; after: string | null };

export type NodeCandidate = {
  sourceNodeId: string;
  name: string;
  type: string;
  score: number;
};

export type CaptureCoverageDifference = {
  frameId: string;
  sourceFileId: string;
  path: string;
  availableIn: "before" | "after";
  nodeCount: number;
};

export type SnapshotDiff = {
  fromVersionId: string;
  toVersionId: string;
  sourceIdentity: SnapshotSourceIdentity;
  captureScopeComparison: CaptureScopeComparison | null;
  frames: FrameDiff[];
  changes: SnapshotDiffChange[];
  captureCoverage: CaptureCoverageDifference[];
  unmatchedFrameCandidates: Array<{
    sourceFileId: string;
    beforeFrameId: string;
    beforeName: string;
    afterCandidates: Array<{ frameId: string; name: string; score: number }>;
    totalCandidates: number;
    candidatesTruncated: boolean;
  }>;
  unmatchedNodeCandidates: Array<{
    sourceFileId: string;
    frameId: string;
    beforeFrameId: string;
    afterFrameId: string;
    beforeNodeId: string;
    beforeName: string;
    afterCandidates: NodeCandidate[];
    totalCandidates: number;
    candidatesTruncated: boolean;
  }>;
};

const maxUnmatchedNodeSuggestions = 10;
const maxUnmatchedFrameSuggestions = 10;

const sourcePayloadLayoutFields = new Set([
  "constraints",
  "counterAxisAlignContent",
  "counterAxisSizingMode",
  "counterAxisSpacing",
  "gridAutoTracks",
  "gridChildHorizontalAlign",
  "gridChildVerticalAlign",
  "gridColumnAnchorIndex",
  "gridColumnCount",
  "gridColumnGap",
  "gridColumnSizes",
  "gridColumnSpan",
  "gridItemsPositioning",
  "gridRowAnchorIndex",
  "gridRowCount",
  "gridRowGap",
  "gridRowSizes",
  "gridRowSpan",
  "itemSpacing",
  "layoutAlign",
  "layoutDirection",
  "layoutGrids",
  "layoutGrow",
  "layoutMode",
  "layoutPositioning",
  "layoutSizingHorizontal",
  "layoutSizingVertical",
  "layoutWrap",
  "maxHeight",
  "maxWidth",
  "minHeight",
  "minWidth",
  "primaryAxisSizingMode",
  "strokesIncludedInLayout",
]);

const normalizedSourcePayloadLayoutFields = new Set([
  "constraints",
  "counterAxisAlignContent",
  "counterAxisSizingMode",
  "counterAxisSpacing",
  "gridColumnCount",
  "gridColumnGap",
  "gridRowCount",
  "gridRowGap",
  "itemSpacing",
  "layoutAlign",
  "layoutDirection",
  "layoutGrow",
  "layoutMode",
  "layoutPositioning",
  "layoutSizingHorizontal",
  "layoutSizingVertical",
  "layoutWrap",
  "primaryAxisSizingMode",
]);

const ignoredSourcePayloadDiffFields = new Set([
  // Whether the capturing computer had the font installed, not part of the design.
  "hasMissingFont",
  "exportScale",
  "layerExportAssetKey",
  "layerExportContentType",
]);

function isFigmaStyleIdPath(path: string) {
  return (
    /^(?:fills|strokes|styleReferences)\[\d+\]\.sourceStyleId$/.test(path) ||
    /^sourcePayload\.textSegments\[\d+\]\.(?:textStyleId|fillStyleId)$/.test(path) ||
    /^sourcePayload\.(?:fillPaintDetails|strokePaintDetails)\[\d+\]\.styleId$/.test(path)
  );
}

function withoutFigmaStyleIds(value: unknown, path = ""): unknown {
  if (Array.isArray(value)) {
    return value.map((entry, index) => withoutFigmaStyleIds(entry, `${path}[${index}]`));
  }
  if (!isRecord(value)) return value;

  return Object.fromEntries(
    Object.entries(value).flatMap(([key, entry]) => {
      const nextPath = path ? `${path}.${key}` : key;
      return isFigmaStyleIdPath(nextPath)
        ? []
        : [[key, withoutFigmaStyleIds(entry, nextPath)]];
    }),
  );
}

type MutableCaptureCoverageDifference = Omit<CaptureCoverageDifference, "nodeCount"> & {
  nodeIds: Set<string>;
};

type CaptureCoverageCollector = Map<string, MutableCaptureCoverageDifference>;

type DiffInput = {
  versionId: string;
  snapshot: VersionSnapshot;
};

const measurementDiffTolerance = 0.001;
/**
 * Bounds and margins are measured from Figma's absolute canvas coordinates, which Figma keeps at
 * float32 precision. The farther a screen sits from the canvas origin, the more an untouched layer's
 * size or margin drifts between captures (2.99 vs 3, 8.9876 vs 8.9921). Differences under a tenth of a
 * pixel are that noise, not a design change, so they are not reported.
 */
const measuredGeometryDiffTolerance = 0.1;
const sourcePayloadFloatTolerance = 0.001;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function equalValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((value, index) => equalValue(value, right[index]));
  }
  if (!isRecord(left) || !isRecord(right)) return false;

  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  if (leftKeys.length !== rightKeys.length || leftKeys.some((key, index) => key !== rightKeys[index])) {
    return false;
  }

  return leftKeys.every((key) => equalValue(left[key], right[key]));
}

function categoryForPath(path: string): DiffCategory {
  const root = path.split(/[.[]/, 1)[0];
  if (root === "bounds" || root === "layoutBounds") return "geometry";
  if (["layout", "padding", "margins", "spacing"].includes(root)) return "layout";
  if (root === "sourcePayload") {
    const field = path.split(/[.[]/)[1];
    if (field === "textSegments") {
      if (/^sourcePayload\.textSegments\[\d+\]\.characters(?:\.|$)/.test(path)) return "text";
      if (/^sourcePayload\.textSegments\[\d+\]\.(?:fills(?:\[|\.|$)|fontName|fontSize|fontWeight|lineHeight|letterSpacing|textAlign)(?:\.|$)/.test(path)) {
        return "style";
      }
      if (/^sourcePayload\.textSegments\[\d+\]\.boundVariables(?:\.|$)/.test(path)) return "token";
    }
    if (field && sourcePayloadLayoutFields.has(field)) return "layout";
    if (field === "boundVariables") return "token";
    if (["fillPaintDetails", "strokePaintDetails", "strokeWeight"].includes(field)) return "style";
  }
  if (root === "tokens") return "token";
  if (root === "typography" && /(^|\.)content(?:\.|$)/.test(path)) return "text";
  if (["fills", "strokes", "styleReferences", "typography"].includes(root)) return "style";
  if (root === "renderAsset") return "visual";
  return "structure";
}

function compareValue(
  before: unknown,
  after: unknown,
  path: string,
  frameId: string,
  sourceFileId: string,
  sourceNodeId: string | null,
  output: SnapshotDiffChange[],
) {
  if (typeof before === "number" && typeof after === "number") {
    if (
      Math.abs(before - after) < measuredGeometryDiffTolerance &&
      /^(?:bounds|layoutBounds|margins)(?:\.|\[).+\.value$/.test(path)
    ) {
      return;
    }
    if (
      Math.abs(before - after) < measurementDiffTolerance &&
      /^(?:padding|spacing|typography)(?:\.|\[).+\.value$/.test(path)
    ) {
      return;
    }
  }
  if (equalValue(before, after)) return;

  if (isRecord(before) && isRecord(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
    for (const key of keys) {
      compareValue(
        before[key],
        after[key],
        path ? `${path}.${key}` : key,
        frameId,
        sourceFileId,
        sourceNodeId,
        output,
      );
    }
    return;
  }

  if (Array.isArray(before) && Array.isArray(after)) {
    const length = Math.max(before.length, after.length);
    for (let index = 0; index < length; index += 1) {
      compareValue(
        before[index],
        after[index],
        `${path}[${index}]`,
        frameId,
        sourceFileId,
        sourceNodeId,
        output,
      );
    }
    return;
  }

  output.push({
    frameId,
    sourceFileId,
    sourceNodeId,
    path,
    before,
    after,
    category: categoryForPath(path),
  });
}

function compareSourcePayloadValue(
  before: unknown,
  after: unknown,
  path: string,
  frameId: string,
  sourceFileId: string,
  sourceNodeId: string,
  output: SnapshotDiffChange[],
  captureCoverage: CaptureCoverageCollector,
) {
  if (equalValue(before, after)) return;
  // Figma stores rotations, colors and sizes as float32: -179.999997 vs -179.9999971 is the same value.
  if (typeof before === "number" && typeof after === "number" && Math.abs(before - after) < sourcePayloadFloatTolerance) return;

  if (isRecord(before) && isRecord(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
    for (const key of keys) {
      if (path === "sourcePayload" && ignoredSourcePayloadDiffFields.has(key)) continue;

      const hasBefore = Object.prototype.hasOwnProperty.call(before, key);
      const hasAfter = Object.prototype.hasOwnProperty.call(after, key);
      const nextPath = `${path}.${key}`;
      if (!hasBefore || !hasAfter) {
        const availableIn = hasBefore ? "before" : "after";
        const coverageKey = JSON.stringify([sourceFileId, frameId, nextPath, availableIn]);
        const existing = captureCoverage.get(coverageKey);
        if (existing) {
          existing.nodeIds.add(sourceNodeId);
        } else {
          captureCoverage.set(coverageKey, {
            frameId,
            sourceFileId,
            path: nextPath,
            availableIn,
            nodeIds: new Set([sourceNodeId]),
          });
        }
        continue;
      }

      compareSourcePayloadValue(
        before[key],
        after[key],
        nextPath,
        frameId,
        sourceFileId,
        sourceNodeId,
        output,
        captureCoverage,
      );
    }
    return;
  }

  if (Array.isArray(before) && Array.isArray(after)) {
    if (before.length !== after.length) {
      output.push({
        frameId,
        sourceFileId,
        sourceNodeId,
        path,
        before,
        after,
        category: categoryForPath(path),
      });
      return;
    }

    for (let index = 0; index < before.length; index += 1) {
      compareSourcePayloadValue(
        before[index],
        after[index],
        `${path}[${index}]`,
        frameId,
        sourceFileId,
        sourceNodeId,
        output,
        captureCoverage,
      );
    }
    return;
  }

  output.push({
    frameId,
    sourceFileId,
    sourceNodeId,
    path,
    before,
    after,
    category: categoryForPath(path),
  });
}

function withoutRedundantSourcePayloadFields(value: unknown, path = "sourcePayload"): unknown {
  if (Array.isArray(value)) {
    return value.map((entry, index) => withoutRedundantSourcePayloadFields(entry, `${path}[${index}]`));
  }
  if (!isRecord(value)) return value;

  return Object.fromEntries(
    Object.entries(value).flatMap(([key, entry]) => {
      if (key === "boundVariables") return [];
      if (path === "sourcePayload" && normalizedSourcePayloadLayoutFields.has(key)) return [];
      if (/^sourcePayload\.textSegments\[\d+\]$/.test(path) && ["start", "end"].includes(key)) return [];
      return [[key, withoutRedundantSourcePayloadFields(entry, `${path}.${key}`)]];
    }),
  );
}

function frameIdentity(sourceFileId: string, frameId: string) {
  return `${sourceFileId}\u0000${frameId}`;
}

function nodeIndex(nodes: SnapshotNode[]) {
  return new Map(nodes.map((node) => [node.sourceNodeId, node]));
}

type MatchedNodePair = { before: SnapshotNode; after: SnapshotNode };

/**
 * Frames, groups, components and instances are interchangeable wrappers to a builder: turning a frame
 * into a component (or detaching an instance) regenerates every layer ID without changing the UI.
 */
const containerNodeTypes = new Set(["FRAME", "GROUP", "INSTANCE", "COMPONENT", "COMPONENT_SET", "SECTION"]);

function nodeTypeClass(type: string) {
  return containerNodeTypes.has(type) ? "CONTAINER" : type;
}

function nodeMatchKey(node: SnapshotNode) {
  return `${nodeTypeClass(node.type)}\u0000${node.name}`;
}

/** How far (px) a layer's frame-relative box may move and still count as the same unmoved layer. */
const samePlaceTolerance = 1;

function inSamePlace(before: SnapshotNode, after: SnapshotNode) {
  const left = nodeGeometry(before, "bounds");
  const right = nodeGeometry(after, "bounds");
  return Boolean(left && right &&
    Math.abs(left.x - right.x) <= samePlaceTolerance &&
    Math.abs(left.y - right.y) <= samePlaceTolerance &&
    Math.abs(left.width - right.width) <= samePlaceTolerance &&
    Math.abs(left.height - right.height) <= samePlaceTolerance);
}

type NodeGeometry = { x: number; y: number; width: number; height: number };

const maxSiblingGeometryMatchDistance = 0.2;
const siblingGeometryAmbiguityTolerance = 0.002;

function measurementNumber(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (isRecord(value) && typeof value.value === "number" && Number.isFinite(value.value)) return value.value;
  return null;
}

function nodeGeometry(node: SnapshotNode, field: "layoutBounds" | "bounds"): NodeGeometry | null {
  const candidate = node[field];
  if (!isRecord(candidate)) return null;
  const x = measurementNumber(candidate.x);
  const y = measurementNumber(candidate.y);
  const width = measurementNumber(candidate.width);
  const height = measurementNumber(candidate.height);
  return x !== null && y !== null && width !== null && height !== null
    ? { x, y, width, height }
    : null;
}

function nodeTextContent(node: SnapshotNode) {
  if (!isRecord(node.sourcePayload) || !Array.isArray(node.sourcePayload.textSegments)) return null;
  const segments = node.sourcePayload.textSegments;
  if (!segments.length || !segments.every((segment) => isRecord(segment) && typeof segment.characters === "string")) {
    return null;
  }
  return segments.map((segment) => (segment as { characters: string }).characters).join("");
}

function mutuallyNearestGeometryPairs(
  beforeNodes: SnapshotNode[],
  afterNodes: SnapshotNode[],
  beforeParent: SnapshotNode,
  afterParent: SnapshotNode,
) {
  if (!beforeNodes.length || !afterNodes.length) return [];
  const geometryField = [...beforeNodes, ...afterNodes].every((node) => nodeGeometry(node, "layoutBounds"))
    ? "layoutBounds"
    : "bounds";
  const beforeParentGeometry = nodeGeometry(beforeParent, geometryField) ?? nodeGeometry(beforeParent, "bounds");
  const afterParentGeometry = nodeGeometry(afterParent, geometryField) ?? nodeGeometry(afterParent, "bounds");
  const scaleX = Math.max(1, beforeParentGeometry?.width ?? 0, afterParentGeometry?.width ?? 0);
  const scaleY = Math.max(1, beforeParentGeometry?.height ?? 0, afterParentGeometry?.height ?? 0);
  const beforeGeometry = beforeNodes.map((node) => nodeGeometry(node, geometryField));
  const afterGeometry = afterNodes.map((node) => nodeGeometry(node, geometryField));
  if (beforeGeometry.some((geometry) => !geometry) || afterGeometry.some((geometry) => !geometry)) return [];

  const distances = beforeGeometry.map((before) => afterGeometry.map((after) => {
    const beforeValue = before!;
    const afterValue = after!;
    const positionDistance = Math.hypot(
      (beforeValue.x + beforeValue.width / 2 - afterValue.x - afterValue.width / 2) / scaleX,
      (beforeValue.y + beforeValue.height / 2 - afterValue.y - afterValue.height / 2) / scaleY,
    );
    const sizeDistance = Math.hypot(
      (beforeValue.width - afterValue.width) / scaleX,
      (beforeValue.height - afterValue.height) / scaleY,
    ) * 0.25;
    return positionDistance + sizeDistance;
  }));

  function uniqueNearest(candidates: number[]) {
    const ordered = candidates
      .map((distance, index) => ({ distance, index }))
      .sort((left, right) => left.distance - right.distance || left.index - right.index);
    const nearest = ordered[0];
    const runnerUp = ordered[1];
    if (!nearest || nearest.distance > maxSiblingGeometryMatchDistance) return null;
    if (runnerUp && runnerUp.distance - nearest.distance <= siblingGeometryAmbiguityTolerance) return null;
    return nearest.index;
  }

  const afterForBefore = distances.map((candidates) => uniqueNearest(candidates));
  const beforeForAfter = afterNodes.map((_, afterIndex) =>
    uniqueNearest(distances.map((candidates) => candidates[afterIndex])),
  );

  return afterForBefore.flatMap((afterIndex, beforeIndex) =>
    afterIndex !== null && beforeForAfter[afterIndex] === beforeIndex
      ? [{ before: beforeNodes[beforeIndex], after: afterNodes[afterIndex] }]
      : [],
  );
}

function childrenByParent(nodes: SnapshotNode[]) {
  const result = new Map<string | null, SnapshotNode[]>();
  for (const node of nodes) {
    const parentId = node.parentSourceNodeId ?? null;
    const children = result.get(parentId) ?? [];
    children.push(node);
    result.set(parentId, children);
  }
  return result;
}

function matchFrameNodes(
  beforeNodes: SnapshotNode[],
  afterNodes: SnapshotNode[],
  beforeFrameId: string,
  afterFrameId: string,
  compareSourceNodeIds: boolean,
  explicitMatches: NodeMatch[],
) {
  const beforeById = nodeIndex(beforeNodes);
  const afterById = nodeIndex(afterNodes);
  const beforeChildren = childrenByParent(beforeNodes);
  const afterChildren = childrenByParent(afterNodes);
  const pairs: MatchedNodePair[] = [];
  const matchedBeforeIds = new Set<string>();
  const matchedAfterIds = new Set<string>();

  function pair(before: SnapshotNode, after: SnapshotNode) {
    if (matchedBeforeIds.has(before.sourceNodeId) || matchedAfterIds.has(after.sourceNodeId)) return false;
    matchedBeforeIds.add(before.sourceNodeId);
    matchedAfterIds.add(after.sourceNodeId);
    pairs.push({ before, after });
    return true;
  }

  if (compareSourceNodeIds) {
    for (const before of beforeNodes) {
      const after = afterById.get(before.sourceNodeId);
      // Unrelated files can reuse an ID ("1:23"); a shared ID only counts for the same kind of layer.
      if (after && nodeTypeClass(after.type) === nodeTypeClass(before.type)) pair(before, after);
    }
  }
  const beforeRoot = beforeById.get(beforeFrameId);
  const afterRoot = afterById.get(afterFrameId);
  if (beforeRoot && afterRoot) pair(beforeRoot, afterRoot);

  for (const match of explicitMatches) {
    const before = beforeById.get(match.beforeNodeId);
    const after = afterById.get(match.afterNodeId);
    if (before && after) pair(before, after);
  }

  function matchByMatchedParents() {
    for (let index = 0; index < pairs.length; index += 1) {
      const parentPair = pairs[index];
      const oldChildren = beforeChildren.get(parentPair.before.sourceNodeId) ?? [];
      const newChildren = afterChildren.get(parentPair.after.sourceNodeId) ?? [];
      const oldChildrenByKey = new Map<string, SnapshotNode[]>();
      const newChildrenByKey = new Map<string, SnapshotNode[]>();

      for (const child of oldChildren) {
        if (matchedBeforeIds.has(child.sourceNodeId)) continue;
        const key = nodeMatchKey(child);
        const candidates = oldChildrenByKey.get(key) ?? [];
        candidates.push(child);
        oldChildrenByKey.set(key, candidates);
      }
      for (const child of newChildren) {
        if (matchedAfterIds.has(child.sourceNodeId)) continue;
        const key = nodeMatchKey(child);
        const candidates = newChildrenByKey.get(key) ?? [];
        candidates.push(child);
        newChildrenByKey.set(key, candidates);
      }

      for (const [key, oldCandidates] of oldChildrenByKey) {
        const newCandidates = newChildrenByKey.get(key);
        if (oldCandidates.length === 1 && newCandidates?.length === 1) {
          pair(oldCandidates[0], newCandidates[0]);
        } else if (compareSourceNodeIds && newCandidates?.length) {
          for (const match of mutuallyNearestGeometryPairs(
            oldCandidates,
            newCandidates,
            parentPair.before,
            parentPair.after,
          )) {
            pair(match.before, match.after);
          }
        }
      }

      if (compareSourceNodeIds) {
        const isAutoNamedText = (node: SnapshotNode) =>
          node.type === "TEXT" && nodeTextContent(node) === node.name;
        const oldTextNodes = oldChildren.filter((node) =>
          isAutoNamedText(node) && !matchedBeforeIds.has(node.sourceNodeId));
        const newTextNodes = newChildren.filter((node) =>
          isAutoNamedText(node) && !matchedAfterIds.has(node.sourceNodeId));
        if (oldTextNodes.length === 1 && newTextNodes.length === 1) {
          pair(oldTextNodes[0], newTextNodes[0]);
        } else {
          for (const match of mutuallyNearestGeometryPairs(
            oldTextNodes,
            newTextNodes,
            parentPair.before,
            parentPair.after,
          )) {
            pair(match.before, match.after);
          }
        }
      }
    }
  }

  // Prefer exact node IDs, then match only unique type/name siblings beneath a matched parent.
  matchByMatchedParents();

  // Reparented layers can still be matched by type and name when that key is unique
  // across the remaining nodes. Duplicate labels remain candidates for review.
  const oldNodesByKey = new Map<string, SnapshotNode[]>();
  const newNodesByKey = new Map<string, SnapshotNode[]>();
  for (const before of beforeNodes) {
    if (matchedBeforeIds.has(before.sourceNodeId)) continue;
    const key = nodeMatchKey(before);
    const candidates = oldNodesByKey.get(key) ?? [];
    candidates.push(before);
    oldNodesByKey.set(key, candidates);
  }
  for (const after of afterNodes) {
    if (matchedAfterIds.has(after.sourceNodeId)) continue;
    const key = nodeMatchKey(after);
    const candidates = newNodesByKey.get(key) ?? [];
    candidates.push(after);
    newNodesByKey.set(key, candidates);
  }
  for (const [key, oldCandidates] of oldNodesByKey) {
    const newCandidates = newNodesByKey.get(key);
    if (oldCandidates.length === 1 && newCandidates?.length === 1) {
      pair(oldCandidates[0], newCandidates[0]);
    }
  }
  matchByMatchedParents();

  // Last resort for layers whose IDs were regenerated (a frame turned into a component, a detached
  // instance, a rebuilt list): the same kind of layer with the same name in the same spot of the screen
  // is the same layer. Repeated names (calendar days, list rows) pair only when exactly one sits there.
  // Layers stacked in one spot with one name (a filled copy over an empty one) pair in layer order
  // when both versions have the same number of them.
  const samePlacePairs: Array<[SnapshotNode, SnapshotNode]> = [];
  const groupedBeforeIds = new Set<string>();
  for (const before of beforeNodes) {
    if (matchedBeforeIds.has(before.sourceNodeId) || groupedBeforeIds.has(before.sourceNodeId)) continue;
    const key = nodeMatchKey(before);
    const options = afterNodes.filter((after) =>
      !matchedAfterIds.has(after.sourceNodeId) && nodeMatchKey(after) === key && inSamePlace(before, after));
    if (!options.length) continue;
    const rivals = beforeNodes.filter((other) =>
      !matchedBeforeIds.has(other.sourceNodeId) && nodeMatchKey(other) === key && inSamePlace(other, options[0]));
    for (const rival of rivals) groupedBeforeIds.add(rival.sourceNodeId);
    const stacked = rivals.length === options.length &&
      rivals.every((rival) => options.every((option) => inSamePlace(rival, option)));
    if (!stacked) continue;
    // Same text first (so a reordered stack can't read as edited copy), then layer order.
    const freeOptions = [...options];
    const leftovers: SnapshotNode[] = [];
    for (const rival of rivals) {
      const text = nodeTextContent(rival);
      const index = text === null ? -1 : freeOptions.findIndex((option) => nodeTextContent(option) === text);
      if (index === -1) leftovers.push(rival);
      else samePlacePairs.push([rival, freeOptions.splice(index, 1)[0]]);
    }
    leftovers.forEach((rival, index) => samePlacePairs.push([rival, freeOptions[index]]));
  }
  for (const [before, after] of samePlacePairs) pair(before, after);
  matchByMatchedParents();

  return {
    pairs,
    removed: beforeNodes.filter((node) => !matchedBeforeIds.has(node.sourceNodeId)),
    added: afterNodes.filter((node) => !matchedAfterIds.has(node.sourceNodeId)),
  };
}

type NodeCandidateIdentity = Pick<NodeCandidate, "sourceNodeId" | "name" | "type">;
type NodeCandidateIndex = Map<string, {
  byId: NodeCandidateIdentity[];
  byName: Map<string, NodeCandidateIdentity[]>;
}>;

function indexNodeCandidates(added: SnapshotNode[]): NodeCandidateIndex {
  const index: NodeCandidateIndex = new Map();
  for (const node of added) {
    const candidate = { sourceNodeId: node.sourceNodeId, name: node.name, type: node.type };
    let bucket = index.get(node.type);
    if (!bucket) {
      bucket = { byId: [], byName: new Map() };
      index.set(node.type, bucket);
    }
    bucket.byId.push(candidate);
    const sameName = bucket.byName.get(node.name) ?? [];
    sameName.push(candidate);
    bucket.byName.set(node.name, sameName);
  }

  for (const bucket of index.values()) {
    bucket.byId.sort((left, right) => left.sourceNodeId.localeCompare(right.sourceNodeId));
    for (const sameName of bucket.byName.values()) {
      sameName.sort((left, right) => left.sourceNodeId.localeCompare(right.sourceNodeId));
    }
  }
  return index;
}

function nodeCandidates(removed: SnapshotNode, index: NodeCandidateIndex) {
  const bucket = index.get(removed.type);
  if (!bucket) return null;

  const exactNameCandidates = bucket.byName.get(removed.name) ?? [];
  const afterCandidates: NodeCandidate[] = exactNameCandidates
    .slice(0, maxUnmatchedNodeSuggestions)
    .map((candidate) => ({ ...candidate, score: 1 }));

  for (const candidate of bucket.byId) {
    if (afterCandidates.length >= maxUnmatchedNodeSuggestions) break;
    if (candidate.name === removed.name) continue;
    afterCandidates.push({ ...candidate, score: 0.5 });
  }

  return {
    afterCandidates,
    totalCandidates: bucket.byId.length,
    candidatesTruncated: bucket.byId.length > afterCandidates.length,
  };
}

function indexFrameCandidates(added: Array<Pick<SnapshotFrame, "sourceFrameId" | "name">>) {
  const candidatesByName = new Map<string, Array<{ frameId: string; name: string; score: number }>>();
  for (const frame of added) {
    const candidates = candidatesByName.get(frame.name) ?? [];
    candidates.push({ frameId: frame.sourceFrameId, name: frame.name, score: 1 });
    candidatesByName.set(frame.name, candidates);
  }
  for (const candidates of candidatesByName.values()) {
    candidates.sort((left, right) => left.frameId.localeCompare(right.frameId));
  }
  return candidatesByName;
}

function indexUniqueFramesByName<T extends Pick<SnapshotFrame, "sourceFrameId" | "name">>(frames: T[]) {
  const framesByName = new Map<string, T>();
  const duplicateNames = new Set<string>();
  for (const frame of frames) {
    const name = frame.name.trim();
    if (!name) continue;
    if (framesByName.has(name)) {
      framesByName.delete(name);
      duplicateNames.add(name);
    } else if (!duplicateNames.has(name)) {
      framesByName.set(name, frame);
    }
  }
  return framesByName;
}

function frameCandidates(
  removed: Pick<SnapshotFrame, "name">,
  candidatesByName: Map<string, Array<{ frameId: string; name: string; score: number }>>,
) {
  const candidates = candidatesByName.get(removed.name) ?? [];
  return {
    afterCandidates: candidates.slice(0, maxUnmatchedFrameSuggestions),
    totalCandidates: candidates.length,
    candidatesTruncated: candidates.length > maxUnmatchedFrameSuggestions,
  };
}

/** Replacement suggestions from the minimal frame identity data used by capture preview. */
export function unmatchedFrameCandidatesBetween(
  beforeFrames: Array<Pick<SnapshotFrame, "sourceFrameId" | "name">>,
  afterFrames: Array<Pick<SnapshotFrame, "sourceFrameId" | "name">>,
  input: { sourceFileId: string; exactSourceIdentity: boolean },
): SnapshotDiff["unmatchedFrameCandidates"] {
  const matchedBeforeIds = new Set<string>();
  const matchedAfterIds = new Set<string>();

  if (input.exactSourceIdentity) {
    const afterIds = new Set(afterFrames.map((frame) => frame.sourceFrameId));
    for (const frame of beforeFrames) {
      if (afterIds.has(frame.sourceFrameId)) {
        matchedBeforeIds.add(frame.sourceFrameId);
        matchedAfterIds.add(frame.sourceFrameId);
      }
    }

    const unmatchedBefore = beforeFrames.filter((frame) => !matchedBeforeIds.has(frame.sourceFrameId));
    const unmatchedAfter = afterFrames.filter((frame) => !matchedAfterIds.has(frame.sourceFrameId));
    const beforeByName = indexUniqueFramesByName(unmatchedBefore);
    const afterByName = indexUniqueFramesByName(unmatchedAfter);
    for (const [name, before] of beforeByName) {
      const after = afterByName.get(name);
      if (!after) continue;
      matchedBeforeIds.add(before.sourceFrameId);
      matchedAfterIds.add(after.sourceFrameId);
    }
  }

  const removedFrames = beforeFrames.filter((frame) => !matchedBeforeIds.has(frame.sourceFrameId));
  const addedFrames = afterFrames.filter((frame) => !matchedAfterIds.has(frame.sourceFrameId));
  const addedFrameCandidatesByName = indexFrameCandidates(addedFrames);
  return removedFrames.flatMap((frame) => {
    const candidates = frameCandidates(frame, addedFrameCandidatesByName);
    return candidates.totalCandidates > 0
      ? [{ sourceFileId: input.sourceFileId, beforeFrameId: frame.sourceFrameId, beforeName: frame.name, ...candidates }]
      : [];
  });
}

function assetMap(snapshot: VersionSnapshot) {
  return new Map(snapshot.assets.map((asset) => [asset.key, asset]));
}

function renderAssetSummary(snapshot: VersionSnapshot, frame: { renderAssetKey: string }) {
  const asset = assetMap(snapshot).get(frame.renderAssetKey);
  return asset ? { key: asset.key, sha256: asset.sha256 } : { key: frame.renderAssetKey, sha256: null };
}

function isVisualOnly(snapshot: VersionSnapshot): snapshot is VisualOnlySnapshot {
  return "visualOnly" in snapshot && snapshot.visualOnly;
}

function frameNodes(frame: SnapshotFrame | VisualOnlySnapshot["frames"][number]) {
  return "nodes" in frame ? frame.nodes : [];
}

function compareTokens(
  before: SnapshotNode["tokens"],
  after: SnapshotNode["tokens"],
  frameId: string,
  sourceFileId: string,
  sourceNodeId: string,
  compareSourceIds: boolean,
  output: SnapshotDiffChange[],
) {
  type TokenBinding = SnapshotNode["tokens"][number];
  const identity = (token: TokenBinding) => token.bindingPath
    ? `binding:${token.bindingPath}`
    : `fallback:${token.category ?? "other"}:${token.collectionName ?? ""}:${token.name}:${token.mode ?? ""}`;
  const group = (tokens: TokenBinding[]) => {
    const grouped = new Map<string, TokenBinding[]>();
    for (const token of tokens) {
      const key = identity(token);
      grouped.set(key, [...(grouped.get(key) ?? []), token]);
    }
    return grouped;
  };
  const beforeMap = group(before);
  const afterMap = group(after);
  const tokenIds = [...new Set([...beforeMap.keys(), ...afterMap.keys()])].sort();

  for (const tokenId of tokenIds) {
    const beforeGroup = beforeMap.get(tokenId) ?? [];
    const afterGroup = afterMap.get(tokenId) ?? [];
    const groupLength = Math.max(beforeGroup.length, afterGroup.length);

    for (let index = 0; index < groupLength; index += 1) {
      const beforeToken = beforeGroup[index];
      const afterToken = afterGroup[index];
      const token = beforeToken ?? afterToken;
      if (!token) continue;
      const bindingLabel = token.bindingPath
        ? `${token.category ?? "other"}:${token.bindingPath}`
        : `${token.category ?? "other"}:${token.name}`;
      const occurrence = index === 0 ? "" : `#${index + 1}`;
      const path = `tokens[${JSON.stringify(`${bindingLabel}${occurrence}`)}]`;

      if (!beforeToken || !afterToken) {
        const comparable = (value: TokenBinding) => compareSourceIds
          ? value
          : Object.fromEntries(
              Object.entries(value).filter(([key]) => key !== "sourceId" && key !== "collectionId"),
            );
        output.push({
          frameId,
          sourceFileId,
          sourceNodeId,
          path,
          before: beforeToken ? comparable(beforeToken) : undefined,
          after: afterToken ? comparable(afterToken) : undefined,
          category: "token",
        });
        continue;
      }

      const fields = ["sourceId", "collectionId", "category", "name", "collectionName", "mode", "value"] as const;
      for (const field of fields) {
        if (!compareSourceIds && (field === "sourceId" || field === "collectionId")) continue;
        const beforeValue = beforeToken[field];
        const afterValue = afterToken[field];
        if (equalValue(beforeValue, afterValue)) continue;
        output.push({
          frameId,
          sourceFileId,
          sourceNodeId,
          path: `${path}.${field}`,
          before: beforeValue,
          after: afterValue,
          category: "token",
        });
      }
    }
  }
}

function compareNode(
  before: SnapshotNode,
  after: SnapshotNode,
  frameId: string,
  sourceFileId: string,
  compareTokenSourceIds: boolean,
  output: SnapshotDiffChange[],
  captureCoverage: CaptureCoverageCollector,
  isFrameRoot = false,
) {
  const firstChangeIndex = output.length;
  const { tokens: beforeTokens, sourcePayload: beforeSourcePayload, ...beforeRest } = before;
  const { tokens: afterTokens, sourcePayload: afterSourcePayload, ...afterRest } = after;
  const identityFields = new Set(["sourceNodeId", "parentSourceNodeId", "sourceFrameId"]);
  // A frame becoming a component or instance (or the reverse) is not something a builder acts on.
  if (nodeTypeClass(before.type) === "CONTAINER" && nodeTypeClass(after.type) === "CONTAINER") identityFields.add("type");
  const hasCapturedTextContent = nodeTextContent(before) !== null && nodeTextContent(after) !== null;
  const autoNamedTextChanged = before.type === "TEXT" && after.type === "TEXT" &&
    nodeTextContent(before) === before.name && nodeTextContent(after) === after.name;
  const hasNativeLayoutBounds = before.layoutBounds !== undefined && after.layoutBounds !== undefined;
  const shouldCompareNodeField = (key: string) =>
    !identityFields.has(key) &&
    // Margins are measured distances to the parent's edges: every change in them is already reported
    // as the layer's or its parent's position or size, so listing them only repeats the same edit.
    key !== "margins" &&
    !(autoNamedTextChanged && key === "name") &&
    !(isFrameRoot && (key === "bounds" || key === "layoutBounds" || key === "margins")) &&
    (hasNativeLayoutBounds ? key !== "bounds" : key !== "layoutBounds");
  const comparableFields = (node: typeof beforeRest, sourcePayload: SnapshotNode["sourcePayload"]) => {
    const fields: Record<string, unknown> = Object.fromEntries(
      Object.entries(node).filter(([key]) => shouldCompareNodeField(key)),
    );
    if (Object.prototype.hasOwnProperty.call(fields, "typography")) {
      fields.typography = typographyFromTextSegments(fields.typography as SnapshotNode["typography"], sourcePayload);
    }
    if (hasCapturedTextContent && isRecord(fields.typography)) {
      const { content: _content, ...typographyStyle } = fields.typography;
      fields.typography = Object.keys(typographyStyle).length ? typographyStyle : null;
    }
    return fields;
  };
  const beforeComparable = comparableFields(beforeRest, beforeSourcePayload);
  const afterComparable = comparableFields(afterRest, afterSourcePayload);
  compareValue(
    withoutFigmaStyleIds(beforeComparable),
    withoutFigmaStyleIds(afterComparable),
    "",
    frameId,
    sourceFileId,
    before.sourceNodeId,
    output,
  );
  compareTokens(beforeTokens, afterTokens, frameId, sourceFileId, before.sourceNodeId, compareTokenSourceIds, output);
  compareSourcePayloadValue(
    withoutFigmaStyleIds(withoutRedundantSourcePayloadFields(beforeSourcePayload), "sourcePayload"),
    withoutFigmaStyleIds(withoutRedundantSourcePayloadFields(afterSourcePayload), "sourcePayload"),
    "sourcePayload",
    frameId,
    sourceFileId,
    before.sourceNodeId,
    output,
    captureCoverage,
  );
  const sourceNodeName = after.name.trim() || before.name;
  for (const change of output.slice(firstChangeIndex)) {
    change.sourceNodeName = sourceNodeName;
  }
}

function compareFrame(
  before: SnapshotFrame | VisualOnlySnapshot["frames"][number],
  after: SnapshotFrame | VisualOnlySnapshot["frames"][number],
  beforeSnapshot: VersionSnapshot,
  afterSnapshot: VersionSnapshot,
  frameId: string,
  sourceFileId: string,
  output: SnapshotDiffChange[],
  unmatchedNodeCandidates: SnapshotDiff["unmatchedNodeCandidates"],
  captureCoverage: CaptureCoverageCollector,
  nodeMatches: NodeMatch[],
) {
  const compareTokenSourceIds = beforeSnapshot.sourceFileId === afterSnapshot.sourceFileId && beforeSnapshot.sourceFileId !== "0:0";
  // A duplicated Figma file keeps its layer IDs, so layers still pair by ID across file keys.
  const matchNodeIds = beforeSnapshot.sourceFileId !== "0:0" && afterSnapshot.sourceFileId !== "0:0";
  const beforeNodes = frameNodes(before);
  const afterNodes = frameNodes(after);
  const frameNodeMatches = matchFrameNodes(
    beforeNodes,
    afterNodes,
    before.sourceFrameId,
    after.sourceFrameId,
    matchNodeIds,
    nodeMatches.filter((match) =>
      match.beforeFrameId === before.sourceFrameId && match.afterFrameId === after.sourceFrameId,
    ),
  );
  const beforeNodeMap = nodeIndex(beforeNodes);
  const afterNodeMap = nodeIndex(afterNodes);

  if ("bounds" in before && "bounds" in after) {
    compareValue(
      { width: before.bounds.width, height: before.bounds.height },
      { width: after.bounds.width, height: after.bounds.height },
      "bounds",
      frameId,
      sourceFileId,
      null,
      output,
    );
  }
  compareValue(before.name, after.name, "name", frameId, sourceFileId, null, output);

  const beforeRender = renderAssetSummary(beforeSnapshot, before);
  const afterRender = renderAssetSummary(afterSnapshot, after);
  const renderChanged = beforeRender.sha256 !== null && afterRender.sha256 !== null
    ? beforeRender.sha256 !== afterRender.sha256
    : !equalValue(beforeRender, afterRender);
  if (renderChanged) {
    output.push({
      frameId,
      sourceFileId,
      sourceNodeId: null,
      path: "renderAsset",
      before: beforeRender,
      after: afterRender,
      category: "visual",
    });
  }

  // The plugin renders every screen fresh on each capture. Byte-identical renders mean nothing on the
  // screen looks different, so layer data that drifted between captures (font availability, export
  // details, float noise) is not reported as a change.
  const renderIdentical = beforeRender.sha256 !== null && afterRender.sha256 !== null &&
    beforeRender.sha256 === afterRender.sha256;
  if (renderIdentical) return;

  const afterIdForBeforeId = new Map(
    frameNodeMatches.pairs.map(({ before: oldNode, after: newNode }) => [oldNode.sourceNodeId, newNode.sourceNodeId]),
  );
  for (const { before: beforeNode, after: afterNode } of frameNodeMatches.pairs) {
    const isFrameRoot = beforeNode.sourceNodeId === before.sourceFrameId && afterNode.sourceNodeId === after.sourceFrameId;
    compareNode(
      beforeNode,
      afterNode,
      frameId,
      sourceFileId,
      compareTokenSourceIds,
      output,
      captureCoverage,
      isFrameRoot,
    );

    const oldParentId = beforeNode.parentSourceNodeId ?? null;
    const newParentId = afterNode.parentSourceNodeId ?? null;
    const oldParentWasMatched = oldParentId === null || afterIdForBeforeId.has(oldParentId);
    if (oldParentWasMatched && (afterIdForBeforeId.get(oldParentId ?? "") ?? null) !== newParentId) {
      const oldParent = oldParentId ? beforeNodeMap.get(oldParentId) : null;
      const newParent = newParentId ? afterNodeMap.get(newParentId) : null;
      output.push({
        frameId,
        sourceFileId,
        sourceNodeId: afterNode.sourceNodeId,
        sourceNodeName: afterNode.name,
        path: "parent",
        before: oldParent ? { name: oldParent.name, type: oldParent.type } : null,
        after: newParent ? { name: newParent.name, type: newParent.type } : null,
        category: "structure",
      });
    }
  }

  const removedNodes = frameNodeMatches.removed;
  const addedNodes = frameNodeMatches.added;
    const removedKeys = new Set(removedNodes.map(nodeMatchKey));
    const ambiguousUnmatchedKeys = new Set(
      !matchNodeIds
        ? addedNodes.map(nodeMatchKey).filter((key) => removedKeys.has(key))
        : [],
    );

    // Regenerated IDs cannot confirm whether same-name layers were replaced or added/removed.
    // Keep those layers as MCP match candidates instead of inflating confirmed change totals.
  for (const node of removedNodes) {
      if (ambiguousUnmatchedKeys.has(nodeMatchKey(node))) continue;
    output.push({
      frameId,
      sourceFileId,
      sourceNodeId: node.sourceNodeId,
      sourceNodeName: node.name,
      path: "node",
      before: node,
      after: undefined,
      category: "structure",
    });
  }
  for (const node of addedNodes) {
      if (ambiguousUnmatchedKeys.has(nodeMatchKey(node))) continue;
    output.push({
      frameId,
      sourceFileId,
      sourceNodeId: node.sourceNodeId,
      sourceNodeName: node.name,
      path: "node",
      before: undefined,
      after: node,
      category: "structure",
    });
  }
  const candidateIndex = indexNodeCandidates(addedNodes);
  for (const removedNode of removedNodes) {
    const candidates = nodeCandidates(removedNode, candidateIndex);
    if (candidates) {
      unmatchedNodeCandidates.push({
        sourceFileId,
        frameId,
        beforeFrameId: before.sourceFrameId,
        afterFrameId: after.sourceFrameId,
        beforeNodeId: removedNode.sourceNodeId,
        beforeName: removedNode.name,
        ...candidates,
      });
    }
  }
}

function snapshotPageId(snapshot: VersionSnapshot) {
  if (isStructuredSnapshot(snapshot)) {
    const metadataPageId = snapshot.sourceMetadata.sourcePageId;
    if (typeof metadataPageId === "string" && metadataPageId.trim()) return metadataPageId;
  }
  const pageIds = new Set(snapshot.frames.flatMap((frame) =>
    "sourcePageId" in frame && typeof frame.sourcePageId === "string" ? [frame.sourcePageId] : [],
  ));
  return pageIds.size === 1 ? [...pageIds][0] : null;
}

function canInferFrameMembershipChanges(
  from: DiffInput,
  to: DiffInput,
  sourceIdentity: SnapshotSourceIdentity,
  captureScopeComparison: CaptureScopeComparison | null,
) {
  if (sourceIdentity !== "exact" || from.snapshot.source !== to.snapshot.source) return false;
  if (from.snapshot.source !== "figma") return true;
  if (captureScopeComparison) return false;

  const beforeScope = isStructuredSnapshot(from.snapshot)
    ? normalizeFigmaCaptureScope(from.snapshot.sourceMetadata.captureScope)
    : null;
  const afterScope = isStructuredSnapshot(to.snapshot)
    ? normalizeFigmaCaptureScope(to.snapshot.sourceMetadata.captureScope)
    : null;
  if (beforeScope !== afterScope) return false;
  if (beforeScope === "file") return true;
  if (beforeScope !== "page") return false;

  const beforePageId = snapshotPageId(from.snapshot);
  return Boolean(beforePageId && beforePageId === snapshotPageId(to.snapshot));
}

export function diffSnapshots(
  from: DiffInput,
  to: DiffInput,
  options: { frameMatches?: FrameMatch[]; nodeMatches?: NodeMatch[] } = {},
): SnapshotDiff {
  const fromFileId = from.snapshot.sourceFileId;
  const toFileId = to.snapshot.sourceFileId;
  const beforeFrames = from.snapshot.frames;
  const afterFrames = to.snapshot.frames;
  const legacyFileId = "0:0";
  const hasLegacyFileId = fromFileId === legacyFileId || toFileId === legacyFileId;
  const sourceNamesMatch = Boolean(from.snapshot.sourceFileName?.trim()) &&
    from.snapshot.sourceFileName === to.snapshot.sourceFileName;
  const beforeFrameIds = new Set(beforeFrames.map((frame) => frame.sourceFrameId));
  const hasSharedFrameId = afterFrames.some((frame) => beforeFrameIds.has(frame.sourceFrameId));
  const exactSourceIdentity = fromFileId === toFileId && !hasLegacyFileId;
  // Versions of one handoff are the same design even when captured from a duplicated Figma file,
  // so screens still pair by frame ID and then by unique frame name. Only legacy IDs are unverifiable.
  const pairsAsOneDesign = !hasLegacyFileId;
  const inferredSourceIdentity = hasLegacyFileId && (sourceNamesMatch || hasSharedFrameId);
  const sourceIdentity: SnapshotSourceIdentity = exactSourceIdentity
    ? "exact"
    : inferredSourceIdentity ? "inferred" : "different";
  let captureScopeComparison: CaptureScopeComparison | null = null;
  if (from.snapshot.source === "figma" && to.snapshot.source === "figma") {
    const beforeScope = isStructuredSnapshot(from.snapshot)
      ? formatFigmaCaptureScope(from.snapshot.sourceMetadata.captureScope)
      : null;
    const afterScope = isStructuredSnapshot(to.snapshot)
      ? formatFigmaCaptureScope(to.snapshot.sourceMetadata.captureScope)
      : null;
    captureScopeComparison = !beforeScope || !afterScope
      ? { status: "unrecorded", before: beforeScope, after: afterScope }
      : beforeScope === afterScope
        ? null
        : { status: "different", before: beforeScope, after: afterScope };
  }
  const canInferFrameMembership = canInferFrameMembershipChanges(from, to, pairsAsOneDesign ? "exact" : sourceIdentity, captureScopeComparison);
  const sharedSourceFileId = pairsAsOneDesign
    ? toFileId
    : inferredSourceIdentity
      ? fromFileId === legacyFileId ? toFileId : fromFileId
      : null;
  const beforeIdentityFileId = sharedSourceFileId ?? `${fromFileId}\u0000${from.versionId}`;
  const afterIdentityFileId = sharedSourceFileId ?? `${toFileId}\u0000${to.versionId}`;
  const beforeByKey = new Map(
    beforeFrames.map((frame) => [frameIdentity(beforeIdentityFileId, frame.sourceFrameId), frame]),
  );
  const afterByKey = new Map(
    afterFrames.map((frame) => [frameIdentity(afterIdentityFileId, frame.sourceFrameId), frame]),
  );
  const allKeys = [...new Set([...beforeByKey.keys(), ...afterByKey.keys()])].sort();
  const changes: SnapshotDiffChange[] = [];
  const frameDiffs: FrameDiff[] = [];
  const unmatchedNodeCandidates: SnapshotDiff["unmatchedNodeCandidates"] = [];
  const captureCoverage = new Map<string, MutableCaptureCoverageDifference>();
  const beforeById = new Map(beforeFrames.map((frame) => [frame.sourceFrameId, frame]));
  const afterById = new Map(afterFrames.map((frame) => [frame.sourceFrameId, frame]));
  const explicitPairs = (options.frameMatches ?? []).flatMap((match) => {
    const before = beforeById.get(match.beforeFrameId);
    const after = afterById.get(match.afterFrameId);
    const beforeKey = frameIdentity(beforeIdentityFileId, match.beforeFrameId);
    const afterKey = frameIdentity(afterIdentityFileId, match.afterFrameId);
    if (!before || !after || afterByKey.has(beforeKey) || beforeByKey.has(afterKey)) return [];
    return [{ before, after, beforeKey, afterKey }];
  });
  const matchedBeforeFrameKeys = new Set(explicitPairs.map((pair) => pair.beforeKey));
  const matchedAfterFrameKeys = new Set(explicitPairs.map((pair) => pair.afterKey));
  const framePairs = [...explicitPairs];

  if (pairsAsOneDesign) {
    const beforeFramesByName = indexUniqueFramesByName(beforeFrames);
    const afterFramesByName = indexUniqueFramesByName(afterFrames);
    for (const [name, before] of beforeFramesByName) {
      const after = afterFramesByName.get(name);
      if (!after) continue;

      const beforeKey = frameIdentity(beforeIdentityFileId, before.sourceFrameId);
      const afterKey = frameIdentity(afterIdentityFileId, after.sourceFrameId);
      if (
        afterByKey.has(beforeKey) ||
        beforeByKey.has(afterKey) ||
        matchedBeforeFrameKeys.has(beforeKey) ||
        matchedAfterFrameKeys.has(afterKey)
      ) continue;

      framePairs.push({ before, after, beforeKey, afterKey });
      matchedBeforeFrameKeys.add(beforeKey);
      matchedAfterFrameKeys.add(afterKey);
    }
  }

  for (const pair of framePairs) {
    const beforeChangeCount = changes.length;
    compareFrame(
      pair.before,
      pair.after,
      from.snapshot,
      to.snapshot,
      pair.after.sourceFrameId,
      toFileId,
      changes,
      unmatchedNodeCandidates,
      captureCoverage,
      options.nodeMatches ?? [],
    );
    frameDiffs.push({
      frameId: pair.after.sourceFrameId,
      beforeFrameId: pair.before.sourceFrameId,
      afterFrameId: pair.after.sourceFrameId,
      sourceFileId: toFileId,
      name: pair.after.name,
      status: changes.length > beforeChangeCount ? "changed" : "unchanged",
    });
  }

  for (const key of allKeys) {
    if (matchedBeforeFrameKeys.has(key) || matchedAfterFrameKeys.has(key)) continue;
    const before = beforeByKey.get(key);
    const after = afterByKey.get(key);
    const frame = before ?? after!;
    const sourceFileId = sharedSourceFileId ?? (before ? fromFileId : toFileId);

    if (!before || !after) {
        const status = before
          ? canInferFrameMembership ? "removed" : "only-in-before-capture"
          : canInferFrameMembership ? "added" : "only-in-after-capture";
      frameDiffs.push({
        frameId: frame.sourceFrameId,
        beforeFrameId: before?.sourceFrameId ?? null,
        afterFrameId: after?.sourceFrameId ?? null,
        sourceFileId,
        name: frame.name,
          status,
      });
        if (status === "added" || status === "removed") {
          changes.push({
            frameId: frame.sourceFrameId,
            sourceFileId,
            sourceNodeId: null,
            path: "frame",
            before: before ? { name: before.name } : undefined,
            after: after ? { name: after.name } : undefined,
            category: "structure",
          });
        }
      continue;
    }

    const beforeChangeCount = changes.length;
    compareFrame(
      before,
      after,
      from.snapshot,
      to.snapshot,
      frame.sourceFrameId,
      sourceFileId,
      changes,
      unmatchedNodeCandidates,
      captureCoverage,
      options.nodeMatches ?? [],
    );
    frameDiffs.push({
      frameId: frame.sourceFrameId,
      beforeFrameId: before.sourceFrameId,
      afterFrameId: after.sourceFrameId,
      sourceFileId,
      name: after.name,
      status: changes.length > beforeChangeCount ? "changed" : "unchanged",
    });
  }

  const removedFrames = beforeFrames.filter(
    (frame) => !afterByKey.has(frameIdentity(beforeIdentityFileId, frame.sourceFrameId)) &&
      !matchedBeforeFrameKeys.has(frameIdentity(beforeIdentityFileId, frame.sourceFrameId)),
  );
  const addedFrames = afterFrames.filter(
    (frame) => !beforeByKey.has(frameIdentity(afterIdentityFileId, frame.sourceFrameId)) &&
      !matchedAfterFrameKeys.has(frameIdentity(afterIdentityFileId, frame.sourceFrameId)),
  );
  const addedFrameCandidatesByName = indexFrameCandidates(addedFrames);
  const unmatchedFrameCandidates = removedFrames.flatMap((frame) => {
    const candidates = frameCandidates(frame, addedFrameCandidatesByName);
    return candidates.totalCandidates > 0
      ? [
          {
            sourceFileId: fromFileId,
            beforeFrameId: frame.sourceFrameId,
            beforeName: frame.name,
            ...candidates,
          },
        ]
      : [];
  });

  frameDiffs.sort((left, right) =>
    left.sourceFileId.localeCompare(right.sourceFileId) || left.frameId.localeCompare(right.frameId),
  );
  changes.sort(
    (left, right) =>
      left.sourceFileId.localeCompare(right.sourceFileId) ||
      left.frameId.localeCompare(right.frameId) ||
      (left.sourceNodeId ?? "").localeCompare(right.sourceNodeId ?? "") ||
      left.path.localeCompare(right.path),
  );

  return {
    fromVersionId: from.versionId,
    toVersionId: to.versionId,
    sourceIdentity,
    captureScopeComparison,
    frames: frameDiffs,
    changes,
    captureCoverage: [...captureCoverage.values()]
      .map(({ nodeIds, ...difference }) => ({ ...difference, nodeCount: nodeIds.size }))
      .sort((left, right) =>
        left.sourceFileId.localeCompare(right.sourceFileId) ||
        left.frameId.localeCompare(right.frameId) ||
        left.path.localeCompare(right.path) ||
        left.availableIn.localeCompare(right.availableIn),
      ),
    unmatchedFrameCandidates,
    unmatchedNodeCandidates,
  };
}

export function searchUnmatchedNodeCandidates(
  diff: SnapshotDiff,
  input: {
    frameId: string;
    sourceFileId: string;
    beforeFrameId: string;
    beforeNodeId: string;
    query: string;
    limit?: number;
  },
) {
  const unmatchedLayer = diff.unmatchedNodeCandidates.find((candidate) =>
    candidate.frameId === input.frameId &&
    candidate.sourceFileId === input.sourceFileId &&
    candidate.beforeFrameId === input.beforeFrameId &&
    candidate.beforeNodeId === input.beforeNodeId,
  );
  if (!unmatchedLayer) return { candidates: [], totalCandidates: 0, candidatesTruncated: false };

  const removedLayer = diff.changes.find((change) =>
    change.frameId === input.frameId &&
    change.sourceFileId === input.sourceFileId &&
    change.path === "node" &&
    isRecord(change.before) &&
    change.before.sourceNodeId === input.beforeNodeId,
  )?.before;
  if (!isRecord(removedLayer) || typeof removedLayer.type !== "string") {
    return { candidates: [], totalCandidates: 0, candidatesTruncated: false };
  }

  const query = input.query.trim().toLocaleLowerCase();
  if (!query) return { candidates: [], totalCandidates: 0, candidatesTruncated: false };

  const candidates = diff.changes.flatMap((change) => {
    if (
      change.frameId !== input.frameId ||
      change.sourceFileId !== input.sourceFileId ||
      change.path !== "node" ||
      !isRecord(change.after) ||
      change.after.type !== removedLayer.type ||
      typeof change.after.sourceNodeId !== "string" ||
      typeof change.after.name !== "string"
    ) return [];

    const name = change.after.name;
    const sourceNodeId = change.after.sourceNodeId;
    if (!name.toLocaleLowerCase().includes(query) && !sourceNodeId.toLocaleLowerCase().includes(query)) return [];

    return [{
      sourceNodeId,
      name,
      type: removedLayer.type,
      score: name === removedLayer.name ? 1 : 0.5,
    }];
  }).sort((left, right) =>
    right.score - left.score || left.name.localeCompare(right.name) || left.sourceNodeId.localeCompare(right.sourceNodeId),
  );
  const limit = Math.max(1, Math.min(100, Math.trunc(input.limit ?? 50)));

  return {
    candidates: candidates.slice(0, limit),
    totalCandidates: candidates.length,
    candidatesTruncated: candidates.length > limit,
  };
}

export function createUnmatchedFramePairValidator(
  diff: Pick<SnapshotDiff, "frames" | "unmatchedFrameCandidates">,
  candidates = diff.unmatchedFrameCandidates,
) {
  const beforeNames = new Map(candidates.map((candidate) => [candidate.beforeFrameId, candidate.beforeName] as const));
  const unmatchedAfterNames = new Map(
    diff.frames.flatMap((frame) => frame.beforeFrameId === null && frame.afterFrameId
      ? [[frame.afterFrameId, frame.name] as const]
      : []),
  );

  return (beforeFrameId: string, afterFrameId: string) => {
    const beforeName = beforeNames.get(beforeFrameId);
    return beforeName !== undefined && unmatchedAfterNames.get(afterFrameId) === beforeName;
  };
}

export function isStructuredSnapshot(snapshot: VersionSnapshot): snapshot is SnapshotEnvelope {
  return !isVisualOnly(snapshot);
}
