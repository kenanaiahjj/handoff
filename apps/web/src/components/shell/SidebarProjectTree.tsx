"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

export type SidebarTreeProject = {
  id: string;
  label: string;
  href: string;
  color: string;
  /** The project's uploaded logo, shown instead of the folder. */
  logo?: string | null;
  count: number;
  active?: boolean;
  children: Array<{ id: string; label: string; href: string; count: number; active?: boolean }>;
};

const storageKey = "asbir-sidebar-open-projects";

function FolderGlyph({ color, open }: { color: string; open: boolean }) {
  return (
    <svg aria-hidden="true" className="size-[18px] shrink-0" viewBox="0 0 20 20">
      <path d="M2.5 5.2c0-.9.7-1.6 1.6-1.6h3.6c.5 0 .9.2 1.2.5l1.1 1.2h5.9c.9 0 1.6.7 1.6 1.6v.6H2.5V5.2Z" fill={color} opacity="0.7" />
      <path d={open ? "M2.6 8.3c.1-.6.6-1 1.2-1h12.6c.7 0 1.2.6 1.1 1.3l-.9 6.5c-.1.8-.8 1.4-1.6 1.4H4.1c-.8 0-1.5-.6-1.6-1.4l-.4-5.3Z" : "M2.5 7.1h15v7.6c0 .9-.7 1.6-1.6 1.6H4.1c-.9 0-1.6-.7-1.6-1.6V7.1Z"} fill={color} />
    </svg>
  );
}

/**
 * The projects as folders in the sidebar, each opening to its handoffs, with counts. Which folders are
 * open is remembered on this device; the project you're in always starts open.
 */
export function SidebarProjectTree({ projects, showChildren }: { projects: SidebarTreeProject[]; showChildren: boolean }) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(projects.filter((project) => project.active).map((project) => project.id)));
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
      // eslint-disable-next-line react-hooks/set-state-in-effect -- remembered folders live in localStorage, only readable after mount.
      if (Array.isArray(saved)) setOpen((current) => new Set([...current, ...saved.filter((id) => typeof id === "string")]));
    } catch {
      // Storage blocked: folders start closed.
    }
  }, []);
  function toggle(id: string) {
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        localStorage.setItem(storageKey, JSON.stringify([...next]));
      } catch {
        // Storage blocked: this only lasts for the page.
      }
      return next;
    });
  }
  return (
    <ul className="sidebar-tree space-y-px">
      {projects.map((project) => {
        const expanded = showChildren && open.has(project.id) && project.children.length > 0;
        return (
          <li key={project.id}>
            <div className="sidebar-tree-row group" data-active={project.active || undefined}>
              {showChildren && project.children.length ? (
                <button aria-expanded={expanded} aria-label={`${expanded ? "Close" : "Open"} ${project.label}`} className="sidebar-tree-toggle" onClick={() => toggle(project.id)} type="button">
                  <svg aria-hidden="true" className="size-3 transition-transform duration-150" data-open={expanded || undefined} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" viewBox="0 0 16 16"><path d="m6 3.5 4.5 4.5L6 12.5" /></svg>
                </button>
              ) : <span aria-hidden="true" className="sidebar-tree-toggle" />}
              <Link aria-current={project.active ? "page" : undefined} className="sidebar-tree-link" href={project.href}>
                {project.logo ? (
                  // eslint-disable-next-line @next/next/no-img-element -- a small authenticated icon served by our own API
                  <img alt="" className="sidebar-tree-logo" src={project.logo} />
                ) : <FolderGlyph color={project.color} open={expanded} />}
                <span className="min-w-0 flex-1 truncate">{project.label}</span>
                {project.count ? <span className="sidebar-tree-count">{project.count}</span> : null}
              </Link>
            </div>
            {expanded ? (
              <ul className="sidebar-tree-children">
                {project.children.map((child) => (
                  <li key={child.id}>
                    <Link aria-current={child.active ? "page" : undefined} className="sidebar-tree-link sidebar-tree-child" href={child.href}>
                      <svg aria-hidden="true" className="size-[15px] shrink-0" fill={project.color} fillOpacity="0.55" viewBox="0 0 20 20"><path d="M2.5 5.2c0-.9.7-1.6 1.6-1.6h3.6c.5 0 .9.2 1.2.5l1.1 1.2h5.9c.9 0 1.6.7 1.6 1.6v8c0 .9-.7 1.6-1.6 1.6H4.1c-.9 0-1.6-.7-1.6-1.6V5.2Z" /></svg>
                      <span className="min-w-0 flex-1 truncate">{child.label}</span>
                      <span className="sidebar-tree-count">{child.count}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
