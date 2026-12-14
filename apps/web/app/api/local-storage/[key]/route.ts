import { verifyLocalObjectToken } from "@/src/server/storage/local-object-store";
import { objectStore } from "@/src/server/storage/supabase-object-store";
import { parseByteRange } from "@/src/server/storage/byte-range";

// The Figma plugin (origin "null") reads signed downloads, such as the previous canvas overview it
// merges into. Like Supabase's signed URLs, access is granted by the token, so any origin may read.
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Range",
  "Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges",
  "Access-Control-Max-Age": "600",
};

function json(body: unknown, status: number) {
  return Response.json(body, { status, headers: corsHeaders });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: corsHeaders });
}

function isLocalDevelopment() {
  return process.env.ASBIR_LOCAL_DEV_MODE === "1" && process.env.NODE_ENV === "development";
}

export async function GET(
  request: Request,
  context: { params: Promise<{ key: string }> },
) {
  if (!isLocalDevelopment()) return json({ error: "Not found." }, 404);
  const { key } = await context.params;
  const token = new URL(request.url).searchParams.get("token") ?? "";
  if (!verifyLocalObjectToken("download", key, token)) {
    return json({ error: "The signed download is invalid or expired." }, 404);
  }

  const stored = await objectStore.get(key);
  if (!stored) return json({ error: "Asset not found." }, 404);

  const downloadName = new URL(request.url).searchParams.get("download")?.replace(/[\r\n"\\]/g, "_");
  const size = stored.bytes.byteLength;
  // Like Supabase Storage, answer byte ranges, so seeking a video works in local development too.
  const range = parseByteRange(request.headers.get("range"), size);
  if (range === "unsatisfiable") {
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}`, "Accept-Ranges": "bytes", ...corsHeaders } });
  }
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "Accept-Ranges": "bytes",
    "Content-Length": String(range ? range.end - range.start + 1 : size),
    "Content-Type": stored.contentType,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    ...corsHeaders,
  });
  if (downloadName) headers.set("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`);

  if (range) {
    headers.set("Content-Range", `bytes ${range.start}-${range.end}/${size}`);
    return new Response(Buffer.from(stored.bytes.subarray(range.start, range.end + 1)), { status: 206, headers });
  }
  return new Response(Buffer.from(stored.bytes), { headers });
}
