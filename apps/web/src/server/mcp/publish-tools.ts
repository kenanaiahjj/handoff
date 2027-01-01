import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { createPackageImportHandlers } from "@/app/api/uploads/packages/package-import";
import { getDatabase } from "../db";
import { getHandoff } from "../repositories/handoffs";
import { importSnapshotPackage, MAX_UPLOAD_BYTES, SnapshotImportError } from "../services/import-snapshot";
import { notifyNewVersion } from "../services/slack";
import { readSnapshotSourceMetadata } from "../storage/snapshot-store";
import { additiveWriteTool, jsonResult } from "./tool-meta";

/** `sourceMetadata.sourceTool` of screens an AI client rendered from a codebase. */
export const CODEBASE_SOURCE_TOOL = "codebase";

// Loaded on demand, so MCP requests that don't publish never start the sign-in library.
const workspaceAccess = () => import("../workspace-access");

const uploadContentType = "application/zip";

type PublishInput = { workspaceId: string; createdBy: string; baseUrl: string };

/**
 * Lets an AI client add screens it rendered from a codebase, with no Figma file. Two steps, because
 * a package is too big for an MCP message: start_screen_upload answers with a signed upload URL, and
 * finish_screen_upload checks the uploaded ZIP and saves it as a new frozen version.
 * It stays a draft: making it visible to reviewers is still a person's choice, in the app.
 */
export function registerPublishTools(server: McpServer, { workspaceId, createdBy, baseUrl }: PublishInput) {
  // The person is checked again on each call, and an upload from another workspace is out of reach.
  const requireProjectMember = async (_request: Request, targetWorkspaceId: string, projectId: string) => {
    const { requireProjectManagerForUser, WorkspaceAccessError } = await workspaceAccess();
    if (targetWorkspaceId !== workspaceId) throw new WorkspaceAccessError("Upload not found.", 404);
    return requireProjectManagerForUser(createdBy, workspaceId, projectId);
  };
  const handlers = createPackageImportHandlers({
    requireProjectMember,
    importSnapshotPackage: async (bytes) => {
      const imported = await importSnapshotPackage(bytes);
      if (imported.snapshot.sourceMetadata.sourceTool !== CODEBASE_SOURCE_TOOL) {
        throw new SnapshotImportError("Build the package with the push-to-handoff capture script.", 400);
      }
      return imported;
    },
  });

  server.registerTool("start_screen_upload", {
    title: "Start adding screens from a codebase",
    annotations: additiveWriteTool,
    description: "Start adding screens you rendered from a codebase as a new handoff (pass handoffName) or as the next version of a handoff made this way (pass handoffId). Build the ZIP with the push-to-handoff capture script first and pass its sizeBytes and sha256. Upload the file with an HTTP PUT to the returned uploadUrl, then call finish_screen_upload. Nothing is saved until then, and the saved version is a draft that only owners and designers see until one of them publishes it in Handoff. The package must hold every screen: one that is missing is reported as removed.",
    inputSchema: z.object({
      projectId: z.string().uuid(),
      handoffId: z.string().uuid().optional().describe("Add a version to this handoff. Leave out to create a handoff."),
      handoffName: z.string().trim().min(1).max(100).optional().describe("Name of the handoff to create. Leave out when adding a version."),
      versionLabel: z.string().trim().min(1).max(80).describe("e.g. 1.0, then 1.1. Handoff adds the \"v\". Must be new in the handoff."),
      releaseNote: z.string().trim().max(4000).optional().describe("What changed, in a few plain sentences for reviewers."),
      sizeBytes: z.number().int().positive().max(MAX_UPLOAD_BYTES),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
    }),
  }, async ({ projectId, handoffId, handoffName, versionLabel, releaseNote, sizeBytes, sha256 }) => {
    try {
      if (Boolean(handoffId) === Boolean(handoffName)) throw new Error("Pass handoffId to add a version, or handoffName to create a handoff, not both.");
      await (await workspaceAccess()).requireProjectManagerForUser(createdBy, workspaceId, projectId);
      if (handoffId) await assertCanAddVersion({ workspaceId, projectId, handoffId, versionLabel });
      else await assertHandoffNameIsFree(workspaceId, projectId, handoffName!);

      const response = await handlers.createIntent(new Request(new URL("/api/mcp", baseUrl), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId, projectId, handoffId: handoffId ?? null, handoffName: handoffName ?? null,
          versionLabel, releaseNote: releaseNote ?? null, fileName: "screens.zip", sizeBytes, sha256,
        }),
      }));
      const intent = await response.json() as { error?: string; uploadId: string; storageUrl: string; bucket: string; path: string; token: string; expiresAt: string };
      if (!response.ok) throw new Error(intent.error ?? "Handoff could not prepare the upload.");
      const uploadUrl = new URL(`/storage/v1/object/upload/sign/${encodeURIComponent(intent.bucket)}/${intent.path}`, intent.storageUrl);
      uploadUrl.searchParams.set("token", intent.token);
      return jsonResult({
        uploadId: intent.uploadId,
        uploadUrl: uploadUrl.toString(),
        method: "PUT",
        contentType: uploadContentType,
        expiresAt: intent.expiresAt,
      });
    } catch (error) { return failure(error); }
  });

  server.registerTool("finish_screen_upload", {
    title: "Save the uploaded screens as a version",
    annotations: { ...additiveWriteTool, idempotentHint: true },
    description: "Check the ZIP uploaded to start_screen_upload's uploadUrl and save it as a new frozen version. Returns the handoff and version IDs and a link. Repeating the call for a finished upload returns the same version. Then call list_changed_screens with fromVersionId (the returned previousVersionId) and toVersionId (the returned versionId) to see what changed.",
    inputSchema: z.object({ uploadId: z.string().uuid() }),
  }, async ({ uploadId }) => {
    try {
      const outcome = await handlers.finalize(new Request(new URL("/api/mcp", baseUrl), { method: "POST" }), uploadId);
      const result = await outcome.response.json() as { error?: string; handoffId: string; versionId: string };
      if (!outcome.response.ok) throw new Error(result.error ?? "Handoff could not save the screens.");
      if (outcome.created) await notifyNewVersion(outcome.created).catch((error) => console.warn("[slack]", error));
      const { projectId, previousVersionId } = await publishedVersion(workspaceId, result.handoffId, result.versionId);
      const url = new URL(`/projects/${encodeURIComponent(projectId)}/handoffs/${encodeURIComponent(result.handoffId)}`, baseUrl);
      url.searchParams.set("versionId", result.versionId);
      return jsonResult({ projectId, handoffId: result.handoffId, versionId: result.versionId, previousVersionId, url: url.toString() });
    } catch (error) { return failure(error); }
  });
}

