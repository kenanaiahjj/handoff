import type { ElementRect } from "./element-distance-guides";
import type { CanvasRegion } from "./visible-canvas-overlay-nodes";

const searchMatchColor = "#0d99ff";

/**
 * Find on the canvas, like Figma: everything outside the matches is dimmed and each match is
 * outlined, the one stepped to most strongly. Drawn in the zoomed layer's units.
 */
export function CanvasSearchDim({ rects, activeId, region, inverseScale }: {
  rects: ReadonlyArray<{ id: string; rect: ElementRect }>;
  activeId: string | null;
  /** The area to dim: the view plus a wide margin, so a glide never shows an undimmed edge. */
  region: CanvasRegion;
  inverseScale: number;
}) {
  // Snapped to a coarse grid so panning doesn't redraw the dim every frame.
  const step = 1024 * inverseScale;
  const left = Math.floor(region.left / step) * step;
  const top = Math.floor(region.top / step) * step;
  const width = Math.ceil(region.right / step) * step - left;
  const height = Math.ceil(region.bottom / step) * step - top;
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute z-10"
      data-canvas-search-dim=""
      height={height}
      style={{ left, top, overflow: "visible" }}
      viewBox={`${left} ${top} ${width} ${height}`}
      width={width}
    >
      <defs>
        <mask height={height} id="canvas-search-mask" maskUnits="userSpaceOnUse" width={width} x={left} y={top}>
          <rect fill="white" height={height} width={width} x={left} y={top} />
          {rects.map(({ id, rect }) => (
            <rect fill="black" height={rect.height} key={id} width={rect.width} x={rect.x} y={rect.y} />
          ))}
        </mask>
      </defs>
      <rect fill="rgb(0 0 0 / 0.6)" height={height} mask="url(#canvas-search-mask)" width={width} x={left} y={top} />
      {rects.map(({ id, rect }) => {
        const active = id === activeId;
        return (
          <rect
            data-canvas-search-match={active ? "active" : ""}
            fill={active ? "rgb(13 153 255 / 0.12)" : "none"}
            height={rect.height}
            key={id}
            stroke={searchMatchColor}
            strokeWidth={active ? 2.5 : 1.25}
            vectorEffect="non-scaling-stroke"
            width={rect.width}
            x={rect.x}
            y={rect.y}
          />
        );
      })}
    </svg>
  );
}
