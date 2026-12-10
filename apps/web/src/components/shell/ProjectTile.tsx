import Link from "next/link";
import type { ReactNode } from "react";
import { Avatar } from "@/src/components/Avatar";
import { LocalTime } from "@/src/components/LocalTime";
import type { FolderTheme } from "./folder-theme";

/** The project's logo, or its initial on a glass tile. */
function TileMark({ src, name }: { src?: string | null; name: string }) {
  return (
    <span className="project-tile-mark" data-logo={src ? "" : undefined}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- a small authenticated icon served by our own API
        <img alt="" src={src} />
      ) : (name.trim()[0] ?? "?").toUpperCase()}
    </span>
  );
}

const twoDigits = (count: number) => String(count).padStart(2, "0");

/**
 * A project as a card, unlike a handoff's (one screen on a neutral panel): a band of gradient in
 * the project's colour carrying its logo, under a dark folder-shaped panel with the name, when it
 * last changed, and how many handoffs and versions it holds.
 */
export function ProjectTile({ href, name, theme, logo, contributors, updatedAt, badge, actions, subtitle, handoffCount, versionCount }: {
  href: string;
  name: string;
  theme: FolderTheme;
  /** The project's uploaded logo. */
  logo?: string | null;
  contributors: Array<{ name: string; image: string | null }>;
  updatedAt: string | null;
  /** Beside the logo, such as "2 new versions". */
  badge?: ReactNode;
  /** Pin and more buttons, shown on hover. */
  actions?: ReactNode;
  /** Replaces "Updated …" under the name, such as the Playground's description. */
  subtitle?: ReactNode;
  handoffCount: number;
  versionCount: number;
}) {
  return (
    <article className="project-tile" data-theme={theme}>
      <div className="project-tile-inner">
        <div aria-hidden="true" className="project-tile-band">
          <span className="project-tile-glow" />
          <span className="project-tile-streak" />
        </div>
        <span className="project-tile-logo">
          {badge ? <span className="project-tile-badge">{badge}</span> : null}
          <TileMark name={name} src={logo} />
        </span>
        <div className="project-tile-panel">
          {/* The name sits in the folder's tab; everything else below the step, at full width. */}
          <h3 className="project-tile-name"><Link className="project-tile-link" href={href}>{name}</Link></h3>
          <div className="project-tile-info">
            <p className="project-tile-subtitle">
              {subtitle ?? (updatedAt ? <>Updated <LocalTime format="ago" iso={updatedAt} /></> : "No handoffs yet")}
            </p>
            {contributors.length ? (
              <span className="project-tile-faces">
                {contributors.map((person) => <Avatar key={person.name} name={person.name} size={20} src={person.image} />)}
              </span>
            ) : null}
          </div>
          <div className="project-tile-figures">
            <p><span className="project-tile-count">{twoDigits(handoffCount)}</span> <span className="project-tile-unit">{handoffCount === 1 ? "Handoff" : "Handoffs"}</span></p>
            <p className="project-tile-versions">{versionCount} {versionCount === 1 ? "Version" : "Versions"}</p>
          </div>
        </div>
      </div>
      <Link aria-hidden="true" className="project-tile-hit" href={href} tabIndex={-1} />
      {actions ? <div className="project-tile-actions">{actions}</div> : null}
    </article>
  );
}
