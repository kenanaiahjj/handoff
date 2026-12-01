import Link from "next/link";
import type { ReactNode } from "react";

type VersionEntry = { id: string; versionLabel: string; createdAt: string };

type VersionDetailsProps = {
  version: {
    id: string;
    versionLabel: string;
    releaseNote: string | null;
    source: string;
    capturedAt: string;
    sourceRevisionId: string | null;
    contentHash: string;
  };
  versions: VersionEntry[];
  visualOnly: boolean;
  nodeCount: number;
  captureScope: string | null;
  publishedVersionId: string | null;
  canPublish: boolean;
  archived: boolean;
  versionHref: (versionId: string) => string;
  /** A richer history (who, what changed, notes) shown in place of the plain list. */
  timeline?: ReactNode;
};

const dateTime = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const dateOnly = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" });

function sourceName(source: string) {
  if (source.toLowerCase() === "figma") return "Figma";
  return source.charAt(0).toUpperCase() + source.slice(1);
}

function Chevron() {
  return (
    <svg aria-hidden="true" className="size-3 text-foreground-subtle transition-transform duration-200 group-open:rotate-90" fill="none" viewBox="0 0 16 16">
      <path d="m6 3.5 4.5 4.5L6 12.5" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.6" />
    </svg>
  );
}

function Row({ label, children, mono }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-4 py-1.5">
      <dt className="shrink-0 text-[11px] text-foreground-subtle">{label}</dt>
      <dd className={"min-w-0 truncate text-right text-[11px] text-foreground-muted tabular-nums " + (mono ? "font-mono text-[10.5px]" : "")}>{children}</dd>
    </div>
  );
}

/**
 * The Versions panel: what this version is and whether reviewers can see it first, then the note,
 * then the facts, with history tucked away below.
 */
