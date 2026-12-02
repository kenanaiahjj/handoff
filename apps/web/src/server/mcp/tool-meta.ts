import { z } from "zod";

/**
 * Shared pieces for the MCP server's tools: behaviour hints that let AI clients auto-approve reads,
 * results that carry both text and structured data, and the server's version.
 */

/** Reads Handoff data only. Clients may run these without asking. */
export const readOnlyTool = { readOnlyHint: true, openWorldHint: false } as const;

/** Adds something new (a comment, a draft, a task link); never changes or removes existing data. */
export const additiveWriteTool = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;

/** Sets or removes a record by key, so repeating the call has the same effect but it can overwrite. */
export const replacingWriteTool = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false } as const;

/** Above this size a result is sent as text only, so large diffs and snapshots aren't sent twice. */
const maxStructuredBytes = 256 * 1024;

/** A JSON tool result: text for every client, plus `structuredContent` for clients that read it. */
export function jsonResult(value: unknown) {
  const text = JSON.stringify(value);
  const content = [{ type: "text" as const, text }];
  if (value && typeof value === "object" && !Array.isArray(value) && Buffer.byteLength(text, "utf8") <= maxStructuredBytes) {
    return { content, structuredContent: value as Record<string, unknown> };
  }
  return { content };
}

export const pageSchema = z.object({
  offset: z.number().int(),
  limit: z.number().int(),
  total: z.number().int(),
  hasMore: z.boolean(),
  nextOffset: z.number().int().nullable(),
});

/** Output schema for a page of records that each have an id. */
export function pagedOutput(key: string) {
  return z.looseObject({ [key]: z.array(z.looseObject({ id: z.string() })), page: pageSchema });
}

/** Shown to AI clients in `initialize`; the commit suffix tells deployments apart. */
export function mcpServerVersion() {
  const commit = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7);
  return commit ? `0.2.0+${commit}` : "0.2.0";
}
