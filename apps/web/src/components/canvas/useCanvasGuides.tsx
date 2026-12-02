"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { CanvasScreenView } from "./CanvasViewport";

type Guide = { id: string; axis: "x" | "y"; position: number };
type Drag = { id: string; axis: "x" | "y"; pointerId: number; isNew: boolean };

const rulerSize = 20;
const tickSteps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000];

function readGuides(key: string): Guide[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(saved) ? saved.filter((guide) => guide && (guide.axis === "x" || guide.axis === "y") && Number.isFinite(guide.position)) : [];
  } catch {
    return [];
  }
}

function writeGuides(key: string, guides: Guide[]) {
  try {
    if (guides.length) localStorage.setItem(key, JSON.stringify(guides));
    else localStorage.removeItem(key);
  } catch {
    // Storage blocked: guides last until the page reloads.
  }
}

/** The labelled tick spacing in page units that keeps labels about 80px apart at this zoom. */
function tickStep(scale: number) {
  return tickSteps.find((step) => step * scale >= 80) ?? tickSteps[tickSteps.length - 1];
}

/**
 * Rulers along the top and left of the canvas (⇧R), in design px at the current zoom, and private
 * guides: drag one out of a ruler, drag it to move, drag it back onto the ruler (or double-click it)
 * to remove it. Guides are kept per handoff on this device.
 */
