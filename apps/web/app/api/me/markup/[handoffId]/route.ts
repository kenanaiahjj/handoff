import { z } from "zod";
import { canKeepMarkup, maxMarkupBytes, readMarkup, writeMarkup } from "@/src/server/services/canvas-markup";
import { getSessionForRequest } from "@/src/server/workspace-access";

type MarkupRoute = RouteContext<"/api/me/markup/[handoffId]">;

const point = z.tuple([z.number().finite(), z.number().finite()]);
const markupSchema = z.object({
  strokes: z.array(z.object({
    id: z.string().max(64),
    color: z.string().max(32),
    width: z.number().finite().positive(),
    highlighter: z.boolean(),
    points: z.array(point).min(1).max(5000),
  })).max(2000),
  notes: z.array(z.object({
    id: z.string().max(64),
    x: z.number().finite(),
    y: z.number().finite(),
    text: z.string().max(4000),
    color: z.string().max(32),
    kind: z.enum(["sticky", "bubble", "label", "todo"]).optional(),
    done: z.boolean().optional(),
  })).max(500),
});

/** This person's private drawings and notes on a handoff's canvas. */
export async function GET(request: Request, context: MarkupRoute) {
  const { handoffId } = await context.params;
  const session = await getSessionForRequest(request);
  if (!session) return Response.json({ error: "Sign in to continue." }, { status: 401 });
  if (!(await canKeepMarkup(session.user, handoffId))) return Response.json({ error: "Not found." }, { status: 404 });
  const data = await readMarkup(session.user.id, handoffId);
  if (data === null) return Response.json({ error: "Saving markup isn't set up yet." }, { status: 503 });
  return new Response(data || JSON.stringify({ strokes: [], notes: [] }), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

/** Replaces this person's markup on the handoff (empty clears it). */
export async function PUT(request: Request, context: MarkupRoute) {
  const { handoffId } = await context.params;
  const session = await getSessionForRequest(request);
  if (!session) return Response.json({ error: "Sign in to continue." }, { status: 401 });
  const body = await request.text();
  if (body.length > maxMarkupBytes) return Response.json({ error: "That's too much markup to save. Clear some drawings first." }, { status: 413 });
  let json: unknown = null;
  try {
    json = JSON.parse(body);
  } catch {
    // Falls through to the schema error.
  }
  const parsed = markupSchema.safeParse(json);
  if (!parsed.success) return Response.json({ error: "That markup couldn't be read." }, { status: 400 });
  if (!(await canKeepMarkup(session.user, handoffId))) return Response.json({ error: "Not found." }, { status: 404 });
  const empty = !parsed.data.strokes.length && !parsed.data.notes.length;
  const saved = await writeMarkup(session.user.id, handoffId, empty ? null : JSON.stringify(parsed.data));
  if (!saved) return Response.json({ error: "Saving markup isn't set up yet." }, { status: 503 });
  return new Response(null, { status: 204 });
}
