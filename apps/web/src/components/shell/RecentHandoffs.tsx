import { LocalTime } from "@/src/components/LocalTime";
import { NewVersionBadge } from "@/src/components/shell/NewVersionBadge";
import { OpenHandoffLink } from "@/src/components/shell/OpenHandoffLink";
import type { OpenedHandoff } from "@/src/server/services/workspace-activity";

/**
 * "Recent" on the dashboard: the handoffs this person opened last, as small cards, so they can jump
 * straight back into the canvas without going through the project.
 */
export function RecentHandoffs({ handoffs, hrefFor, updatedIds }: {
  handoffs: OpenedHandoff[];
  hrefFor: (handoff: OpenedHandoff) => string;
  /** Handoffs with a version this person hasn't opened yet. */
  updatedIds: Set<string>;
}) {
  if (!handoffs.length) return null;
  return (
    <section aria-labelledby="recent-handoffs-title" className="mb-8">
      <div className="mb-3 flex items-center gap-2">
        <h2 className="text-[13px] font-semibold text-foreground" id="recent-handoffs-title">Recent</h2>
        <span className="text-[11px] text-foreground-subtle">Jump back in</span>
      </div>
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {handoffs.map((handoff) => (
          <li key={handoff.handoffId}>
            <article className="handoff-card recent-card group relative flex h-full flex-col overflow-hidden">
              <div className="handoff-card-preview relative aspect-[16/9] overflow-hidden">
                {handoff.previewKey ? (
                  // eslint-disable-next-line @next/next/no-img-element -- served by our asset route with its own caching.
                  <img alt="" className="absolute inset-x-0 top-2.5 mx-auto h-[calc(100%-10px)] w-auto max-w-[78%] rounded-t-[6px] object-cover object-top shadow-lg shadow-black/50 transition-transform duration-300 ease-out group-hover:-translate-y-0.5" decoding="async" loading="lazy" src={`/api/assets/${encodeURIComponent(handoff.previewKey)}`} />
                ) : (
                  <span className="absolute inset-0 grid place-items-center text-[11px] text-foreground-subtle">No screens yet</span>
                )}
                {updatedIds.has(handoff.handoffId) ? <span className="absolute left-2 top-2"><NewVersionBadge label="New" /></span> : null}
              </div>
              <div className="min-w-0 px-3 pb-2.5 pt-2">
                <h3 className="truncate text-[12.5px] font-semibold leading-5 text-foreground">
                  <OpenHandoffLink className="handoff-card-link focus-visible:outline-none" href={hrefFor(handoff)}>{handoff.handoffName}</OpenHandoffLink>
                </h3>
                <p className="truncate text-[11px] text-foreground-subtle tabular-nums">
                  {handoff.projectName} · <LocalTime format="day" iso={handoff.openedAt} />
                </p>
              </div>
            </article>
          </li>
        ))}
      </ul>
    </section>
  );
}
