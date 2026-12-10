import type { AuthSession } from "../auth";
import { getSessionForHeaders } from "../auth-session";
import { getDatabase } from "../db";
import { getHandoffInviteByToken, getPublishedHandoffByShareId, listHandoffVersions } from "../repositories/handoffs";
import { getVersion, getVersionRecord } from "../repositories/versions";
import { versionsVisibleToReview } from "./published-review";
import { playgroundCopyOwner } from "./playground";
import { resolveHandoffReviewAccess, type HandoffInviteAccess, type HandoffReviewAccessDecision } from "./handoff-sharing";

export type PublishedReviewHandoff = NonNullable<Awaited<ReturnType<typeof getPublishedHandoffByShareId>>>;

export type PublishedReviewAccess = {
  handoff: PublishedReviewHandoff;
  session: AuthSession | null;
  membershipRole: string | null;
  inviteToken: string | null;
  invite: HandoffInviteAccess | null;
  decision: HandoffReviewAccessDecision;
};

export async function listVisiblePublishedReviewVersions(handoff: PublishedReviewHandoff) {
  const versions = (await listHandoffVersions({ workspaceId: handoff.workspaceId, handoffId: handoff.id })) as Array<{ id: string; versionLabel: string }>;
  return versionsVisibleToReview(versions, handoff.publishedVersionId);
}

export async function getVisiblePublishedReviewVersion(handoff: PublishedReviewHandoff, versionId: string) {
  if (!(await listVisiblePublishedReviewVersions(handoff)).some((version) => version.id === versionId)) return null;
  const version = (await getVersion({ workspaceId: handoff.workspaceId, versionId }));
  return version?.handoffId === handoff.id ? version : null;
}

/** Versions whose open comment threads a review link may carry onto the version it shows. */
export async function reviewCarryVersionIds(handoff: PublishedReviewHandoff) {
  return (await listVisiblePublishedReviewVersions(handoff)).map((version) => version.id);
}

/** Same check without loading the capture, for requests that don't read it. */
export async function getVisiblePublishedReviewVersionRecord(handoff: PublishedReviewHandoff, versionId: string) {
  if (!(await listVisiblePublishedReviewVersions(handoff)).some((version) => version.id === versionId)) return null;
  const version = (await getVersionRecord({ workspaceId: handoff.workspaceId, versionId }));
  return version?.handoffId === handoff.id ? version : null;
}

export function handoffReviewAccessCookieName(shareId: string) {
  const safeShareId = shareId.replace(/[^a-zA-Z0-9_-]/g, "_");
  return `asbir_review_${safeShareId}`;
}

export function handoffReviewPendingCookieName(shareId: string) {
  const safeShareId = shareId.replace(/[^a-zA-Z0-9_-]/g, "_");
  return `asbir_review_pending_${safeShareId}`;
}

function cookieValue(headers: Headers, name: string) {
  const cookies = headers.get("cookie");
  if (!cookies) return null;
  for (const entry of cookies.split(";")) {
    const separator = entry.indexOf("=");
    if (separator < 0 || entry.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(entry.slice(separator + 1).trim()) || null;
    } catch {
      return null;
    }
  }
  return null;
}

export function hasPendingHandoffReviewInvite(headers: Headers, shareId: string) {
  return Boolean(cookieValue(headers, handoffReviewPendingCookieName(shareId)));
}

export function getHandoffReviewInviteToken(headers: Headers, shareId: string) {
  return cookieValue(headers, handoffReviewAccessCookieName(shareId)) ??
    cookieValue(headers, handoffReviewPendingCookieName(shareId));
}

export async function resolvePublishedReviewAccess(
  shareId: string,
  headers: Headers,
  explicitInviteToken?: string | null,
): Promise<PublishedReviewAccess | null> {
  const handoff = (await getPublishedHandoffByShareId(shareId));
  if (!handoff) return null;

  const session = await getSessionForHeaders(headers);
  const membership = session
    ? (await getDatabase()
      .prepare("SELECT role FROM workspace_membership WHERE workspace_id = ? AND user_id = ?")
      .get(handoff.workspaceId, session.user.id)) as { role: string } | undefined
    : undefined;
  const inviteToken = explicitInviteToken || getHandoffReviewInviteToken(headers, shareId);
  const invite = inviteToken ? (await getHandoffInviteByToken(shareId, inviteToken)) : null;
  const role = membership?.role ?? null;

  // Someone's own Playground copy: they review it like a real handoff (comment, reply, resolve).
  if (session && (await playgroundCopyOwner(handoff)) === session.user.id) {
    return {
      handoff,
      session,
      membershipRole: null,
      inviteToken: null,
      invite: null,
      decision: { allowed: true, canWrite: true, canComment: true, reason: "playground-owner" },
    };
  }

  return {
    handoff,
    session,
    membershipRole: role,
    inviteToken,
    invite,
    decision: resolveHandoffReviewAccess({
      mode: handoff.sharingMode,
      isWorkspaceMember: Boolean(membership),
      isManager: role === "owner" || role === "designer",
      isAuthenticated: Boolean(session),
      sessionEmail: session?.user.email,
      invite,
      inviteToken,
    }),
  };
}
