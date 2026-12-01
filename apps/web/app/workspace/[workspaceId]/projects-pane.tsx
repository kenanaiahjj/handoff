import type { ReactNode } from "react";
import Link from "next/link";
import { ProjectActions } from "@/src/components/shell/ProjectActions";
import { CreateProjectForm } from "../workspace-actions";
import { NewVersionBadge } from "@/src/components/shell/NewVersionBadge";
import { ProjectIcon } from "@/src/components/shell/ProjectIcon";
import { ProjectPinButton } from "@/src/components/shell/ProjectPinButton";
import { PanelDialog } from "@/src/components/shell/PanelDialog";
import { ProjectGrid } from "@/src/components/shell/ProjectGrid";

export type ProjectCard = {
  id: string;
  name: string;
  createdAt: string;
  handoffCount: number;
  versionCount: number;
  /** Newest version in any of its handoffs. */
  updatedAt?: string | null;
};

export function ProjectsPane({ workspaceId, projects: unsorted, canManage = true, newCounts = {}, iconVersions = {}, pinnedIds = [], previews = new Map(), slugs = new Map(), pageTitle = false, actions = null, notice = null, lead = null }: {
  workspaceId: string;
  projects: ProjectCard[];
  canManage?: boolean;
  /** Handoffs per project whose newest version this person has not opened. */
  newCounts?: Record<string, number>;
  /** Projects with an uploaded icon: id → content fingerprint. */
  iconVersions?: Record<string, string>;
  /** Project ids this person pinned, oldest first; pinned projects sort to the top. */
  pinnedIds?: string[];
  /** Up to three screen images per project, newest handoff first. */
  previews?: Map<string, string[]>;
  /** Project id → readable address segment. */
  slugs?: Map<string, string>;
  /** The pane heading is the page's title (the dashboard has no other heading). */
  pageTitle?: boolean;
  /** More buttons beside New project. */
  actions?: ReactNode;
  /** Shown between the heading and the cards. */
  notice?: ReactNode;
  /** A section above the cards (such as Recent); the cards then get an "All projects" heading. */
  lead?: ReactNode;
}) {
  const pinned = new Set(pinnedIds);
  const projects = unsorted;
  return (
    <section aria-labelledby="projects-title" className="min-w-0" id="projects">
      <div className="mb-3 flex min-h-9 items-center gap-2">
        {pageTitle
          ? <h1 className="text-[20px] font-semibold leading-tight tracking-[-0.035em] text-foreground" id="projects-title">Projects</h1>
          : <h2 className="text-[14px] font-semibold text-foreground" id="projects-title">Projects</h2>}
        <span className="font-mono text-[11px] text-foreground-subtle">{projects.length}</span>
        {canManage || actions ? (
          <span className="ml-auto flex items-center gap-2">
            {actions}
            {canManage ? <PanelDialog
              icon={<svg aria-hidden="true" className="size-3.5" fill="none" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10" stroke="currentColor" strokeLinecap="round" strokeWidth="1.6" /></svg>}
              label="New project"
              labelledBy="new-project-title"
              primary
            >
              <section aria-labelledby="new-project-title" className="workspace-pane p-5">
                <h2 className="text-[15px] font-semibold text-foreground" id="new-project-title">New project</h2>
                <div className="mt-4"><CreateProjectForm autoFocus workspaceId={workspaceId} /></div>
              </section>
            </PanelDialog> : null}
          </span>
        ) : null}
      </div>
      {notice ? <div className="mb-4">{notice}</div> : null}
      {lead}
      {lead && projects.length ? <h2 className="mb-3 text-[13px] font-semibold text-foreground">All projects</h2> : null}
      {projects.length ? null : canManage ? <FirstSteps workspaceId={workspaceId} /> : (
        <p className="workspace-empty-state mb-3 py-7 text-[12px]">Nothing has been shared with you yet. When a designer invites you to a handoff, its project appears here. Until then, try the Playground.</p>
      )}
      <ProjectGrid
        items={projects.map((project) => {
          const images = previews.get(project.id) ?? [];
          const iconSrc = iconVersions[project.id] ? `/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(project.id)}/icon?v=${iconVersions[project.id]}` : null;
          return {
            id: project.id,
            name: project.name,
            createdAt: project.createdAt,
            updatedAt: project.updatedAt ?? null,
            pinOrder: pinnedIds.indexOf(project.id),
            card: (
              <article className="handoff-card group relative flex h-full flex-col overflow-hidden">
                <div className="handoff-card-preview project-card-preview relative aspect-[16/9] overflow-hidden">
                  {images.length ? (
                    <span aria-hidden="true" className="project-card-stack" data-count={images.length}>
                      {images.map((key) => (
                        // eslint-disable-next-line @next/next/no-img-element -- served by our asset route with its own caching.
                        <img alt="" decoding="async" key={key} loading="lazy" src={`/api/assets/${encodeURIComponent(key)}`} />
                      ))}
                    </span>
                  ) : (
                    <span className="absolute inset-0 grid place-items-center">
                      <ProjectIcon name={project.name} size={56} src={iconSrc} />
                    </span>
                  )}
                  {newCounts[project.id] ? (
                    <span className="absolute left-2.5 top-2.5"><NewVersionBadge label={newCounts[project.id] === 1 ? "1 new version" : `${newCounts[project.id]} new versions`} /></span>
                  ) : null}
                </div>
                <div className="flex flex-1 items-center gap-3 px-4 pb-3.5 pt-3">
                  <ProjectIcon name={project.name} size={32} src={iconSrc} />
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-[15px] font-semibold leading-5 tracking-[-0.01em] text-foreground">
                      <Link className="handoff-card-link focus-visible:outline-none" href={`/projects/${slugs.get(project.id) ?? project.id}`}>{project.name}</Link>
                    </h3>
                    <p className="mt-0.5 truncate text-[12px] text-foreground-subtle">
                      {project.handoffCount} {project.handoffCount === 1 ? "handoff" : "handoffs"} · {project.versionCount} {project.versionCount === 1 ? "version" : "versions"}
                    </p>
                  </div>
                </div>
                <div className="handoff-card-actions absolute right-2 top-2 z-10 flex items-center">
                  <ProjectPinButton pinned={pinned.has(project.id)} projectId={project.id} projectName={project.name} />
                  {canManage ? (
                    <ProjectActions afterDeleteHref={`/workspace`} handoffCount={project.handoffCount} projectId={project.id} projectName={project.name} workspaceId={workspaceId} />
                  ) : null}
                </div>
              </article>
            ),
          };
        })}
        trailing={<li><PlaygroundCard /></li>}
      />
    </section>
  );
}

/** The shared sample project everyone can open, view-only (see app/playground). */
function PlaygroundCard() {
  return (
    <article className="handoff-card group relative flex h-full flex-col overflow-hidden">
      <div className="handoff-card-preview project-card-preview relative aspect-[16/9] overflow-hidden">
        {/* eslint-disable-next-line @next/next/no-img-element -- a small static image written by scripts/playground/build.mjs. */}
        <img alt="" className="absolute inset-0 size-full object-cover object-left" decoding="async" loading="lazy" src="/playground-preview.png" />
        <span className="handoff-card-status absolute left-2.5 top-2.5" data-tone="sample"><span aria-hidden="true" className="handoff-card-status-dot" />Sample</span>
      </div>
      <div className="flex flex-1 items-center gap-3 px-4 pb-3.5 pt-3">
        <ProjectIcon name="Playground" size={32} src={null} />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[15px] font-semibold leading-5 tracking-[-0.01em] text-foreground">
            <Link className="handoff-card-link focus-visible:outline-none" href="/playground">Playground</Link>
          </h3>
          <p className="mt-0.5 truncate text-[12px] text-foreground-subtle">Try Review changes, Compare and Inspect on a sample app</p>
        </div>
      </div>
    </article>
  );
}

/**
 * A new workspace's first view: the three steps from nothing to a reviewable handoff, with the first
 * one as the call to action, instead of a one-line "no projects yet".
 */
function FirstSteps({ workspaceId }: { workspaceId: string }) {
  const steps = [
    { title: "Create a project", body: "One per product or client. Handoffs for each flow or feature live inside it." },
    { title: "Capture from Figma", body: "Add a handoff, then send frames from the Figma plugin with a one-time token." },
    { title: "Publish and share", body: "Send developers and reviewers a link, or invite them to the workspace." },
  ];
  return (
    <section aria-labelledby="first-steps-title" className="first-steps mb-6 rounded-[14px] border border-white/[0.07] bg-white/[0.02] p-5 sm:p-6">
      <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#ff8a3d]">Get started</p>
      <h2 className="mt-1 text-[17px] font-semibold tracking-[-0.02em] text-foreground" id="first-steps-title">Your first handoff in three steps</h2>
      <ol className="mt-5 grid gap-3 sm:grid-cols-3">
        {steps.map((step, index) => (
          <li className="rounded-[10px] border border-white/[0.06] bg-black/20 p-4" key={step.title}>
            <span aria-hidden="true" className="grid size-6 place-items-center rounded-full bg-white/[0.06] font-mono text-[11px] text-foreground">{index + 1}</span>
            <h3 className="mt-3 text-[13px] font-semibold text-foreground">{step.title}</h3>
            <p className="mt-1 text-[12px] leading-[1.5] text-foreground-subtle">{step.body}</p>
          </li>
        ))}
      </ol>
      <div className="mt-5 max-w-[420px]">
        <CreateProjectForm workspaceId={workspaceId} />
      </div>
    </section>
  );
}
