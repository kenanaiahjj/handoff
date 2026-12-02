"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CanvasFrameOption } from "./FrameNavigator";
import type { CanvasLayerView, CanvasPagePoint, CanvasPointerTool } from "./CanvasViewport";
import { showToast } from "@/src/components/shell/Toaster";

export type CanvasFlow = { id: string; fromScreenId: string; toScreenId: string; label: string; createdAt: string; createdByName: string | null };
type Rect = { x: number; y: number; width: number; height: number };
type Side = "left" | "right" | "top" | "bottom";

const flowColor = "#3B82F6";

function screenAt(screens: readonly CanvasFrameOption[], point: CanvasPagePoint) {
  for (let index = screens.length - 1; index >= 0; index -= 1) {
    const screen = screens[index];
    if (point.x >= screen.sourceX && point.x <= screen.sourceX + screen.sourceWidth && point.y >= screen.sourceY && point.y <= screen.sourceY + screen.sourceHeight) return screen;
  }
  return null;
}

function anchor(rect: Rect, side: Side) {
  if (side === "left") return { x: rect.x, y: rect.y + rect.height / 2 };
  if (side === "right") return { x: rect.x + rect.width, y: rect.y + rect.height / 2 };
  if (side === "top") return { x: rect.x + rect.width / 2, y: rect.y };
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height };
}

const normals: Record<Side, CanvasPagePoint> = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 } };

/** A curve from the side of one screen facing the other, to the facing side of the other. */
function flowPath(from: Rect, to: Rect | CanvasPagePoint) {
  const target: Rect = "width" in to ? to : { x: to.x, y: to.y, width: 0, height: 0 };
  const fromCenter = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
  const toCenter = { x: target.x + target.width / 2, y: target.y + target.height / 2 };
  const dx = toCenter.x - fromCenter.x;
  const dy = toCenter.y - fromCenter.y;
  const horizontal = Math.abs(dx) >= Math.abs(dy) * 0.6;
  const fromSide: Side = horizontal ? (dx >= 0 ? "right" : "left") : (dy >= 0 ? "bottom" : "top");
  const toSide: Side = horizontal ? (dx >= 0 ? "left" : "right") : (dy >= 0 ? "top" : "bottom");
  const start = anchor(from, fromSide);
  const end = "width" in to ? anchor(target, toSide) : toCenter;
  const reach = Math.max(40, Math.hypot(end.x - start.x, end.y - start.y) * 0.4);
  const c1 = { x: start.x + normals[fromSide].x * reach, y: start.y + normals[fromSide].y * reach };
  const c2 = { x: end.x + normals[toSide].x * reach, y: end.y + normals[toSide].y * reach };
  // The curve's midpoint (t = 0.5), where its label sits.
  const mid = { x: (start.x + 3 * c1.x + 3 * c2.x + end.x) / 8, y: (start.y + 3 * c1.y + 3 * c2.y + end.y) / 8 };
  return { start, c1, c2, end, mid, horizontal };
}

const rectOf = (screen: CanvasFrameOption): Rect => ({ x: screen.sourceX, y: screen.sourceY, width: screen.sourceWidth, height: screen.sourceHeight });

/**
 * Flow arrows (F): designers draw "this leads to that" arrows between screens — click the screen it
 * starts from, then the one it goes to. Everyone on the handoff sees them; click an arrow's label to
 * name or remove it. Arrows whose screens aren't in the open version are hidden.
 */
