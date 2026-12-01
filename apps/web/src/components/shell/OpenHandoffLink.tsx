"use client";

import { useRef, useState, type ComponentProps, type MouseEvent } from "react";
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
  // The run lasts as long as its slowest part, and particles, the rim and the hairline keep the default
  // going for ~4s even when none of them is drawn. These bring it to about 1.1s.
  anticipation: 0.15,
  travel: 1.6,
  particleLife: 0,
  rimFade: 1,
  hairlineLinger: 0,
  hairlineFade: 0.5,
};

/**
 * A link into a handoff's canvas that opens with a distortion wave: a ring spreads from the card over
 * the page and leaves the canvas loading screen behind, then the route loads underneath (its own
 * loading screen is the same skeleton, so the hand-over doesn't show). Modified clicks open as usual.
 *
 * The overlay's first view is a picture of the page, so the wave bends the project page itself; without
 * it the loader would show through at once and the wave would only pass over it. Picturing a real page
 * takes a while, so it starts as soon as the pointer reaches the card (or the link gets focus) and is
 * usually ready by the click.
 */
export function OpenHandoffLink({ href, children, ...linkProps }: Omit<ComponentProps<typeof Link>, "href" | "onClick" | "onFocus" | "onPointerDown" | "onPointerEnter"> & { href: string }) {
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
    void pictureOfPage(1500).then((picture) => {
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
      <Link
        {...linkProps}
        href={href}
        onClick={open}
        onFocus={() => void warmPicture()}
        onPointerDown={() => void warmPicture()}
        onPointerEnter={() => void warmPicture()}
      >
        {children}
      </Link>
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

/** Bumped on scroll and resize: a picture taken before then no longer matches the screen. */
let layoutStamp = 0;
let watchingLayout = false;
let warm: { promise: Promise<HTMLCanvasElement | null>; stamp: number; at: number } | null = null;

/** Starts (or reuses) a picture of the page as it looks now, viewport-sized. */
function warmPicture(): Promise<HTMLCanvasElement | null> {
  if (!watchingLayout) {
    watchingLayout = true;
    const bump = () => { layoutStamp += 1; };
    window.addEventListener("scroll", bump, { capture: true, passive: true });
    window.addEventListener("resize", bump);
  }
  if (warm && warm.stamp === layoutStamp && performance.now() - warm.at < 15_000) return warm.promise;
  const promise = snapshot(document.body, {
    width: window.innerWidth,
    height: window.innerHeight,
    // The wave blurs the picture as it bends it, so screen resolution isn't needed and halves the work.
    scale: 1,
    background: getComputedStyle(document.body).backgroundColor || "#161616",
    force: pictureOverrides,
  }).then((result) => {
    result.canvas.style.cssText = "display:block;width:100%;height:100%";
    return result.canvas;
  }, () => null);
  warm = { promise, stamp: layoutStamp, at: performance.now() };
  return promise;
}

/** The page picture, or null when it isn't ready within `waitMs` of the click. */
async function pictureOfPage(waitMs: number): Promise<HTMLCanvasElement | null> {
  const timeout = new Promise<null>((resolve) => window.setTimeout(() => resolve(null), waitMs));
  const picture = await Promise.race([warmPicture(), timeout]);
  warm = null; // The canvas moves into the overlay; the next opening takes a fresh one.
  return picture;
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
