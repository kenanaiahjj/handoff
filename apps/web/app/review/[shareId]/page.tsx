import { roleFeaturesFor } from "@/src/server/services/workspace-settings";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getSessionForHeaders } from "@/src/server/auth-session";
import { hasPendingHandoffReviewInvite, listVisiblePublishedReviewVersions, resolvePublishedReviewAccess } from "@/src/server/services/handoff-review-access";
import { getProject } from "@/src/server/repositories/projects";
import { listProjectTeam } from "@/src/server/services/project-access";
import { getCanvasVersion } from "@/src/server/services/version-canvas";
import { HandoffReviewSurface, type ReviewVersionSummary } from "@/src/components/canvas/HandoffReviewSurface";
import { parseCompareRouteState, type CompareRouteState } from "@/src/components/canvas/compare-state";
import { findVersionBySlug } from "@/src/lib/route-slugs";
import { parseReviewSegment, reviewPath as reviewLinkPath } from "@/src/lib/review-links";
import { getPublishedHandoffByShareId, getReviewShareIdByLinkCode } from "@/src/server/repositories/handoffs";
import { ReviewWelcome } from "@/src/components/canvas/ReviewWelcome";
import { reviewWelcomeCookie } from "@/src/components/canvas/review-welcome-state";

/**
 * Large captures (250 MB of JSON) take tens of seconds to verify, merge and store. 300 s is the
 * highest limit every Vercel plan accepts; on Pro it can be raised to 800 here.
 */
export const maxDuration = 300;

export const instant = false;

type PublishedReviewPageProps = {
  params: Promise<{ shareId: string }>;
  searchParams: Promise<{
    v?: string | string[];
    versionId?: string | string[];
    compare?: string | string[];
    compareFrom?: string | string[];
    compareTo?: string | string[];
    compareFrame?: string | string[];
    compareMode?: string | string[];
    invite?: string | string[];
  }>;
};

function firstQueryValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default async function PublishedReviewPage({ params, searchParams }: PublishedReviewPageProps) {
  const { shareId: segment } = await params;
  const query = await searchParams;
  // `/review/<handoff-name>-<code>`; older links name the share id itself.
  const parsedSegment = parseReviewSegment(segment);
  const shareId = (parsedSegment.code ? await getReviewShareIdByLinkCode(parsedSegment.code) : null) ?? parsedSegment.shareId;
  const published = await getPublishedHandoffByShareId(shareId);
  const canonicalPath = published ? reviewLinkPath(published) : null;
  if (canonicalPath && `/review/${segment}` !== canonicalPath) {
    // Old share-id links and renamed handoffs go to the current readable address, keeping the query.
    const fullQuery = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) fullQuery.append(key, item);
    }
    redirect(canonicalPath + (fullQuery.size ? `?${fullQuery}` : ""));
  }
  // `v` names a version by slug (`2.0.5`); older links use `versionId`.
  const requestedVersion = firstQueryValue(query.v) ?? firstQueryValue(query.versionId);
  const inviteToken = firstQueryValue(query.invite);
  const reviewPath = canonicalPath ?? `/review/${encodeURIComponent(shareId)}`;
  const redirectQuery = new URLSearchParams();
  for (const key of ["v", "versionId", "compare", "compareFrom", "compareTo", "compareFrame", "compareMode"] as const) {
    const value = firstQueryValue(query[key]);
    if (value) redirectQuery.set(key, value);
  }
  const redirectPath = reviewPath + (redirectQuery.toString() ? `?${redirectQuery.toString()}` : "");

  const requestHeaders = await headers();
  if (inviteToken) {
    redirect(`/api/review/${encodeURIComponent(shareId)}/access?invite=${encodeURIComponent(inviteToken)}&returnTo=${encodeURIComponent(redirectPath)}`);
  }
  const session = await getSessionForHeaders(requestHeaders);
  const hasPendingInvite = hasPendingHandoffReviewInvite(requestHeaders, shareId);
  const access = await resolvePublishedReviewAccess(shareId, requestHeaders);
  if (!access || !access.decision.allowed) {
    // Signed out (including link previews): always ask to sign in, so a pasted link never shows a
    // 404 and doesn't reveal whether the handoff exists or how it is shared.
    if (!session) {
      const signInQuery = new URLSearchParams(redirectQuery);
      if (inviteToken) signInQuery.set("invite", inviteToken);
      const signInPath = reviewPath + (signInQuery.toString() ? `?${signInQuery.toString()}` : "");
      redirect(`/sign-in?redirectTo=${encodeURIComponent(signInPath)}`);
    }
    notFound();
  }

  if (hasPendingInvite && access.decision.reason === "invite-link") {
    redirect(`/api/review/${encodeURIComponent(shareId)}/access?returnTo=${encodeURIComponent(redirectPath)}`);
  }

  const handoff = access.handoff;

  const project = (await getProject({ workspaceId: handoff.workspaceId, projectId: handoff.projectId }));
  if (!project) notFound();

  const versions = (await listVisiblePublishedReviewVersions(handoff)) as ReviewVersionSummary[];
  if (!versions.length) notFound();

  const comparisonSearch = new URLSearchParams();
  for (const key of ["compare", "compareFrom", "compareTo", "compareFrame", "compareMode"] as const) {
    const value = firstQueryValue(query[key]);
    const resolved = key === "compareFrom" || key === "compareTo" ? findVersionBySlug(versions, value)?.id : value;
    if (resolved) comparisonSearch.set(key, resolved);
  }
  const parsedCompareRouteState = parseCompareRouteState(comparisonSearch);
  const initialCompareRouteState: CompareRouteState | null = parsedCompareRouteState &&
    versions.some((entry) => entry.id === parsedCompareRouteState.fromVersionId) &&
    versions.some((entry) => entry.id === parsedCompareRouteState.toVersionId)
    ? parsedCompareRouteState
    : null;
  const selectedVersion = findVersionBySlug(versions, requestedVersion) ??
    versions.find((version) => version.id === initialCompareRouteState?.toVersionId) ??
    versions[0];
  if (!selectedVersion) notFound();

  // Signed-in or invited reviewers see the project team; anonymous link viewers don't get anyone's email.
  const [version, team, features] = await Promise.all([
    getCanvasVersion({ workspaceId: handoff.workspaceId, versionId: selectedVersion.id }),
    session || access.invite ? listProjectTeam(handoff.workspaceId, handoff.projectId).catch(() => null) : null,
    roleFeaturesFor(handoff.workspaceId, access.membershipRole),
  ]);
  if (!version || version.handoffId !== handoff.id) notFound();

  // First look at this version: a short welcome before the canvas. Deep links (a version or a
  // comparison in the URL) go straight to what they point at.
  const selectedIndex = versions.findIndex((entry) => entry.id === selectedVersion.id);
  const showWelcome = !requestedVersion && !initialCompareRouteState &&
    (await cookies()).get(reviewWelcomeCookie)?.value !== selectedVersion.id;

  const surface = (
      <HandoffReviewSurface
        workspaceId={handoff.workspaceId}
        projectId={handoff.projectId}
        handoffId={handoff.id}
        projectName={project.name}
        projectHref={reviewPath}
        handoffName={handoff.name}
        versions={versions}
        selectedVersion={version}
        initialCompareRouteState={initialCompareRouteState}
        versionHrefPrefix={reviewPath}
        reviewHref={reviewPath}
        reviewShareId={shareId}
        publicReviewShareId={shareId}
        publishedVersionId={handoff.publishedVersionId}
        canManageIntegrations={Boolean(session && access.membershipRole)}
        canManageSharing={false}
        canAnnotate={access.decision.canWrite}
        canComment={access.decision.canComment}
        commentIdentity={access.invite ? { label: access.invite.email, role: access.invite.role } : null}
        canUseLocalPreview={false}
        team={team}
        features={features}
      />
  );

  return (
    <main className="h-dvh min-h-0 overflow-hidden bg-surface text-foreground">
      {showWelcome ? (
        <ReviewWelcome
          canComment={access.decision.canComment}
          handoffName={handoff.name}
          previousVersionLabel={versions[selectedIndex + 1]?.versionLabel ?? null}
          projectName={project.name}
          publishedAt={selectedVersion.createdAt ?? null}
          releaseNote={selectedVersion.releaseNote ?? null}
          reviewPath={reviewPath}
          versionId={selectedVersion.id}
          versionLabel={selectedVersion.versionLabel}
        >
          {surface}
        </ReviewWelcome>
      ) : surface}
    </main>
  );
}
