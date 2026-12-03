import type { SnapshotAsset } from "@asbir/snapshot-contract";

type StoredReusableAsset = Pick<SnapshotAsset, "fileName" | "contentType" | "sizeBytes" | "sha256" | "width" | "height"> & {
  objectKey: string;
};

export function findReusableAsset(
  asset: SnapshotAsset,
  candidates: readonly StoredReusableAsset[],
): StoredReusableAsset | undefined {
  return candidates.find((candidate) =>
    candidate.fileName === asset.fileName &&
    candidate.contentType === asset.contentType &&
    candidate.sizeBytes === asset.sizeBytes &&
    candidate.sha256 === asset.sha256 &&
    (candidate.width ?? null) === (asset.width ?? null) &&
    (candidate.height ?? null) === (asset.height ?? null),
  );
}

type DeclaredAsset = { assetKey: string; fileName: string; contentType: string; sizeBytes: number; sha256: string };
type ReuseDatabase = {
  prepare(sql: string): { get(...params: unknown[]): Promise<unknown>; all(...params: unknown[]): Promise<unknown[]> };
};

/** The newest version of a handoff, or null for a new handoff. */
export async function latestHandoffVersionId(database: ReuseDatabase, workspaceId: string, handoffId: string | null) {
  if (!handoffId) return null;
  const latest = (await database
    .prepare(`SELECT id FROM handoff_version WHERE workspace_id = ? AND handoff_id = ? ORDER BY created_at DESC, id DESC LIMIT 1`)
    .get(workspaceId, handoffId)) as { id: string } | undefined;
  return latest?.id ?? null;
}

/**
 * Which of a capture's files the handoff's latest version already stores, byte for byte (same
 * checksum, size, type and name). The plugin skips uploading those, so capturing a whole page again
 * only sends the screens that changed; the new version points at the stored copies.
 */
export async function findStoredCaptureAssets(
  database: ReuseDatabase,
  input: { workspaceId: string; handoffId: string | null; assets: readonly DeclaredAsset[] },
): Promise<{ versionId: string | null; objectKeys: Record<string, string> }> {
  const versionId = await latestHandoffVersionId(database, input.workspaceId, input.handoffId);
  if (!versionId || !input.assets.length) return { versionId, objectKeys: {} };
  const rows = (await database
    .prepare(
      `SELECT object_key AS "objectKey", content_type AS "contentType", size_bytes AS "sizeBytes", sha256
       FROM handoff_asset WHERE workspace_id = ? AND handoff_version_id = ? AND sha256 = ANY(?)`,
    )
    .all(input.workspaceId, versionId, [...new Set(input.assets.map((asset) => asset.sha256))])) as Array<{
      objectKey: string; contentType: string; sizeBytes: number | string; sha256: string;
    }>;
  const objectKeys: Record<string, string> = {};
  for (const asset of input.assets) {
    // Matched on contents only. File names carry a frame's position on the page ("frame-003-…"), so
    // adding or reordering frames renames every later one without changing a pixel of it.
    const stored = rows.find((row) => row.sha256 === asset.sha256 && Number(row.sizeBytes) === asset.sizeBytes &&
      row.contentType === asset.contentType);
    if (stored) objectKeys[asset.assetKey] = stored.objectKey;
  }
  return { versionId, objectKeys };
}
