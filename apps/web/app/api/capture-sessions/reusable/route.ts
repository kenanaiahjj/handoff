import { z } from "zod";
import { getCaptureSession, isCaptureSessionExpired } from "@/src/server/repositories/capture-sessions";
import { getDatabase } from "@/src/server/db";
import { findStoredCaptureAssets } from "@/src/server/services/reusable-assets";

const requestSchema = z.object({
  assets: z.array(z.object({
    assetKey: z.string().trim().min(1).max(200),
    fileName: z.string().trim().min(1).max(255),
    contentType: z.string().trim().min(1).max(100),
    sizeBytes: z.number().int().nonnegative(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  }).strict()).max(20_000),
}).strict();

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Max-Age": "600",
};

function jsonResponse(body: unknown, init: ResponseInit = {}) {
  return Response.json(body, { ...init, headers: { ...corsHeaders, ...init.headers } });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: corsHeaders });
}

/**
 * Before uploading, the plugin asks which of its files the handoff's latest version already has.
 * Those it doesn't upload again; finalizing points the new version at the stored copies.
 */
export async function POST(request: Request) {
  const token = request.headers.get("authorization")?.match(/^Bearer\s+(asbir_capture_[A-Za-z0-9_-]{32,})$/)?.[1];
  if (!token) return jsonResponse({ error: "A valid capture token is required." }, { status: 401 });
  const session = await getCaptureSession(token);
  if (!session) {
    const expired = await isCaptureSessionExpired(token);
    return jsonResponse({
      error: expired ? "Renew this active capture before uploading." : "This capture token is invalid, already used, or no longer authorized.",
      code: expired ? "capture_token_expired" : "invalid_capture_token",
    }, { status: 401 });
  }
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > 4_000_000) return jsonResponse({ error: "Too many files to check at once." }, { status: 413 });
  let body: unknown;
  try { body = await request.json(); }
  catch { return jsonResponse({ error: "Send the files to check as JSON." }, { status: 400 }); }
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) return jsonResponse({ error: "The files to check are invalid." }, { status: 400 });

  const stored = await findStoredCaptureAssets(getDatabase(), {
    workspaceId: session.workspaceId,
    handoffId: session.handoffId,
    assets: parsed.data.assets,
  });
  return jsonResponse(stored);
}
