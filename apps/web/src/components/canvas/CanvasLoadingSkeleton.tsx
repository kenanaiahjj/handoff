import type { CSSProperties } from "react";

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

/**
 * Shown while a handoff canvas streams in. Mirrors the real layout (toolbar, screen list,
 * canvas, details panel) so the page doesn't jump when it loads.
 */
export function CanvasLoadingSkeleton() {
  const bar = "skeleton canvas-loader-rise";
  return (
    <div aria-busy="true" className="canvas-loader flex h-dvh min-h-0 flex-col overflow-hidden bg-surface text-foreground" role="status">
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
