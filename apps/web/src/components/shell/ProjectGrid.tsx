"use client";

import { Fragment, useState, useSyncExternalStore, type ReactNode } from "react";

export type ProjectGridItem = {
  id: string;
  name: string;
  createdAt: string;
  /** Newest version in any of its handoffs; null when it has none. */
  updatedAt: string | null;
  /** Position among pinned projects, or -1. Pinned projects always come first. */
  pinOrder: number;
  card: ReactNode;
  /** The same project as a row of the list view. */
  row: ReactNode;
};

type Sort = "updated" | "name" | "created";
const sortLabels: Record<Sort, string> = { updated: "Recently updated", name: "Name", created: "Newest" };

type View = "folders" | "list";
const viewKey = "asbir-projects-view";
const viewListeners = new Set<() => void>();

/** Cards or list, remembered in this browser. Storage can be blocked; then it just doesn't stick. */
function readView(): View {
  try {
    return window.localStorage.getItem(viewKey) === "list" ? "list" : "folders";
  } catch {
    return "folders";
  }
}
function writeView(view: View) {
  try {
    window.localStorage.setItem(viewKey, view);
  } catch {
    // Private windows and blocked storage: the choice lasts until the page reloads.
  }
  viewListeners.forEach((listener) => listener());
}
function subscribeView(listener: () => void) {
  viewListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    viewListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function ViewSwitch({ view }: { view: View }) {
  const options: Array<{ value: View; label: string; icon: ReactNode }> = [
    { value: "folders", label: "Cards", icon: <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinejoin="round" strokeWidth="1.4" viewBox="0 0 16 16"><rect height="4.8" rx="1.2" width="4.8" x="2.5" y="2.5" /><rect height="4.8" rx="1.2" width="4.8" x="8.7" y="2.5" /><rect height="4.8" rx="1.2" width="4.8" x="2.5" y="8.7" /><rect height="4.8" rx="1.2" width="4.8" x="8.7" y="8.7" /></svg> },
    { value: "list", label: "List", icon: <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.4" viewBox="0 0 16 16"><path d="M5.5 4h8M5.5 8h8M5.5 12h8" /><circle cx="2.8" cy="4" fill="currentColor" r=".7" stroke="none" /><circle cx="2.8" cy="8" fill="currentColor" r=".7" stroke="none" /><circle cx="2.8" cy="12" fill="currentColor" r=".7" stroke="none" /></svg> },
  ];
  return (
    <div aria-label="Show projects as" className="view-switch" role="radiogroup">
      {options.map((option) => (
        <button aria-checked={view === option.value} aria-label={option.label} key={option.value} onClick={() => writeView(option.value)} role="radio" title={option.label} type="button">
          {option.icon}
        </button>
      ))}
    </div>
  );
}

/**
 * The projects as cards or a list, with a search box and a sort menu. Search and sort only show once
 * there are enough projects to need them; pinned projects stay first whatever the sort or view.
 */
export function ProjectGrid({ items, trailing, trailingRow }: { items: ProjectGridItem[]; trailing?: ReactNode; trailingRow?: ReactNode }) {
  const [query, setQuery] = useState("");
  const view = useSyncExternalStore(subscribeView, readView, () => "folders" as View);
  const [sort, setSort] = useState<Sort>("updated");
  const showTools = items.length >= 4;
  const needle = query.trim().toLowerCase();
  const shown = items
    .filter((item) => !needle || item.name.toLowerCase().includes(needle))
    .sort((a, b) => {
      if (a.pinOrder !== -1 || b.pinOrder !== -1) {
        if (a.pinOrder === -1) return 1;
        if (b.pinOrder === -1) return -1;
        return a.pinOrder - b.pinOrder;
      }
      if (sort === "name") return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
      if (sort === "created") return b.createdAt.localeCompare(a.createdAt);
      return (b.updatedAt ?? b.createdAt).localeCompare(a.updatedAt ?? a.createdAt);
    });

  return (
    <>
      <div className="mb-3 flex items-center gap-2">
        {showTools ? (
          <label className="relative min-w-0 flex-1 sm:max-w-[260px]">
            <span className="sr-only">Search projects</span>
            <svg aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-foreground-subtle" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.25" /><path d="m10.25 10.25 3 3" /></svg>
            <input
              className="h-8 w-full rounded-[8px] border border-white/[0.08] bg-white/[0.03] pl-8 pr-2.5 text-[12.5px] text-foreground outline-none transition-colors placeholder:text-foreground-subtle/70 hover:border-white/[0.12] focus:border-white/25"
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search projects"
              type="search"
              value={query}
            />
          </label>
        ) : null}
        {showTools ? (
          <label className="ml-auto flex items-center gap-1.5 text-[12px] text-foreground-subtle">
            <span className="max-sm:sr-only">Sort</span>
            <select
              className="h-8 rounded-[8px] border border-white/[0.08] bg-white/[0.03] px-2 text-[12.5px] text-foreground outline-none hover:border-white/[0.12] focus:border-white/25"
              onChange={(event) => setSort(event.target.value as Sort)}
              value={sort}
            >
              {(Object.keys(sortLabels) as Sort[]).map((key) => <option key={key} value={key}>{sortLabels[key]}</option>)}
            </select>
          </label>
        ) : null}
        <span className={showTools ? "" : "ml-auto"}><ViewSwitch view={view} /></span>
      </div>
      {shown.length || !needle ? (
        view === "list" ? (
          <div aria-label="Projects" className="dash-table project-list" role="table">
            <div className="dash-table-head" role="row">
              <span role="columnheader">Project</span>
              <span className="max-md:hidden" role="columnheader">People</span>
              <span className="max-sm:hidden" role="columnheader">Updated</span>
              <span role="columnheader"><span className="sr-only">Actions</span></span>
            </div>
            {shown.map((item) => <Fragment key={item.id}>{item.row}</Fragment>)}
            {needle ? null : trailingRow}
          </div>
        ) : (
          <ul className="project-tile-grid">
            {shown.map((item) => <li key={item.id}>{item.card}</li>)}
            {needle ? null : trailing}
          </ul>
        )
      ) : (
        <p className="workspace-empty-state py-7 text-[12px]">No projects match “{query.trim()}”.</p>
      )}
    </>
  );
}
