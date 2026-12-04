"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Activity, Suspense, useEffect, useLayoutEffect, useSyncExternalStore, type ReactNode } from "react";
import { CanvasLoadingSkeleton } from "@/src/components/canvas/CanvasLoadingSkeleton";

/**
 * Figma-style tabs: every open handoff keeps its canvas alive in the background (hidden with
 * React's <Activity>), so switching back to one shows it straight away — same zoom, selection and
 * decoded screens — instead of asking the server for the whole page again.
 *
 * The handoff page renders <HandoffKeepAlive>, which hands its content to the host in the root
 * layout. The host shows the kept handoff whose address matches the URL and hides the rest. Clicks
 * on links to a kept handoff only change the URL; a background refresh keeps an old one current.
 */

type KeptHandoff = {
  id: string;
  /** The address that shows this handoff (its readable path). */
  paths: string[];
  content: ReactNode;
  /** Where this handoff was last looked at (with its version and screen), to reopen it there. */
  url: string | null;
  fetchedAt: number;
  usedAt: number;
};

/** How many handoffs stay alive. More open tabs load again when opened, oldest first evicted. */
const maxKept = 6;
/** A kept handoff older than this is refreshed in the background when it is opened again. */
const refreshAfterMs = 5 * 60 * 1000;

const kept = new Map<string, KeptHandoff>();
let snapshot: KeptHandoff[] = [];
/** The kept handoff a tab switch just moved to, until Next.js's own pathname catches up. */
let switchingTo: string | null = null;
let hydrated = false;
const listeners = new Set<() => void>();
const empty: KeptHandoff[] = [];

