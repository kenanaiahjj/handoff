import Link from "next/link";
import type { ReactNode } from "react";
import { Avatar } from "@/src/components/Avatar";
import { LocalTime } from "@/src/components/LocalTime";
import { folderSwatch, type FolderTheme } from "./folder-theme";

/** A project as one row of the list view: the same facts as its folder, laid out like the handoffs table. */
export function ProjectRow({ href, name, meta, theme, logo, contributors, updatedAt, badge, actions, chip }: {
  href: string;
  name: string;
  meta: string;
  theme: FolderTheme;
  logo?: string | null;
  contributors: Array<{ name: string; image: string | null }>;
  updatedAt: string | null;
  badge?: ReactNode;
  actions?: ReactNode;
  /** Replaces the updated time, such as "Sample". */
  chip?: ReactNode;
}) {
  return (
    <div className="dash-table-row" role="row" style={{ ["--folder" as string]: folderSwatch[theme] }}>
      <span className="flex min-w-0 items-center gap-3.5" role="cell">
        {logo ? (
          <span aria-hidden="true" className="dash-row-icon" data-logo="">
            {/* eslint-disable-next-line @next/next/no-img-element -- a small authenticated icon served by our own API */}
            <img alt="" src={logo} />
          </span>
        ) : (
          <span aria-hidden="true" className="dash-row-icon">
            <svg fill="currentColor" viewBox="0 0 20 20"><path d="M2.5 5.2c0-.9.7-1.6 1.6-1.6h3.6c.5 0 .9.2 1.2.5l1.1 1.2h5.9c.9 0 1.6.7 1.6 1.6v.6H2.5V5.2Z" opacity="0.6" /><path d="M2.5 7.1h15v7.6c0 .9-.7 1.6-1.6 1.6H4.1c-.9 0-1.6-.7-1.6-1.6V7.1Z" /></svg>
          </span>
        )}
        <span className="min-w-0">
          <span className="flex min-w-0 items-center gap-2">
            <Link className="dash-row-link truncate" href={href}>{name}</Link>
            {badge}
          </span>
          <span className="dash-row-meta"><span className="truncate">{meta}</span></span>
        </span>
      </span>
      <span className="flex min-w-0 max-md:hidden" role="cell">
        {contributors.length ? (
          <span className="project-row-faces">
            {contributors.map((person) => <Avatar className="dash-row-avatar" key={person.name} name={person.name} size={26} src={person.image} />)}
          </span>
        ) : <span className="text-[12.5px] text-foreground-subtle">—</span>}
      </span>
      <span className="dash-row-time max-sm:hidden" role="cell">
        {chip ?? (updatedAt ? <LocalTime format="ago" iso={updatedAt} /> : <span className="text-foreground-subtle">Empty</span>)}
      </span>
      <span className="project-row-actions" role="cell">{actions}</span>
    </div>
  );
}
