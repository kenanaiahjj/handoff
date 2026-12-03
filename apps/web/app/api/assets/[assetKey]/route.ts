import { createAssetResponse } from "@/src/server/services/asset-response";
import { findAssetForViewer } from "@/src/server/services/asset-access";
import { getSessionForRequest } from "@/src/server/workspace-access";

export async function GET(
  request: Request,
  context: RouteContext<"/api/assets/[assetKey]">,
) {
  const { assetKey } = await context.params;
  // One session lookup per image: canvases load many images at once.
  const session = await getSessionForRequest(request);
  if (!session) return Response.json({ error: "Sign in to continue." }, { status: 401 });

  const result = await findAssetForViewer(assetKey, { id: session.user.id, email: session.user.email });
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status });

  return createAssetResponse(request, result.asset);
}
