/**
 * Which versions show a motion clip. A clip is kept per handoff + screen and carries two version
 * stamps: the version it was added in and, once removed, the version it was removed in. It shows on
 * version V when it was added in V or earlier, and was never removed or was removed after V
 * (versions ordered by created_at, then id). The screen also has to exist in V.
 */

export type MotionVersionPoint = { id: string; createdAt: string };
export type MotionClipStamps = {
  screenId: string;
  status: "pending" | "ready";
  addedInVersionId: string;
  removedInVersionId: string | null;
};

/** Each version's position, oldest first (created_at, then id: the same order the app uses for "latest"). */
export function motionVersionOrder(versions: readonly MotionVersionPoint[]) {
  const sorted = [...versions].sort((a, b) => a.createdAt === b.createdAt ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.createdAt < b.createdAt ? -1 : 1);
  return new Map(sorted.map((version, index) => [version.id, index] as const));
}

export function isMotionClipVisible(
  clip: MotionClipStamps,
  versionId: string,
  order: ReadonlyMap<string, number>,
  screenIds?: ReadonlySet<string> | null,
) {
  if (clip.status !== "ready") return false;
  const at = order.get(versionId);
  const added = order.get(clip.addedInVersionId);
  if (at === undefined || added === undefined || added > at) return false;
  if (clip.removedInVersionId) {
    const removed = order.get(clip.removedInVersionId);
    // A removal stamp on a version that's gone would have been moved; treat an unknown one as removed.
    if (removed === undefined || removed <= at) return false;
  }
  return screenIds ? screenIds.has(clip.screenId) : true;
}

export function visibleMotionClips<T extends MotionClipStamps>(
  clips: readonly T[],
  versionId: string,
  versions: readonly MotionVersionPoint[],
  screenIds?: ReadonlySet<string> | null,
) {
  const order = motionVersionOrder(versions);
  return clips.filter((clip) => isMotionClipVisible(clip, versionId, order, screenIds));
}

/**
 * Motion added and removed between two versions, for Compare and the changelog: a clip shown on the
 * later version but not the earlier one was added; the other way round, removed. A clip on a screen
 * that only exists in one of the two versions isn't counted (the screen itself is the change).
 */
export function motionChangesBetween<T extends MotionClipStamps>(
  clips: readonly T[],
  input: {
    beforeVersionId: string;
    afterVersionId: string;
    versions: readonly MotionVersionPoint[];
    beforeScreenIds?: ReadonlySet<string> | null;
    afterScreenIds?: ReadonlySet<string> | null;
  },
) {
  const order = motionVersionOrder(input.versions);
  const added: T[] = [];
  const removed: T[] = [];
  for (const clip of clips) {
    const before = isMotionClipVisible(clip, input.beforeVersionId, order);
    const after = isMotionClipVisible(clip, input.afterVersionId, order);
    const onBoth = (!input.beforeScreenIds || input.beforeScreenIds.has(clip.screenId))
      && (!input.afterScreenIds || input.afterScreenIds.has(clip.screenId));
    if (!onBoth || before === after) continue;
    (after ? added : removed).push(clip);
  }
  return { added, removed };
}