export function VersionDetails({
  version,
  versions,
  visualOnly,
  nodeCount,
  captureScope,
  publishedVersionId,
  canPublish,
  archived,
  versionHref,
  timeline,
}: VersionDetailsProps) {
  const latest = versions[0];
  const isLatest = latest?.id === version.id;
  const isPublished = version.id === publishedVersionId;
  const publishedLabel = versions.find((entry) => entry.id === publishedVersionId)?.versionLabel;

  const status = isPublished
    ? { label: "Published", tone: "success" as const }
    : isLatest && publishedVersionId
      ? { label: "Unpublished", tone: "warning" as const }
      : { label: "Not published", tone: "neutral" as const };

  const hint = !canPublish || isPublished
    ? null
    : !isLatest
      ? "Open the latest version to publish it."
      : publishedVersionId
        ? `Reviewers still see Version ${publishedLabel ?? "an older version"}. Use Publish update in the toolbar to share this one.`
        : "Use Publish in the toolbar to create a review link.";

  const pillTone = {
    success: "bg-success/12 text-success ring-success/25",
    warning: "bg-warning/12 text-warning ring-warning/25",
    neutral: "bg-white/[0.04] text-foreground-subtle ring-white/10",
  }[status.tone];
  const dotTone = { success: "bg-success", warning: "bg-warning", neutral: "bg-foreground-subtle" }[status.tone];

  return (
    <div className="space-y-2">
      <section aria-labelledby="version-details-title" className="rounded-control bg-surface p-3.5">
        <header className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="truncate text-[14px] font-semibold tracking-[-0.01em] text-foreground" id="version-details-title">
              Version {version.versionLabel}
            </h2>
            <p className="mt-0.5 text-[11px] text-foreground-subtle tabular-nums">
              {isLatest ? "Latest · " : ""}
              {dateTime.format(new Date(version.capturedAt))}
            </p>
          </div>
          <span className={"inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[10.5px] font-medium ring-1 ring-inset " + pillTone}>
            <span aria-hidden="true" className={"size-1.5 rounded-full " + dotTone} />
            {status.label}
          </span>
        </header>

        <div className="mt-4">
          <p className="text-[11px] font-medium text-foreground-subtle">Release note</p>
          {version.releaseNote ? (
            <p className="mt-1 whitespace-pre-line text-[12.5px] leading-5 text-foreground">{version.releaseNote}</p>
          ) : (
            <p className="mt-1 text-[12px] leading-5 text-foreground-subtle/80">No note for this version.</p>
          )}
        </div>

        <dl className="mt-4 border-t border-border pt-2">
          <Row label="Source">{sourceName(version.source)}</Row>
          <Row label="Elements">{visualOnly ? "Visual only" : nodeCount.toLocaleString("en")}</Row>
          {captureScope ? <Row label="Scope"><span title={captureScope}>{captureScope}</span></Row> : null}
        </dl>

        {hint ? (
          <p className="mt-3 flex gap-2 rounded-control bg-white/[0.035] px-2.5 py-2 text-[11px] leading-[1.45] text-foreground-muted ring-1 ring-inset ring-white/[0.06]">
            <svg aria-hidden="true" className="mt-px size-3.5 shrink-0 text-foreground-subtle" fill="none" viewBox="0 0 16 16">
              <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.3" />
              <path d="M8 7.25v3.5M8 5.2v.05" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" />
            </svg>
            <span>{hint}</span>
          </p>
        ) : null}

        {archived ? (
          <p className="mt-3 text-[11px] leading-[1.45] text-foreground-subtle">This handoff is archived. Unarchive it from the project page to list it again.</p>
        ) : null}

        <p className="mt-3 flex items-start gap-1.5 text-[10.5px] leading-[1.45] text-foreground-subtle/80">
          <svg aria-hidden="true" className="mt-[2px] size-3 shrink-0" fill="none" viewBox="0 0 16 16">
            <rect height="6.5" rx="1.5" stroke="currentColor" strokeWidth="1.3" width="9" x="3.5" y="7" />
            <path d="M5.5 7V5.25a2.5 2.5 0 0 1 5 0V7" stroke="currentColor" strokeWidth="1.3" />
          </svg>
          {visualOnly
            ? "Pixels are frozen in this version. Exact spacing and tokens need a structured Figma capture."
            : "Render and measurements are pinned to this version."}
        </p>
      </section>

      <section aria-labelledby="version-history-title" className="rounded-control bg-surface p-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-medium text-foreground" id="version-history-title">History</h3>
          <span className="text-[10.5px] text-foreground-subtle tabular-nums">
            {versions.length} {versions.length === 1 ? "version" : "versions"}
          </span>
        </div>
        {timeline ?? (
          <ol className="relative mt-3 space-y-0.5">
            {versions.map((entry) => {
              const current = entry.id === version.id;
              return (
                <li key={entry.id}>
                  <Link
                    aria-current={current ? "page" : undefined}
                    className={
                      "flex min-w-0 items-center gap-2.5 rounded-control px-2 py-1.5 text-[11.5px] transition-colors " +
                      (current ? "bg-surface-raised text-foreground" : "text-foreground-muted hover:bg-surface-raised/60 hover:text-foreground")
                    }
                    href={versionHref(entry.id)}
                  >
                    <span aria-hidden="true" className={"size-1.5 shrink-0 rounded-full " + (current ? "bg-foreground" : "bg-foreground-subtle/50")} />
                    <span className="min-w-0 flex-1 truncate">Version {entry.versionLabel}</span>
                    {entry.id === publishedVersionId ? <span className="text-[10px] text-success">Live</span> : null}
                    <span className="shrink-0 text-[10.5px] text-foreground-subtle tabular-nums">{dateOnly.format(new Date(entry.createdAt))}</span>
                  </Link>
                </li>
              );
            })}
          </ol>
        )}
      </section>
      <details className="group rounded-control bg-surface p-3">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-[11px] font-medium text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
          <span className="flex items-center gap-1.5">
            <Chevron />
            Technical details
          </span>
        </summary>
        <dl className="mt-2">
          <Row label="Revision" mono>{version.sourceRevisionId ?? "—"}</Row>
          <Row label="Content hash" mono><span title={version.contentHash}>{version.contentHash.slice(0, 12)}</span></Row>
        </dl>
      </details>
    </div>
  );
}