export function useCanvasFlows({ endpoint, screens, active, visible, canEdit }: {
  endpoint: string | null;
  screens: readonly CanvasFrameOption[];
  active: boolean;
  visible: boolean;
  canEdit: boolean;
}) {
  const [flows, setFlows] = useState<CanvasFlow[]>([]);
  const [fromId, setFromId] = useState<string | null>(null);
  const [pointer, setPointer] = useState<CanvasPagePoint | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) {
    setWasActive(active);
    setFromId(null);
    setPointer(null);
  }
  const viewRef = useRef<CanvasLayerView>({ inverseScale: 1, originX: 0, originY: 0 });

  useEffect(() => {
    if (!endpoint) return;
    let cancelled = false;
    void fetch(endpoint, { cache: "no-store" })
      .then((response) => response.ok ? response.json() as Promise<{ flows: CanvasFlow[] }> : null)
      .then((payload) => { if (!cancelled && payload) setFlows(payload.flows); })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [endpoint]);

  const send = useCallback(async (method: "POST" | "PATCH" | "DELETE", body: object) => {
    if (!endpoint) return;
    try {
      const response = await fetch(endpoint, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const payload = await response.json().catch(() => ({})) as { flows?: CanvasFlow[]; error?: string };
      if (!response.ok || !payload.flows) throw new Error(payload.error ?? "The flow couldn’t be saved.");
      setFlows(payload.flows);
      return payload.flows;
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : "The flow couldn’t be saved.", "error");
      return null;
    }
  }, [endpoint]);

  const pointerTool = useMemo<CanvasPointerTool | null>(() => active && canEdit ? {
    cursor: fromId ? "alias" : "pointer",
    onDown: (point) => {
      const screen = screenAt(screens, point);
      if (!screen) {
        setFromId(null);
        return;
      }
      if (!fromId) {
        setFromId(screen.id);
        return;
      }
      if (screen.id === fromId) return;
      const from = fromId;
      setFromId(null);
      void send("POST", { fromScreenId: from, toScreenId: screen.id, label: "" }).then((next) => {
        const created = next?.findLast((flow) => flow.fromScreenId === from && flow.toScreenId === screen.id);
        if (created) setSelectedId(created.id);
      });
    },
    onMove: (point) => setPointer(point),
    onLeave: () => setPointer(null),
  } : null, [active, canEdit, fromId, screens, send]);

  const byId = useMemo(() => new Map(screens.map((screen) => [screen.id, screen])), [screens]);
  const shown = useMemo(() => flows.filter((flow) => byId.has(flow.fromScreenId) && byId.has(flow.toScreenId)), [byId, flows]);

  const overlay = useCallback((view: CanvasLayerView) => {
    viewRef.current = view;
    if (!visible && !active) return null;
    const k = view.inverseScale;
    const shift = (point: CanvasPagePoint) => `${point.x - view.originX} ${point.y - view.originY}`;
    const from = fromId ? byId.get(fromId) : null;
    const hovered = active && pointer ? screenAt(screens, pointer) : null;
    const preview = from && pointer ? flowPath(rectOf(from), hovered && hovered.id !== from.id ? rectOf(hovered) : pointer) : null;
    return (
      <>
        <svg aria-hidden="true" className="pointer-events-none absolute left-0 top-0 z-[29] overflow-visible" height="1" width="1">
          <defs>
            <marker id="flow-arrow" markerHeight="8" markerUnits="userSpaceOnUse" markerWidth="8" orient="auto" refX="7" refY="4" viewBox="0 0 8 8">
              <path d="M0 0.5 7.5 4 0 7.5 1.8 4Z" fill={flowColor} />
            </marker>
          </defs>
          {active && hovered ? (
            <rect fill={`${flowColor}14`} height={hovered.sourceHeight} rx={6 * k} stroke={flowColor} strokeWidth={2 * k} width={hovered.sourceWidth} x={hovered.sourceX - view.originX} y={hovered.sourceY - view.originY} />
          ) : null}
          {from ? (
            <rect fill="none" height={from.sourceHeight} rx={6 * k} stroke={flowColor} strokeDasharray={`${6 * k} ${4 * k}`} strokeWidth={2 * k} width={from.sourceWidth} x={from.sourceX - view.originX} y={from.sourceY - view.originY} />
          ) : null}
          {shown.map((flow) => {
            const path = flowPath(rectOf(byId.get(flow.fromScreenId)!), rectOf(byId.get(flow.toScreenId)!));
            const d = `M${shift(path.start)} C${shift(path.c1)} ${shift(path.c2)} ${shift(path.end)}`;
            const selected = flow.id === selectedId;
            return (
              <g key={flow.id}>
                <path className="flow-path-glow" d={d} fill="none" stroke={flowColor} strokeOpacity={selected ? 0.3 : 0} strokeWidth={8 * k} />
                <path d={d} fill="none" markerEnd="url(#flow-arrow)" stroke={flowColor} strokeLinecap="round" strokeWidth={2 * k} style={{ ["--flow-k" as string]: k }} className="flow-path" />
                <circle cx={path.start.x - view.originX} cy={path.start.y - view.originY} fill={flowColor} r={3.5 * k} />
              </g>
            );
          })}
          {preview ? (
            <path d={`M${shift(preview.start)} C${shift(preview.c1)} ${shift(preview.c2)} ${shift(preview.end)}`} fill="none" markerEnd="url(#flow-arrow)" stroke={flowColor} strokeDasharray={`${6 * k} ${5 * k}`} strokeWidth={2 * k} />
          ) : null}
        </svg>
        {shown.map((flow) => {
          const path = flowPath(rectOf(byId.get(flow.fromScreenId)!), rectOf(byId.get(flow.toScreenId)!));
          return (
            <FlowLabel
              canEdit={canEdit}
              flow={flow}
              key={flow.id}
              onDelete={() => { setSelectedId(null); void send("DELETE", { id: flow.id }); }}
              onRename={(label) => void send("PATCH", { id: flow.id, label })}
              onSelect={(open) => setSelectedId(open ? flow.id : null)}
              selected={flow.id === selectedId}
              style={{
                left: path.mid.x - view.originX,
                top: path.mid.y - view.originY,
                // Beside the line rather than on it, so a short arrow between close screens still shows.
                transform: path.horizontal ? `scale(${k}) translate(-50%, calc(-100% - 6px))` : `scale(${k}) translate(8px, -50%)`,
                transformOrigin: "0 0",
              }}
              toName={byId.get(flow.toScreenId)?.name ?? ""}
            />
          );
        })}
        {active && canEdit ? (
          <span className="flow-hint pointer-events-none absolute z-30" style={pointer ? { left: pointer.x - view.originX + 14 * k, top: pointer.y - view.originY + 14 * k, transform: `scale(${k})`, transformOrigin: "top left" } : { display: "none" }}>
            {from ? `From “${from.name}” → click where it goes` : "Click the screen the flow starts from"}
          </span>
        ) : null}
      </>
    );
  }, [active, byId, canEdit, fromId, pointer, screens, selectedId, send, shown, visible]);

  return { overlay, pointerTool, flowCount: shown.length, cancelPick: () => setFromId(null), picking: Boolean(fromId) };
}

