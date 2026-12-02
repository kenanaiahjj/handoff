"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { CanvasFrameOption } from "./FrameNavigator";
import type { CanvasLayerView } from "./CanvasViewport";
import { showToast } from "@/src/components/shell/Toaster";

export type StampKind = "approved" | "needs_work" | "question";
export type ScreenStamp = { screenId: string; stamp: StampKind; userId: string; userName: string; userImage: string | null; createdAt: string };

export const stampKinds: Array<{ kind: StampKind; label: string; color: string }> = [
  { kind: "approved", label: "Approved", color: "#22C55E" },
  { kind: "needs_work", label: "Needs work", color: "#F59E0B" },
  { kind: "question", label: "Question", color: "#A78BFA" },
];

export function StampIcon({ kind, className = "size-3" }: { kind: StampKind; className?: string }) {
  return (
    <svg aria-hidden="true" className={className} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 16 16">
      {kind === "approved" ? <path d="m3.5 8.4 3 3 6-6.6" /> : null}
      {kind === "needs_work" ? <><path d="M8 3.5v5.2" /><path d="M8 11.6v.4" /></> : null}
      {kind === "question" ? <><path d="M6.1 6.1a2 2 0 1 1 2.6 1.9c-.5.2-.7.6-.7 1.1v.4" /><path d="M8 11.8v.3" /></> : null}
    </svg>
  );
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "?";
}

/**
 * Stamps: a quick verdict on a screen — Approved, Needs work or Question. One stamp per person per
 * screen on this version, seen by everyone. Chips sit above each screen's top-right corner; click a
 * chip to add or take back your own, and the selected screen gets a + to pick one.
 */
