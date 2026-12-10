// Dev-only: gives a fresh local database a real handoff to test against, built from the Playground's
// screens (apps/web/playground, a made-up finance app), so no Figma capture is needed.
//
// "Penny (sample)" in Local Test Project, owned by the local test user:
//   1.0    first pass
//   1.1    Budgets became Insights, new balance card, and more
//   1.1.1  ticked "Fixes a mistake in the current version": compares with 1.0, and 1.1 is tucked under it
//
// scripts/dev-local.mjs runs this on startup; it does nothing when the handoff already exists.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const playgroundDirectory = path.join(repositoryRoot, "apps/web/playground");

const workspaceId = "local-test-workspace";
const projectId = "local-test-project";
const ownerId = "local-test-user";
const handoffId = "local-sample-penny";

export async function seedLocalSample() {
  const { getDatabase } = await import("../apps/web/src/server/db.ts");
  const { createSnapshotEnvelope } = await import("@asbir/snapshot-contract");
  const { createHandoffVersion } = await import("../apps/web/src/server/repositories/versions.ts");
  const { publishHandoffVersion } = await import("../apps/web/src/server/repositories/handoffs.ts");
  const database = getDatabase();

  const project = await database.prepare("SELECT 1 FROM project WHERE id = ? AND workspace_id = ?").get(projectId, workspaceId);
  if (!project) return { created: false, reason: "no Local Test Project (not the seed database)" };
  const existing = await database.prepare("SELECT 1 FROM handoff WHERE id = ?").get(handoffId);
  if (existing) return { created: false, reason: "already there" };

  const manifest = JSON.parse(await readFile(path.join(playgroundDirectory, "manifest.json"), "utf8"));
  const byLabel = new Map(manifest.versions.map((version) => [version.label, version]));
  const plan = [
    { label: "1.0", from: "1.0", note: byLabel.get("1.0").note },
    { label: "1.1", from: "1.1", note: byLabel.get("1.1").note },
    { label: "1.1.1", from: "1.1", note: "Fixes a typo in 1.1.", fixesCurrentVersion: true },
  ];

  await database.prepare(
    `INSERT INTO handoff (id, workspace_id, project_id, name, created_by_user_id, created_at, sharing_mode)
     VALUES (?, ?, ?, ?, ?, ?, 'workspace')`,
  ).run(handoffId, workspaceId, projectId, "Penny (sample)", ownerId, new Date().toISOString());

  let latestVersionId;
  for (const step of plan) {
    const text = await readFile(path.join(playgroundDirectory, byLabel.get(step.from).file), "utf8");
    const envelope = await createSnapshotEnvelope(JSON.parse(text));
    if (!envelope.success) throw new Error(`Playground snapshot ${step.from} is not valid.`);
    const assets = await Promise.all(envelope.data.assets.map(async (asset) => ({
      ...asset,
      bytes: new Uint8Array(await readFile(path.join(playgroundDirectory, "assets", asset.fileName))),
    })));
    const { versionId } = await createHandoffVersion({
      workspaceId,
      projectId,
      handoffId,
      expectedLatestVersionId: latestVersionId,
      versionLabel: step.label,
      releaseNote: step.note,
      createdBy: ownerId,
      snapshot: envelope.data,
      assets,
      snapshotVerified: true,
      fixesCurrentVersion: step.fixesCurrentVersion,
    });
    latestVersionId = versionId;
  }

  await publishHandoffVersion({ workspaceId, projectId, handoffId, versionId: latestVersionId, publishedByUserId: ownerId });
  return { created: true };
}
