import { getHandoff } from "../repositories/handoffs";
import { getVersion } from "../repositories/versions";

/**
 * `allowedHandoffIds` scopes a reviewer's token to the handoffs shared with them; `null` or
 * omitted means the token's creator can see the whole workspace. Hidden handoffs report the
 * same "not found" error as missing ones, so a token can't probe for what exists.
 */
export async function loadHandoff(workspaceId: string, projectId: string, handoffId: string, allowedHandoffIds?: Set<string> | null) {
  const handoff = (await getHandoff({ workspaceId, projectId, handoffId }));
  if (!handoff || (allowedHandoffIds && !allowedHandoffIds.has(handoffId))) throw new Error("Handoff not found in this workspace.");
  return handoff;
}

export async function loadVersion(
  workspaceId: string,
  input: { projectId: string; handoffId: string; versionId: string },
  allowedHandoffIds?: Set<string> | null,
) {
  (await loadHandoff(workspaceId, input.projectId, input.handoffId, allowedHandoffIds));
  const version = (await getVersion({ workspaceId, versionId: input.versionId }));
  if (!version || version.handoffId !== input.handoffId) {
    throw new Error("Version not found in this handoff.");
  }
  return version;
}

/** Loaders bound to one token's visibility, for use inside MCP tool handlers. */
export function scopedLoaders(allowedHandoffIds: Set<string> | null) {
  return {
    loadHandoff: async (workspaceId: string, projectId: string, handoffId: string) =>
      (await loadHandoff(workspaceId, projectId, handoffId, allowedHandoffIds)),
    loadVersion: async (workspaceId: string, input: { projectId: string; handoffId: string; versionId: string }) =>
      (await loadVersion(workspaceId, input, allowedHandoffIds)),
  };
}

const builderRoles = new Set(["owner", "designer", "developer"]);
const publisherRoles = new Set(["owner", "designer"]);

/**
 * What an AI client may do for someone with this workspace role: the same as that person in the
 * app. Anyone who can open a handoff can comment, draft changelogs and link tasks there;
 * recording which code builds a design and reporting build progress is for owners, designers and
 * developers, and publishing screens is for owners and designers. Applied to sign-ins and tokens alike, so a token loses scopes when its creator's
 * role changes.
 */
export function scopesForRole<T extends string>(role: string, requested: readonly T[]): T[] {
  return requested.filter((scope) => {
    if (scope === "implementation:write") return builderRoles.has(role);
    if (scope === "handoffs:write") return publisherRoles.has(role);
    return true;
  });
}
