import { z } from "zod";
import { CaptureSessionInputError, startCaptureSessionFor } from "@/src/server/services/figma-plugin";
import { managerRoles, requireWorkspaceRole, WorkspaceAccessError } from "@/src/server/workspace-access";

// Ids are checked against the database; the local sample uses readable ids, not UUIDs.
const id = z.string().trim().min(1).max(100);

const sessionSchema = z.object({
  workspaceId: id,
  projectId: id,
  handoffId: id.nullable().optional(),
  handoffName: z.string().trim().min(1).max(100).nullable().optional(),
  versionLabel: z.string().trim().min(1).max(80),
  releaseNote: z.string().trim().max(4000).nullable().optional(),
  /** "Fixes a mistake in the current version": compare the new version against what the current one compares against. */
  fixesCurrentVersion: z.boolean().optional(),
});

export async function POST(request: Request) {
  let body: unknown;
  try { body = await request.json(); }
  catch { return Response.json({ error: "Enter the handoff and version details." }, { status: 400 }); }
  const parsed = sessionSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Check the handoff name, version, and project." }, { status: 400 });
  try {
    const access = await requireWorkspaceRole(request, parsed.data.workspaceId, managerRoles);
    const session = await startCaptureSessionFor({ ...parsed.data, userId: access.userId });
    return Response.json(session, { status: 201 });
  } catch (error) {
    if (error instanceof WorkspaceAccessError || error instanceof CaptureSessionInputError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
}
