"use client";

import { useState, type ReactNode } from "react";

export type ProjectGridItem = {
  id: string;
  name: string;
  createdAt: string;
  /** Newest version in any of its handoffs; null when it has none. */
  updatedAt: string | null;
  /** Position among pinned projects, or -1. Pinned projects always come first. */
  pinOrder: number;
  card: ReactNode;
};

type Sort = "updated" | "name" | "created";
const sortLabels: Record<Sort, string> = { updated: "Recently updated", name: "Name", created: "Newest" };

/**
 * The project cards with a search box and a sort menu. Search and sort only show once there are enough
 * projects to need them; pinned projects stay first whatever the sort.
 */
export function ProjectGrid({ items, trailing }: { items: ProjectGridItem[]; trailing?: ReactNode }) {
  const [query, setQuery] = useState("");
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
      {showTools ? (
        <div className="mb-3 flex items-center gap-2">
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
        </div>
      ) : null}
      {shown.length || !needle ? (
        <ul className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
          {shown.map((item) => <li key={item.id}>{item.card}</li>)}
          {needle ? null : trailing}
        </ul>
      ) : (
        <p className="workspace-empty-state py-7 text-[12px]">No projects match “{query.trim()}”.</p>
      )}
    </>
  );
}