export function useCanvasGuides(handoffId: string, visible: boolean) {
  const storageKey = `asbir-guides:${handoffId}`;
  const [guides, setGuides] = useState<Guide[]>([]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [hover, setHover] = useState<{ axis: "x" | "y"; position: number } | null>(null);
  const viewRef = useRef<CanvasScreenView | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const guidesRef = useRef(guides);

  useEffect(() => {
    const saved = readGuides(storageKey);
    guidesRef.current = saved;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- guides live in localStorage, only readable after mount.
    setGuides(saved);
  }, [storageKey]);

  const commit = useCallback((next: Guide[]) => {
    guidesRef.current = next;
    setGuides(next);
    writeGuides(storageKey, next);
  }, [storageKey]);

  /** Page position under the pointer along a guide's axis. */
  const positionAt = useCallback((axis: "x" | "y", clientX: number, clientY: number) => {
    const view = viewRef.current;
    const box = rootRef.current?.getBoundingClientRect();
    if (!view || !box) return null;
    const page = view.toPage({ x: clientX - box.left, y: clientY - box.top });
    return { position: Math.round(axis === "x" ? page.x : page.y), overRuler: axis === "x" ? clientX - box.left < rulerSize : clientY - box.top < rulerSize };
  }, []);

  function startNew(axis: "x" | "y", event: ReactPointerEvent<HTMLElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const at = positionAt(axis, event.clientX, event.clientY);
    const guide: Guide = { id: crypto.randomUUID(), axis, position: at?.position ?? 0 };
    commit([...guidesRef.current, guide]);
    setDrag({ id: guide.id, axis, pointerId: event.pointerId, isNew: true });
  }

  function startMove(guide: Guide, event: ReactPointerEvent<HTMLElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ id: guide.id, axis: guide.axis, pointerId: event.pointerId, isNew: false });
  }

  function moveDrag(event: ReactPointerEvent<HTMLElement>) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const at = positionAt(drag.axis, event.clientX, event.clientY);
    if (!at) return;
    const next = guidesRef.current.map((guide) => guide.id === drag.id ? { ...guide, position: at.position } : guide);
    guidesRef.current = next;
    setGuides(next);
  }

  function endDrag(event: ReactPointerEvent<HTMLElement>) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const at = positionAt(drag.axis, event.clientX, event.clientY);
    // Dropped back on its ruler: the guide goes away.
    if (!at || at.overRuler) commit(guidesRef.current.filter((guide) => guide.id !== drag.id));
    else commit(guidesRef.current);
    setDrag(null);
  }

  const dragHandlers = { onPointerMove: moveDrag, onPointerUp: endDrag, onPointerCancel: endDrag };

  const overlay = useCallback((view: CanvasScreenView) => {
    viewRef.current = view;
    if (!visible) return null;
    const step = tickStep(view.scale);
    const minor = step / 5;
    const left = view.toPage({ x: rulerSize, y: 0 }).x;
    const right = view.toPage({ x: view.width, y: 0 }).x;
    const top = view.toPage({ x: 0, y: rulerSize }).y;
    const bottom = view.toPage({ x: 0, y: view.height }).y;
    const ticks = (from: number, to: number) => {
      const out: Array<{ value: number; major: boolean }> = [];
      for (let value = Math.floor(from / minor) * minor; value <= to; value += minor) {
        out.push({ value: Math.round(value * 100) / 100, major: Math.abs(value / step - Math.round(value / step)) < 1e-6 });
      }
      return out;
    };
    const dragged = drag ? guides.find((guide) => guide.id === drag.id) : null;
    return (
      <div aria-hidden="true" className="canvas-guides pointer-events-none absolute inset-0 z-[26]" ref={rootRef}>
        {guides.map((guide) => {
          const at = guide.axis === "x" ? view.toScreen({ x: guide.position, y: 0 }).x : view.toScreen({ x: 0, y: guide.position }).y;
          return (
            <div
              className="canvas-guide"
              data-active={drag?.id === guide.id || undefined}
              data-axis={guide.axis}
              data-canvas-annotation=""
              key={guide.id}
              onDoubleClick={() => commit(guidesRef.current.filter((item) => item.id !== guide.id))}
              onPointerDown={(event) => startMove(guide, event)}
              style={guide.axis === "x" ? { left: at - 4 } : { top: at - 4 }}
              title="Drag to move · drag onto the ruler or double-click to remove"
              {...(drag?.id === guide.id ? dragHandlers : {})}
            />
          );
        })}
        <div
          className="canvas-ruler"
          data-axis="x"
          data-canvas-annotation=""
          onPointerDown={(event) => startNew("y", event)}
          onPointerLeave={() => setHover(null)}
          onPointerCancel={endDrag}
          onPointerMove={(event) => {
            if (drag?.isNew && drag.axis === "y") {
              moveDrag(event);
              return;
            }
            const at = positionAt("x", event.clientX, event.clientY);
            setHover(at ? { axis: "x", position: at.position } : null);
          }}
          onPointerUp={endDrag}
          title="Drag down for a horizontal guide"
        >
          <svg className="absolute inset-0 size-full overflow-visible">
            {ticks(left, right).map(({ value, major }) => {
              const x = view.toScreen({ x: value, y: 0 }).x;
              return (
                <g key={value}>
                  <line stroke="currentColor" strokeOpacity={major ? 0.5 : 0.22} x1={x} x2={x} y1={major ? 9 : 14} y2={rulerSize} />
                  {major ? <text fill="currentColor" fontSize="9" x={x + 3} y={10}>{value}</text> : null}
                </g>
              );
            })}
            {hover?.axis === "x" ? <line stroke="#FF3D7F" x1={view.toScreen({ x: hover.position, y: 0 }).x} x2={view.toScreen({ x: hover.position, y: 0 }).x} y1={0} y2={rulerSize} /> : null}
          </svg>
        </div>
        <div
          className="canvas-ruler"
          data-axis="y"
          data-canvas-annotation=""
          onPointerDown={(event) => startNew("x", event)}
          onPointerLeave={() => setHover(null)}
          onPointerCancel={endDrag}
          onPointerMove={(event) => {
            if (drag?.isNew && drag.axis === "x") {
              moveDrag(event);
              return;
            }
            const at = positionAt("y", event.clientX, event.clientY);
            setHover(at ? { axis: "y", position: at.position } : null);
          }}
          onPointerUp={endDrag}
          title="Drag right for a vertical guide"
        >
          <svg className="absolute inset-0 size-full overflow-visible">
            {ticks(top, bottom).map(({ value, major }) => {
              const y = view.toScreen({ x: 0, y: value }).y;
              return (
                <g key={value}>
                  <line stroke="currentColor" strokeOpacity={major ? 0.5 : 0.22} x1={major ? 9 : 14} x2={rulerSize} y1={y} y2={y} />
                  {major ? <text fill="currentColor" fontSize="9" transform={`rotate(-90 10 ${y - 3})`} x={10} y={y - 3}>{value}</text> : null}
                </g>
              );
            })}
            {hover?.axis === "y" ? <line stroke="#FF3D7F" x1={0} x2={rulerSize} y1={view.toScreen({ x: 0, y: hover.position }).y} y2={view.toScreen({ x: 0, y: hover.position }).y} /> : null}
          </svg>
        </div>
        <div className="canvas-ruler-corner" />
        {dragged ? (
          <span
            className="measure-badge absolute"
            style={dragged.axis === "x"
              ? { left: view.toScreen({ x: dragged.position, y: 0 }).x + 8, top: rulerSize + 8 }
              : { top: view.toScreen({ x: 0, y: dragged.position }).y + 8, left: rulerSize + 8 }}
          >
            {dragged.axis === "x" ? "X" : "Y"} {dragged.position}
          </span>
        ) : null}
      </div>
    );
  // The drag handlers read the latest drag through state each render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, guides, drag, hover, positionAt, commit]);

  return { overlay, guideCount: guides.length, clearGuides: () => commit([]) };
}
