import { notFound, redirect } from "next/navigation";
import HandoffPage from "@/app/workspace/[workspaceId]/projects/[projectId]/handoffs/[handoffId]/page";
import { getCompanyWorkspace } from "@/src/server/services/company-workspace";
import { resolveProjectRoute } from "@/src/server/services/route-slugs";
import { listHandoffVersions } from "@/src/server/repositories/handoffs";
import { assignVersionSlugs, isUuid } from "@/src/lib/route-slugs";

export const maxDuration = 300;
export const instant = false;

type SearchParams = Record<string, string | string[] | undefined>;

function toSearch(params: SearchParams) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, item);
  }
  return query;
}

/**
 * Version ids in the query become readable slugs: `?versionId=<uuid>` → `?v=2.0.5`, and the same
 * for `compareFrom` / `compareTo`. Null when nothing needs changing.
 */
async function readableVersionQuery(workspaceId: string, handoffId: string, query: URLSearchParams) {
  const legacy = query.has("versionId");
  const idKeys = ["v", "compareFrom", "compareTo"].filter((key) => isUuid(query.get(key) ?? ""));
  if (!legacy && !idKeys.length) return null;
  const versions = (await listHandoffVersions({ workspaceId, handoffId })) as Array<{ id: string; versionLabel: string; createdAt: string | Date }>;
  const slugs = assignVersionSlugs(versions);
  const slugFor = (value: string) => (isUuid(value) ? slugs.get(value.toLowerCase()) : undefined) ?? value;
  const next = new URLSearchParams(query);
  if (legacy) {
    const value = next.get("versionId") ?? "";
    next.delete("versionId");
    if (!next.has("v") && value) next.set("v", value);
  }
  for (const key of ["v", "compareFrom", "compareTo"]) {
    const value = next.get(key);
    if (value) next.set(key, slugFor(value));
  }
  return next;
}

/** `/projects/<project-slug>/handoffs/<handoff-slug>?v=<version>`; old id links redirect to the readable address. */
export default async function HandoffRoute({ params, searchParams }: { params: Promise<{ projectId: string; handoffId: string }>; searchParams: Promise<SearchParams> }) {
  const workspace = await getCompanyWorkspace();
  if (!workspace) redirect("/workspace");
  const { projectId: projectSegment, handoffId: handoffSegment } = await params;
  const route = await resolveProjectRoute(workspace.id, projectSegment, handoffSegment);
  if (!route?.handoffId) notFound();
  const query = toSearch(await searchParams);
  const versionQuery = await readableVersionQuery(workspace.id, route.handoffId, query);
  if (`/projects/${projectSegment}/handoffs/${handoffSegment}` !== route.canonical || versionQuery) {
    const next = versionQuery ?? query;
    redirect(route.canonical + (next.size ? `?${next}` : ""));
  }
  return (
    <HandoffPage
      params={Promise.resolve({ workspaceId: workspace.id, projectId: route.projectId, handoffId: route.handoffId })}
      searchParams={searchParams as never}
    />
  );
}