export function useCanvasStamps({ endpoint, screens, visible, selectedScreenId, canStamp }: {
  endpoint: string | null;
  screens: readonly CanvasFrameOption[];
  visible: boolean;
  selectedScreenId: string | null;
  canStamp: boolean;
}) {
  const [stamps, setStamps] = useState<ScreenStamp[]>([]);
  const [me, setMe] = useState<string | null>(null);
  const [pickerFor, setPickerFor] = useState<string | null>(null);
  // Burst animation key for the chip just stamped.
  const [justStamped, setJustStamped] = useState<string | null>(null);

  useEffect(() => {
    if (!endpoint) return;
    let cancelled = false;
    void fetch(endpoint, { cache: "no-store" })
      .then((response) => response.ok ? response.json() as Promise<{ stamps: ScreenStamp[]; me?: string }> : null)
      .then((payload) => {
        if (cancelled || !payload) return;
        setStamps(payload.stamps);
        setMe(payload.me ?? null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [endpoint]);

  const toggle = useCallback(async (screenId: string, kind: StampKind) => {
    if (!endpoint || !canStamp) return;
    const mine = stamps.find((stamp) => stamp.screenId === screenId && stamp.userId === me);
    const next = mine?.stamp === kind ? null : kind;
    const previous = stamps;
    // Optimistic: show it straight away, then take the server's list.
    if (me) {
      const others = stamps.filter((stamp) => !(stamp.screenId === screenId && stamp.userId === me));
      setStamps(next ? [...others, { screenId, stamp: next, userId: me, userName: mine?.userName ?? "You", userImage: mine?.userImage ?? null, createdAt: new Date().toISOString() }] : others);
    }
    if (next) setJustStamped(`${screenId}:${next}:${Date.now()}`);
    setPickerFor(null);
    try {
      const response = await fetch(endpoint, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ screenId, stamp: next }) });
      const payload = await response.json().catch(() => ({})) as { stamps?: ScreenStamp[]; me?: string; error?: string };
      if (!response.ok || !payload.stamps) throw new Error(payload.error ?? "The stamp couldn’t be saved.");
      setStamps(payload.stamps);
      if (payload.me) setMe(payload.me);
    } catch (cause) {
      setStamps(previous);
      showToast(cause instanceof Error ? cause.message : "The stamp couldn’t be saved.", "error");
    }
  }, [canStamp, endpoint, me, stamps]);

  const byScreen = useMemo(() => {
    const map = new Map<string, ScreenStamp[]>();
    for (const stamp of stamps) map.set(stamp.screenId, [...(map.get(stamp.screenId) ?? []), stamp]);
    return map;
  }, [stamps]);

  const overlay = useCallback((view: CanvasLayerView) => {
    if (!visible) return null;
    const k = view.inverseScale;
    return screens.map((screen) => {
      const list = byScreen.get(screen.id) ?? [];
      const selected = screen.id === selectedScreenId;
      if (!list.length && !(selected && canStamp)) return null;
      return (
        <div
          className="stamp-row absolute z-[31]"
          data-canvas-annotation=""
          data-canvas-chrome=""
          key={screen.id}
          onPointerDown={(event) => event.stopPropagation()}
          style={{ left: screen.sourceX + screen.sourceWidth - view.originX, top: screen.sourceY - view.originY, transform: `translate(-100%, calc(-100% - ${8 * k}px)) scale(${k})`, transformOrigin: "bottom right" }}
        >
          {stampKinds.map(({ kind, label, color }) => {
            const of = list.filter((stamp) => stamp.stamp === kind);
            if (!of.length) return null;
            const mine = of.some((stamp) => stamp.userId === me);
            const burst = justStamped?.startsWith(`${screen.id}:${kind}:`) ? justStamped : undefined;
            return (
              <button
                aria-pressed={mine}
                className="stamp-chip"
                data-burst={burst ? "" : undefined}
                disabled={!canStamp}
                key={burst ?? kind}
                onClick={() => void toggle(screen.id, kind)}
                style={{ ["--stamp" as string]: color }}
                title={`${label}: ${of.map((stamp) => stamp.userId === me ? "You" : stamp.userName).join(", ")}${canStamp ? (mine ? " · click to take yours back" : " · click to add yours") : ""}`}
                type="button"
              >
                <span className="stamp-chip-icon"><StampIcon kind={kind} /></span>
                <span className="stamp-chip-label">{label}</span>
                <span className="stamp-faces">
                  {of.slice(0, 3).map((stamp) => stamp.userImage
                    // eslint-disable-next-line @next/next/no-img-element -- small avatar from the user's profile URL.
                    ? <img alt="" className="stamp-face" key={stamp.userId} src={stamp.userImage} />
                    : <span className="stamp-face" key={stamp.userId}>{initials(stamp.userName)}</span>)}
                  {of.length > 3 ? <span className="stamp-face">+{of.length - 3}</span> : null}
                </span>
              </button>
            );
          })}
          {selected && canStamp ? (
            <span className="relative">
              <button aria-expanded={pickerFor === screen.id} aria-label="Stamp this screen" className="stamp-add" onClick={() => setPickerFor((current) => current === screen.id ? null : screen.id)} title="Stamp this screen" type="button">
                <svg aria-hidden="true" className="size-3" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" viewBox="0 0 16 16"><path d="M8 3.5v9M3.5 8h9" /></svg>
                {list.length ? null : <span>Stamp</span>}
              </button>
              {pickerFor === screen.id ? (
                <span className="stamp-picker" role="menu">
                  {stampKinds.map(({ kind, label, color }) => {
                    const mine = list.some((stamp) => stamp.stamp === kind && stamp.userId === me);
                    return (
                      <button aria-checked={mine} className="stamp-picker-item" key={kind} onClick={() => void toggle(screen.id, kind)} role="menuitemradio" style={{ ["--stamp" as string]: color }} type="button">
                        <span className="stamp-chip-icon"><StampIcon kind={kind} /></span>
                        {label}
                      </button>
                    );
                  })}
                </span>
              ) : null}
            </span>
          ) : null}
        </div>
      );
    });
  }, [byScreen, canStamp, justStamped, me, pickerFor, screens, selectedScreenId, toggle, visible]);

  return { overlay, toggle, stampCount: stamps.length, stampsFor: (screenId: string) => byScreen.get(screenId) ?? [], me };
}
