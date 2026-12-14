import { z } from "zod";
import {
  CaptureSessionInputError,
  pluginCorsHeaders,
  pluginError,
  pluginJson,
  requirePluginUser,
  startCaptureSessionFor,
} from "@/src/server/services/figma-plugin";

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

export function OPTIONS() {
  return new Response(null, { status: 204, headers: pluginCorsHeaders });
}

/** A signed-in plugin starts its own capture: the same one-time token the web form hands out. */
export async function POST(request: Request) {
  const parsed = sessionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return pluginJson({ error: "Check the handoff name, version, and project." }, { status: 400 });
  try {
    const user = await requirePluginUser(request);
    const session = await startCaptureSessionFor({ ...parsed.data, userId: user.userId });
    return pluginJson(session, { status: 201 });
  } catch (error) {
    if (error instanceof CaptureSessionInputError) return pluginJson({ error: error.message }, { status: error.status });
    return pluginError(error);
  }
}
