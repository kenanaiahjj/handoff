"use client";

import { useRef, useState, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { DistortionWave, snapshot, type DistortionWaveHandle } from "distortion-waves";
import { CanvasLoadingSkeleton } from "@/src/components/canvas/CanvasLoadingSkeleton";
import { useWaveSettings, waveStyle } from "@/src/components/motion/wave";
import type { CaptureFunction, WaveStyleInput } from "distortion-waves";

type Opening = { from: string; source: { x: number; y: number; w: number; h: number } };

/**
 * A quieter wave for opening the canvas, only here: the shared one traces white hairlines along every
 * edge it crosses and throws particles, which over the busy loader reads as a mess of outlines. This
 * keeps the bend, blur and orange colour without them.
 */
const openCanvasWaveStyle: WaveStyleInput = {
  ...waveStyle,
  hairlineOpacity: 0,
  hairlineWhite: 0,
  particleCount: 0,
  rimStrength: 0,
  strength: 0.3,
};

/**
 * A link into a handoff's canvas that opens with a distortion wave: a ring spreads from the card over
 * the page and leaves the canvas loading screen behind, then the route loads underneath (its own
 * loading screen is the same skeleton, so the hand-over doesn't show). Modified clicks open as usual.
 *
 * The overlay's first view is a picture of the page taken on click, so the wave bends the project page
 * itself; without it the loader would show through at once and the wave would only pass over it.
 */
export function OpenHandoffLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const wave = useWaveSettings();
  const waveRef = useRef<DistortionWaveHandle>(null);
  const [opening, setOpening] = useState<Opening | null>(null);
  /** The page path at the click, while an opening is under way. */
  const [busyFrom, setBusyFrom] = useState<string | null>(null);
  const pictureRef = useRef<HTMLCanvasElement | null>(null);
  const [revealed, setRevealed] = useState(false);

  // Once the route has changed (or on coming back to this page), drop the overlay.
  if (busyFrom && pathname !== busyFrom) {
    setOpening(null);
    setRevealed(false);
    setBusyFrom(null);
  }

  function open(event: MouseEvent<HTMLAnchorElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (busyFrom) return;
    setBusyFrom(pathname);
    router.prefetch(href);
    const card = (event.currentTarget.closest("article") ?? event.currentTarget).getBoundingClientRect();
    void pictureOfPage().then((picture) => {
      // No picture in time (or none at all): skip the wave rather than hold the click up.
      if (!picture) {
        router.push(href);
        return;
      }
      pictureRef.current = picture;
      setOpening({ from: pathname, source: { x: card.left, y: card.top, w: card.width, h: card.height } });
      requestAnimationFrame(() => {
        void Promise.race([waveRef.current?.prepare(), new Promise((resolve) => window.setTimeout(resolve, 250))])
          .catch(() => null)
          .then(() => setRevealed(true));
      });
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
          capture={captureWithoutHiddenBorders}
          type="center"
          waveStyle={openCanvasWaveStyle}
        >
          <div
            className="h-dvh w-full"
            ref={(element) => {
              const picture = pictureRef.current;
              if (element && picture && picture.parentNode !== element) element.appendChild(picture);
            }}
          />
        </DistortionWave>,
        document.body,
      ) : null}
    </>
  );
}

/** The page as it looks now, viewport-sized; null when it can't be drawn within a moment. */
async function pictureOfPage(): Promise<HTMLCanvasElement | null> {
  const timeout = new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 700));
  const shot = snapshot(document.body, {
    width: window.innerWidth,
    height: window.innerHeight,
    scale: Math.min(window.devicePixelRatio || 1, 2),
    background: getComputedStyle(document.body).backgroundColor || "#161616",
    force: pictureOverrides,
  }).then((result) => {
    result.canvas.style.cssText = "display:block;width:100%;height:100%";
    return result.canvas;
  }, () => null);
  return Promise.race([shot, timeout]);
}

const sides = ["top", "right", "bottom", "left"] as const;
/** Loader pieces that fade in on mount (see .canvas-loader-* in globals.css). */
const enteringLoaderParts = ["canvas-loader-rise", "canvas-loader-center", "canvas-loader-grid"];

/**
 * Fixes for the wave's picture of a view:
 * - Tailwind's reset gives every element a 0px solid border in the text colour, which the picture draws
 *   as 1px near-white outlines round every box and line of text, so sides with no width are switched off.
 * - The loader's pieces fade and rise in; pictured mid-entrance they'd be invisible, so anything still
 *   animating is drawn as it ends up.
 */
function pictureOverrides(element: Element): Record<string, string> | undefined {
  const style = getComputedStyle(element);
  let force: Record<string, string> | undefined;
  if (style.animationName !== "none" && enteringLoaderParts.some((name) => element.classList.contains(name))) {
    force = { opacity: "1", transform: "none" };
  }
  for (const side of sides) {
    if (parseFloat(style.getPropertyValue(`border-${side}-width`)) === 0 && style.getPropertyValue(`border-${side}-style`) !== "none") {
      (force ??= {})[`border-${side}-style`] = "none";
    }
  }
  return force;
}

/** The library's own picture of each view, with the hidden borders above left out. */
const captureWithoutHiddenBorders: CaptureFunction = async ({ element, width, height, scale, background, ignore }) => {
  const result = await snapshot(element, { width, height, scale, background, skip: ignore, force: pictureOverrides });
  return result.canvas;
};
