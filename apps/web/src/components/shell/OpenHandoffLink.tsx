"use client";

import { useRef, useState, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { DistortionWave, type DistortionWaveHandle } from "distortion-waves";
import { CanvasLoadingSkeleton } from "@/src/components/canvas/CanvasLoadingSkeleton";
import { useWaveSettings, waveStyle } from "@/src/components/motion/wave";

/**
 * A link into a handoff's canvas that opens with a distortion wave: a ring spreads from the card over
 * the page and leaves the canvas loading screen behind, then the route loads underneath (its own
 * loading screen is the same skeleton, so the hand-over doesn't show). Modified clicks open as usual.
 */
export function OpenHandoffLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const wave = useWaveSettings();
  const waveRef = useRef<DistortionWaveHandle>(null);
  const [opening, setOpening] = useState<{ from: string; source: { x: number; y: number; w: number; h: number } } | null>(null);
  const [revealed, setRevealed] = useState(false);

  // Once the route has changed (or on coming back to this page), drop the overlay.
  if (opening && pathname !== opening.from) {
    setOpening(null);
    setRevealed(false);
  }

  function open(event: MouseEvent<HTMLAnchorElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (opening) return;
    router.prefetch(href);
    const card = (event.currentTarget.closest("article") ?? event.currentTarget).getBoundingClientRect();
    setOpening({ from: pathname, source: { x: card.left, y: card.top, w: card.width, h: card.height } });
    // Let the overlay mount and picture itself, but never hold the click up for long.
    requestAnimationFrame(() => {
      void Promise.race([waveRef.current?.prepare(), new Promise((resolve) => window.setTimeout(resolve, 250))])
        .catch(() => null)
        .then(() => setRevealed(true));
    });
  }

  return (
    <>
      <Link className={className} href={href} onClick={open}>{children}</Link>
      {opening ? createPortal(
        <DistortionWave
          aria-hidden="true"
          className="fixed inset-0 z-[100]"
          onFinish={(done) => { if (done) router.push(href); }}
          palette={wave.palette}
          reducedMotion={wave.reducedMotion}
          ref={waveRef}
          revealed={revealed}
          revealedContent={<CanvasLoadingSkeleton />}
          source={opening.source}
          type="center"
          waveStyle={waveStyle}
        >
          <div className="h-dvh w-full" />
        </DistortionWave>,
        document.body,
      ) : null}
    </>
  );
}