function FlowLabel({ flow, toName, selected, canEdit, style, onSelect, onRename, onDelete }: {
  flow: CanvasFlow;
  toName: string;
  selected: boolean;
  canEdit: boolean;
  style: React.CSSProperties;
  onSelect: (open: boolean) => void;
  onRename: (label: string) => void;
  onDelete: () => void;
}) {
  const [draft, setDraft] = useState(flow.label);
  const [synced, setSynced] = useState(flow.label);
  if (synced !== flow.label) {
    setSynced(flow.label);
    setDraft(flow.label);
  }
  return (
    <div className="flow-label absolute z-30" data-canvas-annotation="" data-canvas-chrome="" data-selected={selected || undefined} style={style}>
      <button className="flow-label-chip" onClick={() => onSelect(!selected)} onPointerDown={(event) => event.stopPropagation()} title={`Goes to ${toName}`} type="button">
        <svg aria-hidden="true" className="size-3" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.6" viewBox="0 0 16 16"><path d="M3 8h9M9 4.5 12.5 8 9 11.5" /></svg>
        <span>{flow.label || toName}</span>
      </button>
      {selected ? (
        <div className="flow-label-popover" onPointerDown={(event) => event.stopPropagation()}>
          <p className="text-[10.5px] text-foreground-subtle">Goes to <span className="text-foreground">{toName}</span>{flow.createdByName ? ` · by ${flow.createdByName.split(" ")[0]}` : ""}</p>
          {canEdit ? (
            <>
              <input
                aria-label="What leads here"
                autoFocus
                className="mt-2 h-8 w-full rounded-[7px] border border-white/[0.08] bg-white/[0.04] px-2 text-[12px] text-foreground outline-none focus:border-white/25"
                maxLength={80}
                onBlur={() => { if (draft.trim() !== flow.label) onRename(draft.trim()); }}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  event.stopPropagation();
                  if (event.key === "Enter") (event.target as HTMLInputElement).blur();
                  if (event.key === "Escape") onSelect(false);
                }}
                placeholder="What leads here? e.g. Tap “Continue”"
                value={draft}
              />
              <button className="mt-2 text-[11px] text-[#ff8a80] hover:text-[#ffb3ab]" onClick={onDelete} type="button">Delete arrow</button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
