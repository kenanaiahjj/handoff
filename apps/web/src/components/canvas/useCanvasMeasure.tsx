"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import type { CanvasFrameOption } from "./FrameNavigator";
import type { CanvasLayerView, CanvasPagePoint, CanvasPointerTool } from "./CanvasViewport";

type Measure = { start: CanvasPagePoint; end: CanvasPagePoint };

/** How close (on screen) a point has to be to a screen's edge or centre line to snap to it. */
const snapPx = 6;

function round(value: number) {
  return Math.round(value * 10) / 10;
}

/**
 * Measure (R): drag between any two points for the distance in design px, with width and height.
 * Points snap to screen edges and centres; Shift keeps the line straight. The last measurement stays
 * until the next drag or until the tool is put away.
 */
export function useCanvasMeasure(screens: readonly CanvasFrameOption[], active: boolean) {
  const [measure, setMeasure] = useState<Measure | null>(null);
  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) {
    setWasActive(active);
    if (!active) setMeasure(null);
  }
  const viewRef = useRef<CanvasLayerView>({ inverseScale: 1, originX: 0, originY: 0 });
  const draggingRef = useRef(false);
  const startRef = useRef<CanvasPagePoint | null>(null);

  const snap = useCallback((point: CanvasPagePoint): CanvasPagePoint => {
    const tolerance = snapPx * viewRef.current.inverseScale;
    let x = point.x;
    let y = point.y;
    let bestX = tolerance;
    let bestY = tolerance;
    for (const screen of screens) {
      const xs = [screen.sourceX, screen.sourceX + screen.sourceWidth / 2, screen.sourceX + screen.sourceWidth];
      const ys = [screen.sourceY, screen.sourceY + screen.sourceHeight / 2, screen.sourceY + screen.sourceHeight];
      for (const edge of xs) if (Math.abs(edge - point.x) < bestX) { bestX = Math.abs(edge - point.x); x = edge; }
      for (const edge of ys) if (Math.abs(edge - point.y) < bestY) { bestY = Math.abs(edge - point.y); y = edge; }
    }
    return { x, y };
  }, [screens]);

  const pointerTool = useMemo<CanvasPointerTool | null>(() => active ? {
    cursor: "crosshair",
    onDown: (point) => {
      const start = snap(point);
      startRef.current = start;
      draggingRef.current = true;
      setMeasure({ start, end: start });
    },
    onMove: (point, event) => {
      const start = startRef.current;
      if (!draggingRef.current || !start) return;
      let end = snap(point);
      if (event.shiftKey) end = Math.abs(end.x - start.x) > Math.abs(end.y - start.y) ? { x: end.x, y: start.y } : { x: start.x, y: end.y };
      setMeasure({ start, end });
    },
    onUp: () => {
      draggingRef.current = false;
    },
  } : null, [active, snap]);

  const overlay = useCallback((view: CanvasLayerView) => {
    viewRef.current = view;
    if (!measure) return null;
    const { start, end } = measure;
    const k = view.inverseScale;
    const x1 = start.x - view.originX;
    const y1 = start.y - view.originY;
    const x2 = end.x - view.originX;
    const y2 = end.y - view.originY;
    const dx = Math.abs(end.x - start.x);
    const dy = Math.abs(end.y - start.y);
    const distance = Math.hypot(dx, dy);
    if (distance < 0.5) return null;
    const diagonal = dx > 0.5 && dy > 0.5;
    const cap = 4 * k;
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const nx = -Math.sin(angle) * cap;
    const ny = Math.cos(angle) * cap;
    return (
      <>
        <svg aria-hidden="true" className="pointer-events-none absolute left-0 top-0 z-30 overflow-visible" height="1" width="1">
          {diagonal ? (
            <path d={`M${x1} ${y1}H${x2}V${y2}`} fill="none" stroke="#FF3D7F" strokeDasharray={`${3 * k} ${3 * k}`} strokeOpacity={0.55} strokeWidth={k} />
          ) : null}
          <line stroke="#FF3D7F" strokeWidth={1.5 * k} x1={x1} x2={x2} y1={y1} y2={y2} />
          <line stroke="#FF3D7F" strokeWidth={1.5 * k} x1={x1 - nx} x2={x1 + nx} y1={y1 - ny} y2={y1 + ny} />
          <line stroke="#FF3D7F" strokeWidth={1.5 * k} x1={x2 - nx} x2={x2 + nx} y1={y2 - ny} y2={y2 + ny} />
          <circle cx={x1} cy={y1} fill="#fff" r={2.5 * k} stroke="#FF3D7F" strokeWidth={1.5 * k} />
          <circle cx={x2} cy={y2} fill="#fff" r={2.5 * k} stroke="#FF3D7F" strokeWidth={1.5 * k} />
        </svg>
        <span
          className="measure-badge pointer-events-none absolute z-30"
          style={{ left: (x1 + x2) / 2, top: (y1 + y2) / 2, transform: `translate(-50%, -50%) scale(${k})` }}
        >
          <span className="font-semibold">{round(distance)}</span>
          {diagonal ? <span className="measure-badge-sub">{round(dx)} × {round(dy)}</span> : null}
        </span>
      </>
    );
  }, [measure]);

  const clear = useCallback(() => setMeasure(null), []);
  return { pointerTool, overlay, clear, hasMeasure: Boolean(measure) };
}
