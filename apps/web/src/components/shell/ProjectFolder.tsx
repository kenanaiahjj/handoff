import Link from "next/link";
import type { ReactNode } from "react";
import { Avatar } from "@/src/components/Avatar";
import { LocalTime } from "@/src/components/LocalTime";
import type { FolderTheme } from "./folder-theme";

/** Which kind of folder a colour draws: papers behind frosted glass, a blue design-system folder, or a zipped one. */
function variantOf(theme: FolderTheme) {
  if (theme === "blue") return "cards";
  if (theme === "graphite") return "zip";
  return "docs";
}

function Doc({ className }: { className: string }) {
  return (
    <span className={`folder-doc ${className}`}>
      <span className="folder-doc-fold" />
      <span className="folder-doc-lines"><i /><i /><i /></span>
    </span>
  );
}

/**
 * A project drawn as a real folder. Documents stick out of a frosted front that shows who works in it
 * and when it last changed; blue folders hold colour and type cards, graphite ones are zipped shut.
 * Hovering lifts what's inside and tips the front open.
 */
export function ProjectFolder({ href, name, meta, theme, contributors, updatedAt, badge, actions, chip }: {
  href: string;
  name: string;
  meta: string;
  theme: FolderTheme;
  contributors: Array<{ name: string; image: string | null }>;
  updatedAt: string | null;
  /** On the front, top-left, such as "2 new versions". */
  badge?: ReactNode;
  /** Pin and more buttons, shown on hover. */
  actions?: ReactNode;
  /** Replaces the updated chip, such as "Sample". */
  chip?: ReactNode;
}) {
  const variant = variantOf(theme);
  const updated = chip ?? (updatedAt ? <span className="folder-chip"><span className="folder-chip-word">Updated </span><LocalTime format="ago" iso={updatedAt} /></span> : null);
  const initial = (name.trim()[0] ?? "a").toLowerCase();
  return (
    <article className="folder-card group" data-theme={theme} data-variant={variant}>
      <div aria-hidden="true" className="folder-art">
        <span className="folder-back" />
        {variant === "docs" ? (
          <>
            <Doc className="folder-doc-left" />
            <Doc className="folder-doc-right" />
          </>
        ) : null}
        {variant === "cards" ? (
          <>
            <span className="folder-card-chip folder-card-violet" />
            <span className="folder-card-chip folder-card-type">Aa</span>
            <span className="folder-card-chip folder-card-yellow" />
          </>
        ) : null}
        <span className="folder-front">
          <span className="folder-front-sheen" />
          {variant === "cards" ? (
            <>
              <span className="folder-glyph">{initial}</span>
              <span className="folder-glyph-rule" />
              {updated ? <span className="folder-front-top">{updated}</span> : null}
              {badge ? <span className="folder-badge">{badge}</span> : null}
            </>
          ) : variant === "zip" ? (
            <>
              <span className="folder-zip"><span className="folder-zip-pull" /><span className="folder-zip-teeth" /></span>
              {badge ? <span className="folder-badge">{badge}</span> : null}
              <span className="folder-front-row"><span />{updated}</span>
            </>
          ) : (
            <>
              {badge ? <span className="folder-badge">{badge}</span> : null}
              <span className="folder-front-row">
                {contributors.length ? (
                  <span className="folder-faces">
                    {contributors.map((person) => <Avatar className="folder-face" key={person.name} name={person.name} size={30} src={person.image} />)}
                  </span>
                ) : <span />}
                {updated}
              </span>
            </>
          )}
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
