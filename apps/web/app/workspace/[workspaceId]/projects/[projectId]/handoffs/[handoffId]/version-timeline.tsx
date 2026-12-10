import Link from "next/link";
import type { ReactNode } from "react";
import { getDatabase } from "@/src/server/db";
import { compareFromVersion, fixedInVersions } from "@/src/lib/compare-base";
import { screenChangesBetween } from "@/src/server/services/review-visibility";

type TimelineVersion = { id: string; versionLabel: string; releaseNote: string | null; createdAt: string; createdBy: string; compareBaseVersionId?: string | null };

/** How many versions get who-and-what details; older ones are listed plainly. */
const detailedCount = 12;
const day = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" });

function changesText(changes: { changed: number; added: number; removed: number }) {
  const parts = [
    changes.changed ? `${changes.changed} changed` : "",
    changes.added ? `${changes.added} added` : "",
    changes.removed ? `${changes.removed} removed` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : "No screen changes";
}

/**
 * The Versions tab's history as a timeline: each version with who captured it, how many screens
 * changed since the one before, and its release note. Streams in after the canvas (it reads every
 * version's screens), so it never holds the page up.
 */
export async function VersionTimeline({ versions, currentId, publishedVersionId, versionHref }: {
  versions: TimelineVersion[];
  currentId: string;
  publishedVersionId: string | null;
  versionHref: (versionId: string) => string;
}) {
  const detailed = versions.slice(0, detailedCount);
  const authorIds = [...new Set(detailed.map((version) => version.createdBy).filter(Boolean))];
  const [authors, changes] = await Promise.all([
    authorIds.length
      ? (getDatabase()
          .prepare(`SELECT id, name, image FROM "user" WHERE id IN (${authorIds.map(() => "?").join(", ")})`)
          .all(...authorIds) as Promise<{ id: string; name: string; image: string | null }[]>)
      : Promise.resolve([]),
    Promise.all(detailed.map((version) => {
      const previous = compareFromVersion(versions, version.id);
      return previous ? screenChangesBetween(previous.id, version.id).catch(() => null) : Promise.resolve(null);
    })),
  ]);
  const authorById = new Map(authors.map((author) => [author.id, author]));

  // Versions a "fixes a mistake" capture skipped sit tucked under the newest fix, like folder items.
  const fixedBy = fixedInVersions(versions);
  const tuckedUnder = new Map<string, TimelineVersion[]>();
  for (const version of versions) {
    const fix = fixedBy.get(version.id);
    if (fix) tuckedUnder.set(fix.id, [...(tuckedUnder.get(fix.id) ?? []), version]);
  }

  const renderVersion = (version: TimelineVersion) => {
    const index = versions.indexOf(version);
    const current = version.id === currentId;
    const author = index < detailedCount ? authorById.get(version.createdBy) : undefined;
    const change = index < detailedCount ? changes[index] : null;
    const isFirst = index === versions.length - 1;
    const comparedWith = version.compareBaseVersionId ? compareFromVersion(versions, version.id) : null;
    const fix = fixedBy.get(version.id);
    return (
      <li className="relative pl-5" key={version.id}>
        <span aria-hidden="true" className="version-timeline-dot absolute left-[3px] top-[11px] size-[7px] rounded-full" data-current={current || undefined} />
        <Link
          aria-current={current ? "page" : undefined}
          className={"block rounded-control px-2 py-1.5 transition-colors " + (current ? "bg-surface-raised" : "hover:bg-surface-raised/60")}
          href={versionHref(version.id)}
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className={"min-w-0 flex-1 truncate text-[12px] font-medium " + (current ? "text-foreground" : "text-foreground-muted")}>{version.versionLabel}</span>
            {version.id === publishedVersionId ? <span className="shrink-0 rounded-full bg-success/12 px-1.5 text-[10px] leading-4 text-success">Live</span> : null}
            {fix ? <span className="shrink-0 text-[10px] text-foreground-subtle">Fixed in {fix.versionLabel.split(" · ")[0]}</span> : null}
            {index === 0 ? <span className="shrink-0 text-[10px] text-foreground-subtle">Latest</span> : null}
          </span>
          <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[10.5px] text-foreground-subtle tabular-nums">
            {author ? (
              author.image
                // eslint-disable-next-line @next/next/no-img-element -- small avatar from the auth provider.
                ? <img alt="" className="size-3.5 shrink-0 rounded-full object-cover" src={author.image} />
                : <span aria-hidden="true" className="grid size-3.5 shrink-0 place-items-center rounded-full bg-white/10 text-[8px] font-semibold text-foreground">{author.name.charAt(0).toUpperCase()}</span>
            ) : null}
            <span className="truncate">
              {author ? `${author.name.split(" ")[0]} · ` : ""}
              {day.format(new Date(version.createdAt))}
              {comparedWith ? ` · Compared with ${comparedWith.versionLabel.split(" · ")[0]}` : ""}
              {change ? ` · ${changesText(change)}` : isFirst ? " · First capture" : ""}
            </span>
          </span>
          {version.releaseNote ? (
            <span className="mt-1 line-clamp-2 whitespace-pre-line text-[11px] leading-[1.45] text-foreground-muted">{version.releaseNote}</span>
          ) : null}
        </Link>
        {tuckedUnder.has(version.id) ? <TuckedVersions currentId={currentId} versions={tuckedUnder.get(version.id)!}>{renderVersion}</TuckedVersions> : null}
      </li>
    );
  };

  return (
    <ol className="version-timeline relative mt-3">
      {versions.filter((version) => !fixedBy.has(version.id)).map(renderVersion)}
    </ol>
  );
}

/** The versions a fix replaced, collapsed under it; open when one of them is the version on screen. */
function TuckedVersions({ versions, currentId, children }: {
  versions: TimelineVersion[];
  currentId: string;
  children: (version: TimelineVersion) => ReactNode;
}) {
  return (
    <details className="group ml-2 mt-0.5" open={versions.some((version) => version.id === currentId) || undefined}>
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded-control px-2 py-0.5 text-[10.5px] text-foreground-subtle transition-colors hover:text-foreground-muted [&::-webkit-details-marker]:hidden">
        <svg aria-hidden="true" className="size-2.5 transition-transform group-open:rotate-90" fill="none" viewBox="0 0 10 10"><path d="M3.5 2 6.5 5l-3 3" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.3" /></svg>
        {versions.length} fixed {versions.length === 1 ? "version" : "versions"}
      </summary>
      <ol className="border-l border-border/60 pl-1">{versions.map(children)}</ol>
    </details>
  );
}
