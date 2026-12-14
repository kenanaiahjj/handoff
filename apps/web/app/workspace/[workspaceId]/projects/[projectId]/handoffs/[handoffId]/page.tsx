import { roleFeaturesFor } from "@/src/server/services/workspace-settings";
import Link from "next/link";
import { workspaceRouteSlugs } from "@/src/server/services/route-slugs";
import { assignVersionSlugs, findVersionBySlug } from "@/src/lib/route-slugs";
import { reviewPath } from "@/src/lib/review-links";
import { headers } from "next/headers";
import { connection } from "next/server";
import { notFound, redirect } from "next/navigation";
import { getSessionForHeaders } from "@/src/server/auth-session";
import { getDatabase } from "@/src/server/db";
import type { SnapshotEnvelope } from "@asbir/snapshot-contract";
import { formatFigmaCaptureScope } from "@asbir/snapshot-contract";
import { getHandoff, listHandoffVersions } from "@/src/server/repositories/handoffs";
import { getProject } from "@/src/server/repositories/projects";
import { listProjectTeam } from "@/src/server/services/project-access";
import { getCanvasVersion } from "@/src/server/services/version-canvas";
import { HandoffTabs } from "@/src/components/shell/HandoffTabs";
import { ForgetKeptHandoff, HandoffKeepAlive } from "@/src/components/shell/handoff-keep-alive";
import { MentionProvider } from "@/src/components/comments/mentions";
import { MobileReview, type MobileScreen } from "@/src/components/canvas/MobileReview";
import { changedFrameIdsBetween } from "@/src/server/services/review-visibility";
import { HandoffReviewSurface, type ReviewVersionSummary } from "@/src/components/canvas/HandoffReviewSurface";
import { VersionDetails } from "@/src/components/canvas/VersionDetails";
import { Suspense } from "react";
import { VersionTimeline } from "./version-timeline";
import { DeleteHandoffButton } from "@/src/components/canvas/HandoffLifecycleActions";
import { HandoffSetupForm } from "../../handoff-setup-form";
import { parseCompareRouteState, type CompareRouteState } from "@/src/components/canvas/compare-state";
import { ChangelogPanel } from "@/src/components/canvas/ChangelogPanel";
import { NewVersionNotice } from "@/src/components/canvas/NewVersionNotice";
import { markHandoffSeen, markHandoffVisited, visibleHandoffIds } from "@/src/server/services/review-visibility";
import { compareFromVersion } from "@/src/lib/compare-base";

/**
 * Large captures (250 MB of JSON) take tens of seconds to verify, merge and store. 300 s is the
 * highest limit every Vercel plan accepts; on Pro it can be raised to 800 here.
 */
export const maxDuration = 300;

export const instant = false;

type HandoffPageProps = {
  params: Promise<{ workspaceId: string; projectId: string; handoffId: string }>;
  searchParams: Promise<{
    v?: string | string[];
    versionId?: string | string[];
    compare?: string | string[];
    compareFrom?: string | string[];
    compareTo?: string | string[];
    compareFrame?: string | string[];
    compareMode?: string | string[];
  }>;
};

function firstQueryValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default async function HandoffPage({ params, searchParams }: HandoffPageProps) {
  await connection();
  const session = await getSessionForHeaders(await headers());
  if (!session) redirect("/sign-in");

  const [{ workspaceId, projectId, handoffId }, query] = await Promise.all([params, searchParams]);
  // Independent reads run together: each is a network round trip on hosted PostgreSQL.
  const [membership, handoff, project, versionRows, team] = await Promise.all([
    getDatabase()
      .prepare("SELECT role FROM workspace_membership WHERE workspace_id = ? AND user_id = ?")
      .get(workspaceId, session.user.id) as Promise<{ role: string } | undefined>,
    getHandoff({ workspaceId, projectId, handoffId }),
    getProject({ workspaceId, projectId }),
    listHandoffVersions({ workspaceId, handoffId }),
    listProjectTeam(workspaceId, projectId).catch(() => null),
  ]);
  if (!membership || !handoff) notFound();
  const canManageHandoffs = membership.role === "owner" || membership.role === "designer";
  const visible = (await visibleHandoffIds(workspaceId, { id: session.user.id, email: session.user.email, role: membership.role }));
  if (visible && !visible.has(handoffId)) notFound();
  if (!project) notFound();
  const features = await roleFeaturesFor(workspaceId, membership.role);
  const versions = versionRows as ReviewVersionSummary[];
  if (!versions.length) {
    const projectHref = (await workspaceRouteSlugs(workspaceId)).project(projectId);
    return (
      <main className="grid h-dvh min-h-0 place-items-center overflow-y-auto bg-surface px-5 py-8 text-foreground">
        <section aria-labelledby="empty-handoff-title" className="w-full max-w-lg rounded-panel border border-border bg-surface p-5">
          <ForgetKeptHandoff id={handoffId} />
          <h1 className="text-lg font-semibold text-foreground" id="empty-handoff-title">{handoff.name}</h1>
          <p className="mt-2 text-sm leading-6 text-foreground-muted">No versions remain in this handoff. Capture a new Figma snapshot to continue.</p>
          <div className="mt-5"><HandoffSetupForm mode="handoff" input={{ workspaceId, projectId, handoffs: [{ id: handoffId, name: handoff.name }], initialHandoffId: handoffId, latestVersionLabel: null }} /></div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <Link className="dial-button min-h-9 px-3 py-2 text-xs" href={projectHref}>Back to project</Link>
            {canManageHandoffs ? <DeleteHandoffButton
              endpoint={`/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/handoffs/${encodeURIComponent(handoffId)}`}
              handoffName={handoff.name}
              returnHref={projectHref}
            /> : null}
          </div>
        </section>
      </main>
    );
  }

  const comparisonSearch = new URLSearchParams();
  for (const key of ["compare", "compareFrom", "compareTo", "compareFrame", "compareMode"] as const) {
    const value = firstQueryValue(query[key]);
    // Versions are named by slug (`2.0.5`) or, in older links, by id.
    const resolved = key === "compareFrom" || key === "compareTo" ? findVersionBySlug(versions, value)?.id : value;
    if (resolved) comparisonSearch.set(key, resolved);
  }
  const parsedCompareRouteState = parseCompareRouteState(comparisonSearch);
  const initialCompareRouteState: CompareRouteState | null = parsedCompareRouteState &&
    versions.some((entry) => entry.id === parsedCompareRouteState.fromVersionId) &&
    versions.some((entry) => entry.id === parsedCompareRouteState.toVersionId)
    ? parsedCompareRouteState
    : null;
  const requestedVersionId = findVersionBySlug(versions, firstQueryValue(query.v) ?? firstQueryValue(query.versionId))?.id ?? initialCompareRouteState?.toVersionId;
  const selectedVersion = versions.find((version) => version.id === requestedVersionId) ?? versions[0];
  const version = (await getCanvasVersion({ workspaceId, versionId: selectedVersion.id }));
  if (!version || version.handoffId !== handoffId) notFound();

  const visualOnly = version.visualOnly;
  const captureScope = !visualOnly
    ? formatFigmaCaptureScope((version.snapshot as SnapshotEnvelope).sourceMetadata.captureScope)
    : null;
  const nodeCount = !visualOnly
    ? (version.snapshot as SnapshotEnvelope).frames.reduce((count, frame) => count + frame.nodes.length, 0)
    : 0;
  const canCreateVersion = true;
  // Opening the newest version clears this person's "New version" badge for the handoff.
  const markSeen = versions[0] && selectedVersion.id === versions[0].id
    ? () => markHandoffSeen({ userId: session.user.id, workspaceId, handoffId, latestVersionId: versions[0].id })
    : () => markHandoffVisited({ userId: session.user.id, workspaceId, handoffId, versionId: selectedVersion.id });
  const routes = await workspaceRouteSlugs(workspaceId);
  const routePath = routes.handoff(projectId, handoffId);
  const versionSlugs = assignVersionSlugs(versions);
  const versionHref = (versionId: string) => routePath + "?v=" + encodeURIComponent(versionSlugs.get(versionId) ?? versionId);
  const dockPanels = {
    version: canCreateVersion ? (
      <div className="space-y-3">
        <VersionDetails
          archived={Boolean(handoff.archivedAt)}
          canPublish={canManageHandoffs}
          captureScope={captureScope}
          nodeCount={nodeCount}
          publishedVersionId={handoff.publishedVersionId}
          version={{
            id: selectedVersion.id,
            versionLabel: selectedVersion.versionLabel,
            releaseNote: version.releaseNote,
            source: version.source,
            capturedAt: String(version.capturedAt),
            sourceRevisionId: version.sourceRevisionId ?? null,
            contentHash: version.contentHash,
          }}
          versionHref={versionHref}
          versions={versions}
          visualOnly={visualOnly}
          timeline={
            <Suspense fallback={<p className="mt-3 text-[11px] text-foreground-subtle">Loading history…</p>}>
              <VersionTimeline
                currentId={selectedVersion.id}
                publishedVersionId={handoff.publishedVersionId}
                versionHref={versionHref}
                versions={versions.map(({ id, versionLabel, releaseNote, createdAt, createdBy, compareBaseVersionId }) => ({ id, versionLabel, releaseNote, createdAt: String(createdAt), createdBy, compareBaseVersionId: compareBaseVersionId ?? null }))}
              />
            </Suspense>
          }
        />
        <ChangelogPanel
          endpoint={`/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/handoffs/${encodeURIComponent(handoffId)}/changelog`}
          versions={versions.map(({ id, versionLabel, createdAt, compareBaseVersionId }) => ({ id, versionLabel, createdAt: String(createdAt), compareBaseVersionId: compareBaseVersionId ?? null }))}
          selectedVersionId={selectedVersion.id}
          versionHrefPrefix={routePath}
          mcp={{ projectId, handoffId, handoffName: handoff.name, integrationsHref: `/integrations` }}
        />
      </div>
    ) : null,
    addVersion: canManageHandoffs
      ? <HandoffSetupForm mode="handoff" input={{ workspaceId, projectId, handoffs: [{ id: handoffId, name: handoff.name }], initialHandoffId: handoffId, latestVersionLabel: versions[0]?.versionLabel ?? null }} />
      : null,
  };

  // Phone swipe view: each screen's render, flagged when new or changed since the previous version.
  const assetsByKey = new Map(version.assets.map((asset) => [asset.assetKey, asset] as const));
  const previousVersionId = compareFromVersion(versions, version.id)?.id;
  const [, changedIds] = await Promise.all([
    markSeen(),
    previousVersionId
      ? changedFrameIdsBetween(previousVersionId, version.id).then(
          (ids) => new Set<string>(ids),
          // Without a comparison, no screen is flagged.
          () => new Set<string>(),
        )
      : new Set<string>(),
  ]);
  const mobileScreens: MobileScreen[] = (version.snapshot as SnapshotEnvelope).frames.flatMap((frame) => {
    const asset = assetsByKey.get(frame.renderAssetKey);
    if (!asset) return [];
    return [{
      id: frame.sourceFrameId,
      name: frame.name,
      imageUrl: `/api/assets/${encodeURIComponent(asset.objectKey)}`,
      width: asset.width ?? 390,
      height: asset.height ?? 844,
      changed: changedIds.has(frame.sourceFrameId),
    }];
  });

  return (
    <HandoffKeepAlive id={handoffId} path={routePath}>
    <div className="flex h-dvh min-h-0 flex-col overflow-hidden bg-surface text-foreground">
      <MobileReview
        backHref="/workspace"
        handoffName={handoff.name}
        motionEndpoint={`/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/handoffs/${encodeURIComponent(handoffId)}/versions/${encodeURIComponent(version.id)}/motion`}
        screens={mobileScreens}
        versionLabel={version.versionLabel}
      />
      <NewVersionNotice
        endpoint={`/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/handoffs/${encodeURIComponent(handoffId)}/versions/latest`}
        knownLatestVersionId={versions[0].id}
        versionHref={routePath}
      />
      <HandoffTabs
        current={{ id: handoffId, href: routePath, title: handoff.name, project: project.name }}
        homeHref="/workspace"
      />
      <div className="flex min-h-0 flex-1 flex-col">
      <MentionProvider endpoint={`/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/handoffs/${encodeURIComponent(handoffId)}/mentionable`}>
      <HandoffReviewSurface
        // A new version starts with a fresh canvas, as a page load did.
        key={version.id}
        workspaceId={workspaceId}
        projectId={projectId}
        handoffId={handoffId}
        projectName={project.name}
        projectHref={routes.project(projectId)}
        handoffName={handoff.name}
        versions={versions}
        selectedVersion={version}
        initialCompareRouteState={initialCompareRouteState}
        versionHrefPrefix={routePath}
        reviewHref={handoff.reviewShareId ? reviewPath({ ...handoff, reviewShareId: handoff.reviewShareId }) : null}
        reviewShareId={handoff.reviewShareId}
        publishedVersionId={handoff.publishedVersionId}
        canManageIntegrations={true}
        canManageSharing={canManageHandoffs}
        canAnnotate={canManageHandoffs}
        canComment
        canUseLocalPreview={true}
        team={team}
        dockPanels={dockPanels}
        features={features}
      />
      </MentionProvider>
      </div>
    </div>
    </HandoffKeepAlive>
  );
}
