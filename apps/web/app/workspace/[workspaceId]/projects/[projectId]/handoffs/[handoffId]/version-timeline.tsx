import Link from "next/link";
import { getDatabase } from "@/src/server/db";
import { screenChangesBetween } from "@/src/server/services/review-visibility";

type TimelineVersion = { id: string; versionLabel: string; releaseNote: string | null; createdAt: string; createdBy: string };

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
    Promise.all(detailed.map((version, index) => {
      const previous = versions[index + 1];
      return previous ? screenChangesBetween(previous.id, version.id).catch(() => null) : Promise.resolve(null);
    })),
  ]);
  const authorById = new Map(authors.map((author) => [author.id, author]));

  return (
    <ol className="version-timeline relative mt-3">
      {versions.map((version, index) => {
        const current = version.id === currentId;
        const author = index < detailedCount ? authorById.get(version.createdBy) : undefined;
        const change = index < detailedCount ? changes[index] : null;
        const isFirst = index === versions.length - 1;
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
                  {change ? ` · ${changesText(change)}` : isFirst ? " · First capture" : ""}
                </span>
              </span>
              {version.releaseNote ? (
                <span className="mt-1 line-clamp-2 whitespace-pre-line text-[11px] leading-[1.45] text-foreground-muted">{version.releaseNote}</span>
              ) : null}
            </Link>
          </li>
        );
      })}
    </ol>
  );
}
