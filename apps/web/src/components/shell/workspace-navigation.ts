import { getDatabase } from "@/src/server/db";
import { workspaceRouteSlugs } from "@/src/server/services/route-slugs";
import { listNavHandoffs } from "@/src/server/services/dashboard";
import { projectIconUrl, projectIconVersions, projectLogoThemes } from "@/src/server/services/project-icons";
import { folderSwatch, folderThemeFor } from "./folder-theme";
import { workspaceLogoUrl } from "@/src/server/services/workspace-settings";
import type { WorkspaceNavSection } from "./WorkspaceShell";

type WorkspaceNavigationProject = { id: string; name: string; handoffCount?: number; folderColor?: string | null };
type WorkspacePage = "overview" | "projects" | "project" | "integrations" | "team" | "profile" | "activity" | "settings" | "handbook";

export async function createWorkspaceNavigation({
  workspaceId,
  companyName,
  projects,
  page,
  activeProjectId,
  activeHandoffId,
  canManage = false,
  isOwner = false,
}: {
  workspaceId: string;
  /** The team's name, e.g. "Asbir Tech", shown above the main links. */
  companyName?: string;
  projects: WorkspaceNavigationProject[];
  page: WorkspacePage;
  activeProjectId?: string;
  /** The open handoff, highlighted in its project's folder. */
  activeHandoffId?: string;
  /** Owners and designers also get the Team page. */
  canManage?: boolean;
  /** Owners also get workspace Settings. */
  isOwner?: boolean;
}): Promise<WorkspaceNavSection[]> {
  const [logo, routes, handoffs, iconVersions, logoThemes] = await Promise.all([
    (getDatabase().prepare("SELECT substr(sha256, 1, 12) AS version FROM workspace_logo WHERE workspace_id = ?").get(workspaceId) as Promise<{ version: string } | undefined>).catch(() => undefined),
    projects.length ? workspaceRouteSlugs(workspaceId) : null,
    // Reviewers see only some handoffs, so their folders don't open; designers and owners see them all.
    projects.length && canManage ? listNavHandoffs(workspaceId).catch(() => []) : Promise.resolve([]),
    projects.length ? projectIconVersions(workspaceId).catch(() => ({} as Record<string, string>)) : Promise.resolve({} as Record<string, string>),
    projects.length ? projectLogoThemes(workspaceId).catch(() => ({} as Record<string, string>)) : Promise.resolve({} as Record<string, string>),
  ]);
  return [
    {
      label: companyName ?? "Main",
      // The workspace card at the top of the sidebar shows the name and logo.
      hideLabel: true,
      imageUrl: workspaceLogoUrl(workspaceId, logo?.version),
      items: [
        { label: "Home", href: `/workspace`, icon: "home", active: page === "overview" || page === "projects" },
        { label: "Activity", href: `/activity`, icon: "activity" as const, active: page === "activity" },
        ...(canManage ? [{ label: "Team", href: `/team`, icon: "users" as const, active: page === "team" }] : []),
        { label: "Integrations", href: `/integrations`, icon: "plug" as const, active: page === "integrations" },
        { label: "Naming handbook", href: `/handbook`, icon: "book" as const, active: page === "handbook" },
        ...(isOwner ? [{ label: "Settings", href: `/settings`, icon: "settings" as const, active: page === "settings" }] : []),
      ],
    },
    ...(projects.length && routes
      ? [{
          label: "Projects",
          items: [],
          tree: projects.map((project) => {
            const children = handoffs.filter((handoff) => handoff.projectId === project.id);
            return {
              id: project.id,
              label: project.name,
              href: routes.project(project.id),
              color: folderSwatch[folderThemeFor(project.id, project.folderColor, project.handoffCount === 0, logoThemes[project.id])],
              logo: projectIconUrl(workspaceId, project.id, iconVersions[project.id]),
              count: canManage ? children.length : project.handoffCount ?? 0,
              active: project.id === activeProjectId,
              children: children.map((handoff) => ({
                id: handoff.id,
                label: handoff.name,
                href: routes.handoff(project.id, handoff.id),
                count: handoff.versionCount,
                active: handoff.id === activeHandoffId,
              })),
            };
          }),
          showChildren: canManage,
        }]
      : []),
  ];
}