function failure(error: unknown) {
  return { isError: true, content: [{ type: "text" as const, text: error instanceof Error ? error.message : "The screens could not be saved." }] };
}

/** Names may repeat in the app, but here a repeat is nearly always a second push that lost its handoffId. */
async function assertHandoffNameIsFree(workspaceId: string, projectId: string, name: string) {
  const taken = await getDatabase()
    .prepare("SELECT id FROM handoff WHERE workspace_id = ? AND project_id = ? AND name = ? AND archived_at IS NULL")
    .get(workspaceId, projectId, name) as { id: string } | undefined;
  if (taken) throw new Error(`This project already has a handoff named "${name}" (handoffId ${taken.id}). Pass its handoffId to add a version, or choose another name.`);
}

async function assertCanAddVersion(input: { workspaceId: string; projectId: string; handoffId: string; versionLabel: string }) {
  const handoff = await getHandoff(input);
  if (!handoff || handoff.archivedAt) throw new Error("Handoff not found in this project, or it is archived.");
  const database = getDatabase();
  const versions = await database
    .prepare("SELECT id, version_label AS versionLabel FROM handoff_version WHERE workspace_id = ? AND handoff_id = ? ORDER BY created_at DESC, id DESC")
    .all(input.workspaceId, input.handoffId) as Array<{ id: string; versionLabel: string }>;
  if (versions.some((version) => version.versionLabel === input.versionLabel)) {
    throw new Error(`This handoff already has a version "${input.versionLabel}". The latest is "${versions[0].versionLabel}".`);
  }
  if (!versions.length) return;
  // Screens from Figma or another tool have other IDs, so every screen would read as removed and added.
  const source = await readSnapshotSourceMetadata(database, versions[0].id, input.workspaceId);
  if (source?.sourceTool !== CODEBASE_SOURCE_TOOL) {
    throw new Error("This handoff's screens come from another source, such as Figma. Create a separate handoff for the codebase.");
  }
}

async function publishedVersion(workspaceId: string, handoffId: string, versionId: string) {
  const database = getDatabase();
  const handoff = await database
    .prepare("SELECT project_id AS projectId FROM handoff WHERE id = ? AND workspace_id = ?")
    .get(handoffId, workspaceId) as { projectId: string } | undefined;
  if (!handoff) throw new Error("The saved handoff could not be found.");
  const versions = await database
    .prepare("SELECT id FROM handoff_version WHERE workspace_id = ? AND handoff_id = ? ORDER BY created_at DESC, id DESC")
    .all(workspaceId, handoffId) as Array<{ id: string }>;
  const index = versions.findIndex((version) => version.id === versionId);
  return { projectId: handoff.projectId, previousVersionId: versions[index + 1]?.id ?? null };
}
