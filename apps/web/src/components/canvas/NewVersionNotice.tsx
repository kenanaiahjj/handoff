"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

const checkEveryMs = 15_000;

type LatestVersion = { id: string; versionLabel: string; createdAt: string };

/**
 * Tells someone reviewing a handoff that a newer version was published (a capture landed from
 * Figma, or a teammate removed screens), and opens it in place without a manual reload.
 */
export function NewVersionNotice({
  endpoint,
  knownLatestVersionId,
  versionHref,
}: {
  endpoint: string;
  /** The newest version when this page was rendered. */
  knownLatestVersionId: string;
  /** Link to a version of this handoff, given its id. */
  versionHref: string;
}) {
  const router = useRouter();
  const [latest, setLatest] = useState<LatestVersion | null>(null);
  const [dismissedId, setDismissedId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let checking = false;
    async function check() {
      if (checking || document.visibilityState !== "visible") return;
      checking = true;
      try {
        const response = await fetch(endpoint, { cache: "no-store" });
        if (!response.ok) return;
        const body = (await response.json()) as { latest: LatestVersion | null };
        if (!cancelled && body.latest && body.latest.id !== knownLatestVersionId) setLatest(body.latest);
      } catch {
        // Offline or the server is restarting; the next check tries again.
      } finally {
        checking = false;
      }
    }
    const interval = window.setInterval(check, checkEveryMs);
    const onVisible = () => void check();
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [endpoint, knownLatestVersionId]);

  // Hidden once that version is the page's newest (it was opened, or the page reloaded).
  if (!latest || latest.id === dismissedId || latest.id === knownLatestVersionId) return null;

  const open = () => {
    setDismissedId(latest.id);
    const separator = versionHref.includes("?") ? "&" : "?";
    router.push(`${versionHref}${separator}versionId=${encodeURIComponent(latest.id)}`);
    router.refresh();
  };

  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 top-0 z-[60] flex justify-center px-4 pt-[max(12px,env(safe-area-inset-top))]">
      <section
        aria-labelledby="new-version-notice-title"
        className="version-notice toast-surface pointer-events-auto flex w-full max-w-[420px] items-center gap-3 rounded-[16px] py-2 pl-2 pr-2"
        key={latest.id}
        role="status"
      >
        <span aria-hidden="true" className="version-notice-glyph">
          <svg fill="none" height="16" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.4" viewBox="0 0 16 16" width="16">
            <path d="M8 2.25 13.75 5 8 7.75 2.25 5 8 2.25Z" />
            <path d="m2.25 8 5.75 2.75L13.75 8" opacity="0.6" />
            <path d="m2.25 11 5.75 2.75L13.75 11" opacity="0.35" />
          </svg>
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold leading-[18px] tracking-[-0.005em] text-[#f4f4f4]" id="new-version-notice-title">
            New version available
          </p>
          <p className="truncate text-[12px] leading-4 text-white/50">
            <span className="text-white/75">{latest.versionLabel}</span>
            {publishedAgo(latest.createdAt) ? <> · {publishedAgo(latest.createdAt)}</> : null}
          </p>
        </div>
        <button
          className="h-8 shrink-0 rounded-[10px] bg-[#f2f2f2] px-3.5 text-[12px] font-semibold text-[#141414] shadow-[inset_0_-1px_0_rgb(0_0_0/0.12),0_1px_2px_rgb(0_0_0/0.4)] transition-[background-color,transform] duration-150 hover:bg-white active:scale-[0.97] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/60"
          onClick={open}
          type="button"
        >
          View
        </button>
        <span aria-hidden="true" className="h-5 w-px shrink-0 bg-white/[0.08]" />
        <button
          aria-label="Dismiss"
          className="grid size-8 shrink-0 place-items-center rounded-[10px] text-white/45 transition-colors hover:bg-white/[0.06] hover:text-white/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/60"
          onClick={() => setDismissedId(latest.id)}
          type="button"
        >
          <svg aria-hidden="true" className="size-3.5" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.6" viewBox="0 0 16 16">
            <path d="m4 4 8 8M12 4l-8 8" />
          </svg>
        </button>
      </section>
    </div>
  );
}

/** "just now", "3 min ago", "2 h ago"; nothing for older or unparseable dates. */
function publishedAgo(createdAt: string) {
  const minutes = Math.round((Date.now() - new Date(createdAt).getTime()) / 60_000);
  if (!Number.isFinite(minutes)) return null;
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h ago`;
  return null;
}
