"use client";

import { useLayoutEffect, useRef, type CSSProperties } from "react";

/** Faint artboard outlines that settle onto the canvas behind the mark, as if the screens are arriving. */
const ghostFrames = [
  { left: "14%", top: "18%", width: 150, height: 300 },
  { left: "31%", top: "11%", width: 150, height: 300 },
  { left: "57%", top: "14%", width: 240, height: 160 },
  { left: "58%", top: "48%", width: 150, height: 300 },
  { left: "75%", top: "22%", width: 150, height: 300 },
  { left: "20%", top: "60%", width: 240, height: 160 },
];

const stagger = (index: number, base = 0, step = 45) => ({ "--loader-delay": `${base + index * step}ms` }) as CSSProperties;

/** Where a settled loader starts: everything has arrived and the status line rests on its last step. */
const settledMs = 6500;

/**
 * One loading sequence can pass through several skeletons (the click overlay, the route's loading
 * screen, the page waiting for its canvas). Each new one picks up the animations where the last one
 * was, through `--loader-elapsed`, so the wait reads as one loader rather than one restarting.
 */
let sequenceStart = 0;
let showing = 0;
let lastHiddenAt = -Infinity;
/** A skeleton that appears within this long of the last one ending continues it. */
const continueWithinMs = 400;

function useContinuedLoader() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const now = performance.now();
    let elapsed = 0;
    if (showing > 0 || now - lastHiddenAt < continueWithinMs) {
      elapsed = now - sequenceStart;
    } else {
      // A new sequence, possibly painted by the server before this ran: date it from its first frame.
      const starts = element.getAnimations({ subtree: true })
        .map((animation) => animation.startTime)
        .filter((time): time is number => typeof time === "number");
      sequenceStart = starts.length ? Math.min(now, ...starts) : now;
    }
    // Continuing replaces a settled start too: carry on from the loader already on screen.
    if (elapsed > 0) element.style.setProperty("--loader-elapsed", `${Math.round(elapsed)}ms`);
    showing += 1;
    return () => {
      showing -= 1;
      lastHiddenAt = performance.now();
    };
  }, []);
  return ref;
}

/**
 * Shown while a handoff canvas streams in. Mirrors the real layout (toolbar, screen list,
 * canvas, details panel) so the page doesn't jump when it loads. `settled` starts a fresh one at the
 * end of its entrance, for when the data is already here and only the canvas is left to draw.
 */
export function CanvasLoadingSkeleton({ settled = false }: { settled?: boolean }) {
  const ref = useContinuedLoader();
  const bar = "skeleton canvas-loader-rise";
  return (
    <div
      aria-busy="true"
      className="canvas-loader flex h-dvh min-h-0 flex-col overflow-hidden bg-surface text-foreground"
      ref={ref}
      role="status"
      style={settled ? ({ "--loader-elapsed": `${settledMs}ms` } as CSSProperties) : undefined}
    >
      <span className="sr-only">Loading canvas…</span>
      <div aria-hidden="true" className="flex h-12 shrink-0 items-center gap-3 px-3">
        <span className={`${bar} size-6 !rounded-md`} style={stagger(0)} />
        <span className={`${bar} h-4 w-24`} style={stagger(1)} />
        <span className={`${bar} ml-2 hidden h-8 w-64 sm:block`} style={stagger(2)} />
        <span className="ml-auto flex items-center gap-1.5">
          {[56, 88, 72, 64, 96].map((width, index) => (
            <span className={`${bar} hidden h-7 lg:block`} key={index} style={{ width, ...stagger(index, 90, 30) }} />
          ))}
          <span className={`${bar} h-8 w-20 !rounded-full`} style={stagger(0, 240)} />
        </span>
      </div>
      <div aria-hidden="true" className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[240px_minmax(0,1fr)_320px]">
        <div className="hidden min-h-0 flex-col gap-2 p-3 lg:flex">
          <span className={`${bar} h-9 w-full`} style={stagger(0, 60)} />
          <span className={`${bar} h-9 w-full`} style={stagger(1, 60)} />
          <span className={`${bar} mt-3 h-3 w-20`} style={stagger(2, 60)} />
          {Array.from({ length: 9 }, (_, index) => (
            <span className={`${bar} h-7`} key={index} style={{ width: `${70 + ((index * 17) % 30)}%`, ...stagger(index, 180, 35) }} />
          ))}
        </div>
        <div className="canvas-loader-stage relative grid min-h-0 place-items-center overflow-hidden">
          <div className="canvas-loader-grid" />
          <div className="canvas-loader-frames">
            {ghostFrames.map((frame, index) => (
              <span
                className="canvas-loader-frame"
                key={index}
                style={{ left: frame.left, top: frame.top, width: frame.width, height: frame.height, ...stagger(index, 220, 110) }}
              />
            ))}
          </div>
          <div className="canvas-loader-center relative flex flex-col items-center">
            <div className="canvas-loader-mark">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img alt="" height={32} src="/icons/asbir-handoff-v4-192.png" width={32} />
            </div>
            <span className="canvas-loader-bar mt-5">
              <span className="canvas-loader-bar-fill" />
            </span>
            <span className="canvas-loader-status mt-3 text-[12px] font-medium text-foreground-subtle">
              <span className="canvas-loader-status-roll">
                <span>Fetching screens</span>
                <span>Arranging the canvas</span>
                <span className="loading-sheen-text">Almost ready</span>
              </span>
            </span>
          </div>
        </div>
        <div className="hidden min-h-0 flex-col gap-3 p-3 lg:flex">
          <span className={`${bar} h-9 w-full`} style={stagger(0, 120)} />
          <span className={`${bar} mt-2 h-4 w-24`} style={stagger(1, 120)} />
          {[90, 75, 85, 60, 80].map((width, index) => (
            <span className={`${bar} h-3`} key={index} style={{ width: `${width}%`, ...stagger(index, 220, 40) }} />
          ))}
        </div>
      </div>
    </div>
  );
}
