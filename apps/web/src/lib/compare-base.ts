/**
 * Which earlier version a version is compared against by default (Changes, Compare, Slack, the
 * timeline, changelog drafts, MCP). Normally the version just before it. A version captured with
 * "Fixes a mistake in the current version" stores an older one instead (`compareBaseVersionId`),
 * so a typo fix (v4) compares with the last good version (v2), not the broken one (v3).
 *
 * Works on client and server: pass the handoff's versions newest first, as every list returns them.
 */
export type CompareBaseVersion = { id: string; compareBaseVersionId?: string | null };

export function compareFromVersion<T extends CompareBaseVersion>(versionsNewestFirst: readonly T[], versionId: string): T | null {
  const index = versionsNewestFirst.findIndex((version) => version.id === versionId);
  if (index < 0) return null;
  const storedId = versionsNewestFirst[index].compareBaseVersionId;
  if (storedId) {
    // Only an older version of this list counts; anything else falls back to the one just before.
    const stored = versionsNewestFirst.findIndex((version, position) => position > index && version.id === storedId);
    if (stored >= 0) return versionsNewestFirst[stored];
  }
  return versionsNewestFirst[index + 1] ?? null;
}

/**
 * The versions a fix skips, keyed by the skipped version's id, pointing at the newest version that
 * skips it. v4 and v5 both compare against v2: v3 and v4 map to v5, so they can be tucked under it.
 */
export function fixedInVersions<T extends CompareBaseVersion>(versionsNewestFirst: readonly T[]): Map<string, T> {
  const fixedBy = new Map<string, T>();
  versionsNewestFirst.forEach((version, index) => {
    if (!version.compareBaseVersionId) return;
    const baseIndex = versionsNewestFirst.findIndex((candidate, position) => position > index && candidate.id === version.compareBaseVersionId);
    if (baseIndex < 0) return;
    for (let position = index + 1; position < baseIndex; position += 1) {
      const skipped = versionsNewestFirst[position];
      // Newest first, so the first fix to claim a version is the newest one.
      if (!fixedBy.has(skipped.id)) fixedBy.set(skipped.id, version);
    }
  });
  return fixedBy;
}
