import Link from "next/link";
import type { ReactNode } from "react";
import { Avatar } from "@/src/components/Avatar";
import { LocalTime } from "@/src/components/LocalTime";
import type { FolderTheme } from "./folder-theme";

/** The project's logo on the front, or its initial in the same glass tile when it has none. */
function FolderMark({ src, name }: { src?: string | null; name: string }) {
  return (
    <span className="folder-mark" data-logo={src ? "" : undefined}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- a small authenticated icon served by our own API
        <img alt="" src={src} />
      ) : (name.trim()[0] ?? "?").toUpperCase()}
    </span>
  );
}

/**
 * A project drawn as a closed folder in its colour. The frosted front holds the project's logo and
 * any news in its top corners, who works in it and when it last changed in its bottom ones.
 * Hovering lights the card in the folder's colour and tips the front open a little.
 */
export function ProjectFolder({ href, name, meta, theme, logo, contributors, updatedAt, badge, actions, chip }: {
  href: string;
  name: string;
  meta: string;
  theme: FolderTheme;
  /** The project's uploaded logo, shown on the front. */
  logo?: string | null;
  contributors: Array<{ name: string; image: string | null }>;
  updatedAt: string | null;
  /** On the front, top-left, such as "2 new versions". */
  badge?: ReactNode;
  /** Pin and more buttons, shown on hover. */
  actions?: ReactNode;
  /** Replaces the updated chip, such as "Sample". */
  chip?: ReactNode;
}) {
  const updated = chip ?? (updatedAt
    ? <span className="folder-chip"><span className="folder-chip-word">Updated&nbsp;</span><LocalTime format="ago" iso={updatedAt} /></span>
    : <span className="folder-chip" data-tone="quiet">Empty</span>);
  return (
    <article className="folder-card group" data-theme={theme}>
      <div aria-hidden="true" className="folder-art">
        <span className="folder-back" />
        <span className="folder-front">
          <span className="folder-front-sheen" />
          <span className="folder-front-lip" />
          {/* Four corners with the same margins: logo and news on top, people and time below. */}
          <span className="folder-front-row folder-front-top">
            <FolderMark name={name} src={logo} />
            {badge ? <span className="folder-badge">{badge}</span> : null}
          </span>
          <span className="folder-front-row folder-front-bottom">
            {contributors.length ? (
              <span className="folder-faces">
                {contributors.map((person) => <Avatar className="folder-face" key={person.name} name={person.name} size={30} src={person.image} />)}
              </span>
            ) : <span />}
            {updated}
          </span>
        </span>
      </div>
      <h3 className="folder-name">
        <Link className="folder-link" href={href}>{name}</Link>
      </h3>
      <p className="folder-meta">{meta}</p>
      {actions ? <div className="folder-actions">{actions}</div> : null}
    </article>
  );
}