function emit() {
  snapshot = [...kept.values()];
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function normalPath(path: string) {
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

function keptAt(pathname: string) {
  const path = normalPath(pathname);
  for (const entry of kept.values()) if (entry.paths.includes(path)) return entry;
  return null;
}

/** Whether a handoff at this address is kept alive and opens without loading. */
export function isKeptHandoffPath(pathname: string) {
  return keptAt(pathname) !== null;
}

/** Drops a handoff (closed tab, deleted handoff) so its canvas no longer holds memory. */
export function evictKeptHandoff(handoffId: string) {
  if (kept.delete(handoffId)) emit();
}

function isCurrent(id: string, paths: string[], content: ReactNode) {
  const existing = kept.get(id);
  return Boolean(existing && existing.content === content && paths.every((path) => existing.paths.includes(normalPath(path))));
}

function keep(id: string, paths: string[], content: ReactNode, activePath: string) {
  if (isCurrent(id, paths, content)) return;
  const now = Date.now();
  const existing = kept.get(id);
  const normalized = [...new Set(paths.map(normalPath))];
  const active = normalized.includes(normalPath(activePath));
  kept.set(id, {
    id,
    paths: existing ? [...new Set([...existing.paths, ...normalized])] : normalized,
    content,
    url: active ? location.href : existing?.url ?? null,
    fetchedAt: now,
    usedAt: active ? now : existing?.usedAt ?? now,
  });
  // Evict the least recently used beyond the limit, never the one on screen.
  while (kept.size > maxKept) {
    let oldest: KeptHandoff | null = null;
    for (const entry of kept.values()) {
      if (entry.id === id || entry.paths.includes(normalPath(location.pathname))) continue;
      if (!oldest || entry.usedAt < oldest.usedAt) oldest = entry;
    }
    if (!oldest) break;
    kept.delete(oldest.id);
  }
  emit();
}

let refreshRouter: (() => void) | null = null;

/**
 * Shows a kept handoff by changing only the URL (Next.js picks up history.pushState). Returns false
 * when it isn't kept, so the caller navigates normally.
 */
export function openKeptHandoff(href: string) {
  const url = new URL(href, location.href);
  const entry = keptAt(url.pathname);
  if (!entry) return false;
  if (url.search && entry.url && url.search !== new URL(entry.url).search) return false;
  const target = entry.url ?? url.toString();
  if (target !== location.href) window.history.pushState(null, "", target);
  // Show it in the same render as any other change (a closed tab's removal), not a render later.
  switchingTo = entry.paths[0];
  emit();
  entry.usedAt = Date.now();
  if (Date.now() - entry.fetchedAt > refreshAfterMs) refreshRouter?.();
  return true;
}

/** Wraps a handoff page's content so it stays alive after the person moves to another tab. */
export function HandoffKeepAlive({ id, path, children }: { id: string; path: string; children: ReactNode }) {
  const pathname = usePathname();
  // Server render and hydration show the content in place (so the first load streams real HTML);
  // after that the host owns it. A client navigation shows the skeleton for the one frame before
  // the host takes over, so the canvas isn't mounted twice.
  const mode = useSyncExternalStore(
    subscribe,
    () => (kept.has(id) ? "host" : hydrated ? "skeleton" : "inline"),
    () => "inline",
  );
  const router = useRouter();
  // A new render from the server (another version, a refresh) often arrives while this page sits
  // hidden under the kept handoff, where React runs no effects, so hand it over from render too.
  // Only `path` is this handoff's: after a tab switch the URL can name another kept handoff. A
  // handoff not kept yet is on screen, so its effect below adds it (and hydration stays untouched).
  if (typeof window !== "undefined" && kept.has(id) && !isCurrent(id, [path], children)) {
    queueMicrotask(() => keep(id, [path], children, location.pathname));
  }
  useLayoutEffect(() => {
    keep(id, [path], children, location.pathname);
    // Opened at another address for this handoff (an old link): move to the readable one, where
    // the host shows it.
    if (!keptAt(pathname)) router.replace(path + location.search + location.hash);
  }, [id, path, pathname, children, router]);
  if (mode === "inline") return <>{children}</>;
  if (mode === "skeleton") return <CanvasLoadingSkeleton />;
  return null;
}

/** For a handoff page that no longer shows a canvas (no versions left): drop the kept one. */
export function ForgetKeptHandoff({ id }: { id: string }) {
  useLayoutEffect(() => evictKeptHandoff(id), [id]);
  return null;
}

/** Remembers where the visible kept handoff is (version, compare and screen) as the URL changes. */
function UrlRecorder() {
  const pathname = usePathname();
  const search = useSearchParams();
  useEffect(() => {
    function record() {
      const entry = keptAt(location.pathname);
      if (entry) entry.url = location.href;
    }
    record();
    window.addEventListener("hashchange", record);
    window.addEventListener("handofflocationchange", record);
    return () => {
      window.removeEventListener("hashchange", record);
      window.removeEventListener("handofflocationchange", record);
    };
  }, [pathname, search]);
  return null;
}

/** In the root layout: the page, plus every kept handoff, only the one at the URL visible. */
export function HandoffKeepAliveHost({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const entries = useSyncExternalStore(subscribe, () => snapshot, () => empty);
  const switching = useSyncExternalStore(subscribe, () => switchingTo, () => null);
  const currentPath = switching ?? normalPath(pathname);
  const active = entries.find((entry) => entry.paths.includes(currentPath)) ?? null;

  // Next.js has caught up with the switch (or moved on): follow its pathname again.
  useLayoutEffect(() => {
    if (switchingTo === null) return;
    switchingTo = null;
    emit();
  }, [pathname]);

  useLayoutEffect(() => {
    hydrated = true;
    refreshRouter = () => router.refresh();
    return () => {
      refreshRouter = null;
    };
  }, [router]);

  // A plain click on any link to a kept handoff switches to it without loading.
  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
      const url = new URL(link.href, location.href);
      if (url.origin !== location.origin || normalPath(url.pathname) === normalPath(location.pathname)) return;
      if (!openKeptHandoff(url.toString())) return;
      event.preventDefault();
      // Keep the Next.js link from also navigating (and fetching the page).
      event.stopPropagation();
    }
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  return (
    <>
      <Activity mode={active ? "hidden" : "visible"}>{children}</Activity>
      {entries.map((entry) => (
        <Activity key={entry.id} mode={entry === active ? "visible" : "hidden"}>
          {entry.content}
        </Activity>
      ))}
      <Suspense fallback={null}>
        <UrlRecorder />
      </Suspense>
    </>
  );
}
