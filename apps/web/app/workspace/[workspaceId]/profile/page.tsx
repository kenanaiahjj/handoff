import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getSessionForHeaders } from "@/src/server/auth-session";
import { getDatabase } from "@/src/server/db";
import { listProjects } from "@/src/server/repositories/projects";
import { getProfile } from "@/src/server/services/profiles";
import { canSeeWholeWorkspace, filterProjectsForViewer } from "@/src/server/services/review-visibility";
import { WorkspaceShell } from "@/src/components/shell/WorkspaceShell";
import { createWorkspaceNavigation } from "@/src/components/shell/workspace-navigation";
import { ProfileForm } from "@/src/components/profile/ProfileForm";
import { PreferencesForm } from "@/src/components/profile/PreferencesForm";
import { inviteRoleLabel, isJobRole, memberRoleLabel, workspaceRoleDetails } from "@/src/lib/team-roles";

export const instant = false;

type ProfilePageProps = { params: Promise<{ workspaceId: string }> };

/** Your own profile: photo, name, and what your team sees next to your comments. */
export default async function ProfilePage({ params }: ProfilePageProps) {
  const session = await getSessionForHeaders(await headers());
  if (!session) redirect("/sign-in");
  const { workspaceId } = await params;
  const workspace = (await getDatabase()
    .prepare(
      `SELECT workspace.id, workspace.name, workspace_membership.role
       FROM workspace JOIN workspace_membership ON workspace_membership.workspace_id = workspace.id
       WHERE workspace.id = ? AND workspace_membership.user_id = ?`,
    )
    .get(workspaceId, session.user.id)) as { id: string; name: string; role: string } | undefined;
  if (!workspace) notFound();
  const profile = await getProfile(session.user.id);
  if (!profile) notFound();
  const viewer = { id: session.user.id, email: session.user.email, role: workspace.role };
  const projects = await filterProjectsForViewer(
    workspaceId,
    viewer,
    (await listProjects(workspaceId)) as Array<{ id: string; name: string; handoffCount: number; versionCount: number }>,
  );
  const roleDetail = workspaceRoleDetails.find((detail) => detail.role === workspace.role);
  // One role: what they do. Owners also keep their job (if they picked one) as a second chip.
  const roleLabel = memberRoleLabel(workspace.role, profile.jobRole);
  const jobLabel = workspace.role === "owner" && isJobRole(profile.jobRole) ? inviteRoleLabel(profile.jobRole) : null;

  return (
    <WorkspaceShell
      user={{ name: session.user.name, email: session.user.email, image: session.user.image ?? null }}
      workspace={workspace}
      navSections={await createWorkspaceNavigation({ workspaceId, companyName: workspace.name, isOwner: workspace.role === "owner", projects, page: "profile", canManage: canSeeWholeWorkspace(workspace.role) })}
      breadcrumbs={[{ label: "Profile" }]}
    >
      <main className="mx-auto w-full max-w-2xl px-5 py-7 sm:px-8 sm:py-9">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">Profile</h1>
        <p className="mt-2 text-sm leading-6 text-foreground-muted">How you appear to your team on comments, mentions and the team list.</p>
        <section aria-label="Edit profile" className="workspace-pane mt-6 p-5 sm:p-7">
          <ProfileForm identity={{ roleLabel, roleSummary: roleDetail?.summary ?? null, jobLabel }} initial={profile} submitLabel="Save changes" />
        </section>
        <section aria-label="Preferences" className="workspace-pane mt-4 scroll-mt-20 p-5 sm:p-7" id="preferences">
          <PreferencesForm />
        </section>
      </main>
    </WorkspaceShell>
  );
}
