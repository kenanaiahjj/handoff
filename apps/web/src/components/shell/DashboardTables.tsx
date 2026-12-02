import Link from "next/link";
import { Avatar } from "@/src/components/Avatar";
import { LocalTime } from "@/src/components/LocalTime";
import { NewVersionBadge } from "@/src/components/shell/NewVersionBadge";
import { workspaceRoleLabel } from "@/src/lib/team-roles";
import type { DashboardHandoff, Handoffer } from "@/src/server/services/dashboard";
import { folderSwatch, folderThemeFor } from "./folder-theme";

function HandoffGlyph({ color, logo }: { color: string; logo: string | null }) {
  if (logo) {
    return (
      <span aria-hidden="true" className="dash-row-icon" data-logo="">
        {/* eslint-disable-next-line @next/next/no-img-element -- a small authenticated icon served by our own API */}
        <img alt="" src={logo} />
      </span>
    );
  }
  return (
    <span aria-hidden="true" className="dash-row-icon" style={{ ["--folder" as string]: color }}>
      <svg fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" viewBox="0 0 20 20"><rect height="13" rx="2" width="11" x="4.5" y="3.5" /><path d="M7.5 7.5h5M7.5 10.5h5M7.5 13.5h3" /></svg>
    </span>
  );
}

/** The newest handoffs across the workspace, like files in a folder: what changed, where, and who sent it. */
export function RecentHandoffsTable({ handoffs, hrefFor, projectHref, updatedIds }: {
  handoffs: DashboardHandoff[];
  hrefFor: (handoff: DashboardHandoff) => string;
  projectHref: (projectId: string) => string;
  updatedIds: Set<string>;
}) {
  return (
    <section aria-labelledby="recent-handoffs-title" className="dash-section">
      <div className="dash-section-head">
        <h2 className="dash-section-title" id="recent-handoffs-title">Recent handoffs</h2>
        <Link className="dash-section-link" href="/activity">See all activity</Link>
      </div>
      {handoffs.length ? (
        <div className="dash-table" role="table" aria-labelledby="recent-handoffs-title">
          <div className="dash-table-head" role="row">
            <span role="columnheader">Name</span>
            <span className="max-md:hidden" role="columnheader">Project</span>
            <span className="max-sm:hidden" role="columnheader">Updated</span>
            <span className="max-lg:hidden" role="columnheader">Added by</span>
          </div>
          {handoffs.map((handoff) => (
            <div className="dash-table-row" key={handoff.handoffId} role="row">
              <span className="flex min-w-0 items-center gap-3" role="cell">
                <HandoffGlyph color={folderSwatch[folderThemeFor(handoff.projectId, handoff.projectColor, false, handoff.projectLogoColor)]} logo={handoff.projectLogoUrl} />
                <span className="min-w-0">
                  <span className="flex min-w-0 items-center gap-2">
                    <Link className="dash-row-link truncate" href={hrefFor(handoff)}>{handoff.handoffName}</Link>
                    {updatedIds.has(handoff.handoffId) ? <NewVersionBadge label="New" /> : null}
                  </span>
                  <span className="block truncate text-[11.5px] text-foreground-subtle">{handoff.versionLabel} · {handoff.versionCount} {handoff.versionCount === 1 ? "version" : "versions"}<span className="md:hidden"> · {handoff.projectName}</span></span>
                </span>
              </span>
              <span className="min-w-0 max-md:hidden" role="cell">
                <Link className="dash-project-pill" href={projectHref(handoff.projectId)} style={{ ["--folder" as string]: folderSwatch[folderThemeFor(handoff.projectId, handoff.projectColor, false, handoff.projectLogoColor)] }}>
                  <i aria-hidden="true" /><span className="truncate">{handoff.projectName}</span>
                </Link>
              </span>
              <span className="text-[12.5px] tabular-nums text-foreground-muted max-sm:hidden" role="cell"><LocalTime format="ago" iso={handoff.updatedAt} /></span>
              <span className="flex min-w-0 items-center gap-2 max-lg:hidden" role="cell">
                {handoff.addedByName ? <><Avatar name={handoff.addedByName} size={24} src={handoff.addedByImage} /><span className="truncate text-[12.5px] text-foreground-muted">{handoff.addedByName}</span></> : <span className="text-[12.5px] text-foreground-subtle">—</span>}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="workspace-empty-state py-7 text-[12px]">No handoffs yet. Capture one from Figma and it shows up here.</p>
      )}
    </section>
  );
}

/** The people sending handoffs: who publishes, how much, and when they last did. */
export function HandoffersList({ people }: { people: Handoffer[] }) {
  if (!people.length) return null;
  return (
    <section aria-labelledby="handoffers-title" className="dash-section">
      <div className="dash-section-head">
        <h2 className="dash-section-title" id="handoffers-title">Handoffers</h2>
        <Link className="dash-section-link" href="/team">Team</Link>
      </div>
      <ul className="dash-people">
        {people.map((person) => (
          <li className="dash-person" key={person.userId}>
            <Avatar name={person.name} size={40} src={person.image} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] font-medium text-foreground">{person.name}</span>
              <span className="block truncate text-[11.5px] text-foreground-subtle">{person.role ? workspaceRoleLabel(person.role) : "Former member"} · last sent <LocalTime format="ago" iso={person.lastPublishedAt} /></span>
            </span>
            <span className="dash-person-stats">
              <span><b>{person.handoffCount}</b> {person.handoffCount === 1 ? "handoff" : "handoffs"}</span>
              <span><b>{person.versionCount}</b> {person.versionCount === 1 ? "version" : "versions"}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
