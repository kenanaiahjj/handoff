"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { showToast } from "@/src/components/shell/Toaster";
import { AssetCrate, CRATE_FRONT_TOP, CRATE_RIM } from "./AssetCrate";
import type { CanvasFrameOption } from "./FrameNavigator";
import { download, renderRaster, safeName, type Area } from "./InspectorExport";

/** What a screen-list row puts on a drag, so the box can take it. */
export const assetDragType = "application/x-asbir-asset";

type LayerExport = { downloadUrl: string; fileName: string; contentType: "image/png" | "image/svg+xml" };
export type AssetBoxItem = {
  key: string;
  kind: "screen" | "element";
  frameId: string;
  name: string;
  /** Part of the screen to cut out, in design px. Whole screen when missing. */
  area?: Area;
  layerExport?: LayerExport | null;
};
type Origin = { x: number; y: number } | DOMRect | null;
type BoxFormat = "original" | "png" | "jpg";

export type AssetBoxApi = {
  items: AssetBoxItem[];
  has: (key: string) => boolean;
  add: (items: AssetBoxItem[], origin?: Origin) => void;
  remove: (key: string) => void;
  toggleOpen: () => void;
};

const AssetBoxContext = createContext<AssetBoxApi | null>(null);
const AssetDockContext = createContext<ReactNode>(null);

/** Where the box itself sits: inside the canvas area, so it floats over the canvas only. */
export function AssetBoxDock() {
  return useContext(AssetDockContext);
}

/** The asset box, when the canvas has one; components outside a canvas get null and hide their button. */
export function useAssetBox() {
  return useContext(AssetBoxContext);
}

export const screenAssetKey = (frameId: string) => `screen:${frameId}`;
export const elementAssetKey = (frameId: string, nodeId: string) => `element:${frameId}:${nodeId}`;

export function screenAsset(screen: CanvasFrameOption): AssetBoxItem {
  return { key: screenAssetKey(screen.id), kind: "screen", frameId: screen.id, name: screen.name };
}

function readItems(key: string): AssetBoxItem[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(saved) ? saved.filter((item) => item && typeof item.key === "string" && typeof item.frameId === "string") : [];
  } catch {
    return [];
  }
}

function writeItems(key: string, items: AssetBoxItem[]) {
  try {
    if (items.length) localStorage.setItem(key, JSON.stringify(items));
    else localStorage.removeItem(key);
  } catch {
    // Storage blocked: the box lasts until the page reloads.
  }
}

/** What tumbles out when the box is emptied: design odds and ends, for fun. */
const SPILL = ["🎨", "✏️", "📐", "💎", "⭐️", "🧩", "📱", "🪄", "🖼️", "✨", "🖍️", "📎", "🔮", "🍩"];
const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A cut-out of the screen image, sized to fit a tile, without loading anything but the screen image. */
function AssetThumb({ screen, area, size }: { screen: CanvasFrameOption; area?: Area; size: number }) {
  const crop = area ?? { x: 0, y: 0, width: screen.sourceWidth, height: screen.sourceHeight };
  const fit = Math.min(size / Math.max(1, crop.width), size / Math.max(1, crop.height));
  return (
    <span
      aria-hidden="true"
      className="asset-thumb"
      style={{
        width: Math.max(4, crop.width * fit),
        height: Math.max(4, crop.height * fit),
        backgroundImage: `url("${screen.imageSrc}")`,
        backgroundSize: `${screen.sourceWidth * fit}px ${screen.sourceHeight * fit}px`,
        backgroundPosition: `${-crop.x * fit}px ${-crop.y * fit}px`,
      }}
    />
  );
}

/**
 * The asset box (B): a little box in the corner of the canvas that collects screens and elements —
 * drag a screen from the list onto it, or use "Add to box" from the selection bar, the right-click
 * menu or the inspector — then download everything as one zip. Kept on this device per version.
 */
export function AssetBoxProvider({ storageKey, screens, zipName, apiRef, children }: {
  storageKey: string;
  /** For the canvas around the box: its right-click menu and the B key. */
  apiRef?: RefObject<AssetBoxApi | null>;
  screens: readonly CanvasFrameOption[];
  zipName: string;
  children: ReactNode;
}) {
  const [items, setItems] = useState<AssetBoxItem[]>([]);
  const [open, setOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [over, setOver] = useState(false);
  const [hovering, setHovering] = useState(false);
  const [format, setFormat] = useState<BoxFormat>("original");
  const [scale, setScale] = useState(2);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [celebrate, setCelebrate] = useState(0);
  const dockRef = useRef<HTMLButtonElement | null>(null);
  const itemsRef = useRef(items);

  useEffect(() => {
    const saved = readItems(storageKey);
    itemsRef.current = saved;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the box lives in localStorage, only readable after mount.
    setItems(saved);
    // Another tab on the same version changed the box: follow it, so this tab doesn't say
    // "already in the box" for something emptied there, or write back what was taken out.
    const sync = (event: StorageEvent) => {
      if (event.key !== storageKey && event.key !== null) return;
      const next = readItems(storageKey);
      itemsRef.current = next;
      setItems(next);
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [storageKey]);

  const commit = useCallback((next: AssetBoxItem[]) => {
    itemsRef.current = next;
    setItems(next);
    writeItems(storageKey, next);
  }, [storageKey]);

  const byId = useMemo(() => new Map(screens.map((screen) => [screen.id, screen])), [screens]);
  // Items whose screen isn't in this version any more drop out quietly.
  const shown = useMemo(() => items.filter((item) => byId.has(item.frameId)), [byId, items]);

  /** Items still in the air: the lid stays open until the last one lands. */
  const [inFlight, setInFlight] = useState(0);
  const flyingRef = useRef(0);
  /** The space between the box's back wall and its glass front, where flying copies land. */
  const insideRef = useRef<HTMLSpanElement | null>(null);
  const crateRef = useRef<HTMLSpanElement | null>(null);
  /** A short bubble beside the box, such as "Already in the box". */
  const [note, setNote] = useState<{ text: string; id: number } | null>(null);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const say = useCallback((text: string, nope = false) => {
    clearTimeout(noteTimer.current);
    setNote({ text, id: Date.now() });
    noteTimer.current = setTimeout(() => setNote(null), 2400);
    // Shake its head: already have that one.
    if (nope && !reducedMotion()) {
      crateRef.current?.animate([
        { transform: "translateX(0)" }, { transform: "translateX(-4px) rotate(-3deg)" }, { transform: "translateX(4px) rotate(3deg)" },
        { transform: "translateX(-3px) rotate(-2deg)" }, { transform: "translateX(2px) rotate(1deg)" }, { transform: "translateX(0)" },
      ], { duration: 420, easing: "ease-in-out" });
    }
  }, []);
  useEffect(() => () => clearTimeout(noteTimer.current), []);
  /** Something landed: the box squashes and springs back. */
  const gulp = useCallback(() => {
    if (reducedMotion()) return;
    crateRef.current?.animate([
      { transform: "scale(1)" }, { transform: "scale(1.1, 0.88)", offset: 0.3 }, { transform: "scale(0.96, 1.05)", offset: 0.62 }, { transform: "scale(1)" },
    ], { duration: 440, easing: "cubic-bezier(0.3, 1.4, 0.5, 1)" });
  }, []);

  /**
   * A copy of the screen lifts off where it sits on the canvas (or where it was added from), arcs
   * over to the box, hovers above the open lid and sinks in behind the glass front.
   */
  const fly = useCallback((item: AssetBoxItem, origin: Origin, delay: number) => {
    const inside = insideRef.current;
    const box = inside?.getBoundingClientRect();
    const screen = byId.get(item.frameId);
    if (!inside || !box || !screen || reducedMotion()) return false;
    const crop = item.area ?? { x: 0, y: 0, width: screen.sourceWidth, height: screen.sourceHeight };
    const aspect = Math.max(1, crop.width) / Math.max(1, crop.height);
    // Start from the screen itself when it's on screen, so the copy peels off the real thing.
    const onCanvas = item.kind === "screen" ? document.querySelector<HTMLElement>(`[data-asset-screen="${CSS.escape(item.frameId)}"]`)?.getBoundingClientRect() : undefined;
    const visibleOnCanvas = onCanvas && onCanvas.width > 4 && onCanvas.right > 0 && onCanvas.bottom > 0 && onCanvas.left < window.innerWidth && onCanvas.top < window.innerHeight;
    let from: { x: number; y: number };
    let width: number;
    if (visibleOnCanvas) {
      from = { x: onCanvas.left + onCanvas.width / 2, y: onCanvas.top + onCanvas.height / 2 };
      width = Math.min(onCanvas.width, 280 * Math.min(1, aspect));
    } else {
      // Where it was added from (a button, a menu), or else the middle of the canvas.
      const area = (inside.closest(".asset-box") as HTMLElement | null)?.offsetParent?.getBoundingClientRect();
      from = origin ? ("width" in origin ? { x: origin.left + origin.width / 2, y: origin.top + origin.height / 2 } : origin)
        : area ? { x: area.left + area.width / 2, y: area.top + area.height / 2 } : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
      width = 96 * Math.min(1, aspect);
    }
    width = Math.max(10, width);
    const height = Math.max(10, width / aspect);
    const fit = width / Math.max(1, crop.width);
    const makeGhost = (left: number, top: number, className: string) => {
      const ghost = document.createElement("span");
      ghost.className = className;
      Object.assign(ghost.style, {
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
        height: `${height}px`,
        backgroundImage: `url("${screen.imageSrc}")`,
        backgroundSize: `${screen.sourceWidth * fit}px ${screen.sourceHeight * fit}px`,
        backgroundPosition: `${-crop.x * fit}px ${-crop.y * fit}px`,
      });
      return ghost;
    };
    const small = 24 / Math.max(width, height);
    const hoverScale = small * 1.1;
    const endHeight = height * small;
    const at = (x: number, y: number, scale: number, rotate: number) => `translate(${x}px, ${y}px) scale(${scale}) rotate(${rotate}deg)`;
    // Just above the middle of the box's open top.
    const hoverAt = (rect: DOMRect) => ({ x: rect.left + rect.width / 2, y: rect.top + rect.height * CRATE_RIM - endHeight * 0.75 });
    const target = hoverAt(box);
    const dx = target.x - from.x;
    const dy = target.y - from.y;
    const lift = Math.min(170, Math.max(70, Math.hypot(dx, dy) * 0.3));

    flyingRef.current += 1;
    setInFlight(flyingRef.current);
    let done = false;
    const land = () => {
      if (done) return;
      done = true;
      flyingRef.current = Math.max(0, flyingRef.current - 1);
      setInFlight(flyingRef.current);
      if (!flyingRef.current) gulp();
    };

    // 1. The flight, drawn above everything so no panel or canvas edge clips it.
    const flier = makeGhost(from.x - width / 2, from.y - height / 2, "asset-fly asset-fly-free");
    document.body.appendChild(flier);
    const flight = flier.animate([
      { transform: at(0, 0, 1, 0), offset: 0 },
      { transform: at(0, -10, 1.04, -2), offset: 0.14 },
      { transform: at(dx * 0.45, dy * 0.45 - lift, Math.max(small * 3, 0.42), 5), offset: 0.62 },
      { transform: at(dx, dy, hoverScale, -3), offset: 1 },
    ], { duration: 620, delay, easing: "cubic-bezier(0.5, 0, 0.25, 1)", fill: "both" });
    flight.oncancel = () => { flier.remove(); land(); };
    flight.onfinish = () => {
      flier.remove();
      // 2. The drop: handed to the box, between its back wall and glass front, so it sinks in.
      const now = inside.getBoundingClientRect();
      const spot = hoverAt(now);
      const dropper = makeGhost(spot.x - now.left - width / 2, spot.y - now.top - height / 2, "asset-fly");
      inside.appendChild(dropper);
      const drop = dropper.animate([
        { transform: at(0, 0, hoverScale, -3) },
        // Down past where the glass front starts, shrinking to fit, so it ends up wholly behind it.
        { transform: at(0, (CRATE_FRONT_TOP - CRATE_RIM) * now.height + endHeight * 0.75 + endHeight * 0.36 + 1, small * 0.72, 0) },
      ], { duration: 220, easing: "cubic-bezier(0.55, 0, 0.8, 0.4)", fill: "both" });
      drop.onfinish = drop.oncancel = () => { dropper.remove(); land(); };
    };
    return true;
  }, [byId, gulp]);

  const add = useCallback((incoming: AssetBoxItem[], origin: Origin = null) => {
    // Only what the box shows counts as already in it: an item whose screen isn't in this version
    // is hidden, so it is replaced rather than blocking the add.
    const current = itemsRef.current.filter((existing) => byId.has(existing.frameId) || !incoming.some((item) => item.key === existing.key));
    const fresh = incoming.filter((item, index) => !current.some((existing) => existing.key === item.key) && incoming.findIndex((other) => other.key === item.key) === index);
    if (!fresh.length) {
      say(incoming.length === 1 ? `“${incoming[0].name}” is already in the box` : `All ${incoming.length} are already in the box`, true);
      return;
    }
    const already = incoming.length - fresh.length;
    if (already) say(`Added ${fresh.length} · ${already} ${already === 1 ? "was" : "were"} already in the box`);
    commit([...current, ...fresh]);
    // The dock may only appear with this first item: measure it once it has laid out.
    requestAnimationFrame(() => {
      const flew = fresh.slice(0, 8).map((item, index) => fly(item, origin, index * 70)).some(Boolean);
      if (!flew) gulp();
    });
  }, [byId, commit, fly, gulp, say]);

  const remove = useCallback((key: string) => commit(itemsRef.current.filter((item) => item.key !== key)), [commit]);

  const panelRef = useRef<HTMLDivElement | null>(null);
  /** Emptying in progress: the box stays up with its flaps open until everything has spilled out. */
  const [emptying, setEmptying] = useState(false);
  /** What was in the box when it was emptied, shown while its tiles dissolve. */
  const [leaving, setLeaving] = useState<AssetBoxItem[] | null>(null);
  /**
   * Emptying the box: the tiles dissolve up out of the panel, the panel closes, then the box tips
   * onto its side, a handful of odds and ends spills out in an arc and tumbles away, and it rights itself.
   */
  const empty = useCallback(() => {
    const was = itemsRef.current;
    // Emptied at once, so anything added while it animates goes in (and isn't "already in the box");
    // the panel keeps showing what was there until it has dissolved.
    commit([]);
    if (reducedMotion() || !was.length) return;
    setLeaving(was);
    setEmptying(true);
    const tiles = [...(panelRef.current?.querySelectorAll<HTMLElement>(".asset-tile") ?? [])];
    tiles.forEach((tile, index) => tile.animate([
      { transform: "none", filter: "blur(0)", opacity: 1 },
      { transform: "translateY(-14px) scale(0.86)", filter: "blur(6px)", opacity: 0 },
    ], { duration: 280, delay: Math.min(index, 8) * 35, easing: "cubic-bezier(0.4, 0, 0.6, 1)", fill: "forwards" }));
    const dissolve = 280 + Math.min(tiles.length - 1, 8) * 35;

    window.setTimeout(() => {
      setOpen(false);
      setLeaving(null);
      const crate = crateRef.current;
      const inside = insideRef.current?.getBoundingClientRect();
      // Tip over onto its right side (pivoting on that bottom corner), give a shake, then rock back upright.
      if (crate) crate.style.transformOrigin = "88% 92%";
      const tip = crate?.animate([
        { transform: "rotate(0deg)", offset: 0 },
        { transform: "rotate(62deg)", offset: 0.28, easing: "cubic-bezier(0.3, 0, 0.3, 1)" },
        { transform: "rotate(56deg)", offset: 0.4 },
        { transform: "rotate(64deg)", offset: 0.5 },
        { transform: "rotate(60deg)", offset: 0.62, easing: "cubic-bezier(0.5, 0, 0.2, 1.4)" },
        { transform: "rotate(0deg)", offset: 1 },
      ], { duration: 1250, easing: "ease-in-out" });
      if (tip && crate) tip.onfinish = tip.oncancel = () => { crate.style.transformOrigin = ""; };
      // What was inside pours out of the mouth and falls away, spinning.
      if (inside) {
        // Where the open top points once the box is on its side.
        const mouth = { x: inside.left + inside.width * 1.1, y: inside.top + inside.height * 0.38 };
        // Not what was inside: a playful handful of odds and ends tumbling out.
        const picks = [...SPILL].sort(() => Math.random() - 0.5).slice(0, 9);
        picks.forEach((glyph, index) => {
          const bit = document.createElement("span");
          bit.className = "asset-spill";
          bit.textContent = glyph;
          Object.assign(bit.style, { left: `${mouth.x}px`, top: `${mouth.y}px`, fontSize: `${30 + Math.round(Math.random() * 14)}px` });
          document.body.appendChild(bit);
          const reach = 36 + index * 20 + Math.random() * 30;
          const rise = 40 + Math.random() * 56;
          const spin = (Math.random() < 0.5 ? 1 : -1) * (140 + Math.random() * 260);
          const spill = bit.animate([
            { transform: "translate(0, 0) scale(0.4) rotate(0deg)", opacity: 0 },
            { transform: `translate(${reach * 0.25}px, ${-rise * 0.8}px) scale(1) rotate(${spin * 0.15}deg)`, opacity: 1, offset: 0.18 },
            { transform: `translate(${reach * 0.6}px, ${-rise}px) scale(1) rotate(${spin * 0.45}deg)`, opacity: 1, offset: 0.4 },
            { transform: `translate(${reach}px, ${120 + Math.random() * 40}px) scale(0.85) rotate(${spin}deg)`, opacity: 0 },
          ], { duration: 950, delay: 280 + index * 55, easing: "cubic-bezier(0.35, 0, 0.65, 1)", fill: "both" });
          spill.onfinish = spill.oncancel = () => bit.remove();
        });
      }
      window.setTimeout(() => setEmptying(false), 1300);
    }, dissolve);
  }, [commit]);
  const toggleOpen = useCallback(() => setOpen((value) => !value), []);
  const has = useCallback((key: string) => shown.some((item) => item.key === key), [shown]);

  // Light up as a drop target while a screen is dragged anywhere on the page.
  useEffect(() => {
    const start = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes(assetDragType)) setDragging(true);
    };
    const end = () => {
      setDragging(false);
      setOver(false);
    };
    window.addEventListener("dragstart", start);
    window.addEventListener("dragend", end);
    window.addEventListener("drop", end);
    return () => {
      window.removeEventListener("dragstart", start);
      window.removeEventListener("dragend", end);
      window.removeEventListener("drop", end);
    };
  }, []);

  async function downloadAll() {
    const list = shown;
    if (!list.length || progress) return;
    setProgress({ done: 0, total: list.length });
    try {
      const used = new Set<string>();
      const unique = (name: string) => {
        let candidate = name;
        for (let index = 2; used.has(candidate); index += 1) candidate = name.replace(/(\.[a-z0-9]+)$/i, `-${index}$1`);
        used.add(candidate);
        return candidate;
      };
      const width = Math.max(2, String(list.length).length);
      const files: Array<[string, Uint8Array]> = [];
      let done = 0;
      // A few at a time: each one decodes a screen image.
      const queue = [...list.entries()];
      async function worker() {
        for (let next = queue.shift(); next; next = queue.shift()) {
          const [index, item] = next;
          const screen = byId.get(item.frameId)!;
          const prefix = `${String(index + 1).padStart(width, "0")}-${safeName(item.name)}`;
          const suffix = scale === 1 ? "" : `@${scale}x`;
          let blob: Blob;
          let name: string;
          if (format === "original" && item.kind === "screen") {
            const response = await fetch(screen.imageSrc, { cache: "no-store" });
            if (!response.ok) throw new Error(`“${item.name}” couldn’t be loaded.`);
            blob = await response.blob();
            name = `${prefix}.${/\.([a-z0-9]+)$/i.exec(screen.fileName)?.[1]?.toLowerCase() ?? "png"}`;
          } else if (format === "original" && item.layerExport) {
            const response = await fetch(item.layerExport.downloadUrl, { cache: "no-store" });
            if (!response.ok) throw new Error(`“${item.name}” couldn’t be loaded.`);
            blob = await response.blob();
            name = `${prefix}.${item.layerExport.contentType === "image/svg+xml" ? "svg" : "png"}`;
          } else {
            const area = item.area ?? { x: 0, y: 0, width: screen.sourceWidth, height: screen.sourceHeight };
            const raster = format === "jpg" ? "jpg" : "png";
            blob = await renderRaster(screen, area, scale, raster);
            name = `${prefix}${suffix}.${raster}`;
          }
          files[index] = [name, new Uint8Array(await blob.arrayBuffer())];
          done += 1;
          setProgress({ done, total: list.length });
        }
      }
      await Promise.all(Array.from({ length: Math.min(4, list.length) }, worker));
      const { zipSync } = await import("fflate");
      const zip = zipSync(Object.fromEntries(files.map(([name, data]) => [unique(name), [data, { level: 0 }]])));
      download(new Blob([zip], { type: "application/zip" }), `${safeName(zipName)}-assets.zip`);
      setCelebrate((value) => value + 1);
      showToast(`Downloaded ${list.length} ${list.length === 1 ? "asset" : "assets"}`);
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : "The box couldn’t be downloaded.", "error");
    } finally {
      setProgress(null);
    }
  }

  const api = useMemo<AssetBoxApi>(() => ({ items: shown, has, add, remove, toggleOpen }), [add, has, remove, shown, toggleOpen]);
  useEffect(() => {
    if (apiRef) apiRef.current = api;
  }, [api, apiRef]);
  // While emptying, the panel and count still show what was in it until it has dissolved.
  const listed = leaving ? leaving.filter((item) => byId.has(item.frameId)) : shown;
  const count = listed.length;
  const visible = count > 0 || dragging || open || emptying;

  // The box sits bottom-left of the canvas; when the canvas is narrow enough that a bottom bar (the
  // tools, the selection bar) reaches under it, it rises to sit just above the highest such bar.
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [lift, setLift] = useState(0);
  useEffect(() => {
    const box = boxRef.current;
    const host = box?.offsetParent as HTMLElement | null;
    if (!box || !host) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const hostRect = host.getBoundingClientRect();
        const left = hostRect.left + box.offsetLeft;
        const right = left + 64;
        let clearance = 0;
        host.querySelectorAll<HTMLElement>(".canvas-floatbar").forEach((bar) => {
          const rect = bar.getBoundingClientRect();
          if (!rect.width || rect.left > right + 8 || rect.right < left - 8) return;
          clearance = Math.max(clearance, hostRect.bottom - rect.top);
        });
        setLift(clearance ? Math.round(clearance) + 8 : 0);
      });
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(host);
    host.querySelectorAll(".canvas-floatbar").forEach((bar) => resize.observe(bar));
    // Bars come and go (the selection bar), so watch for them too.
    const mutations = new MutationObserver(() => {
      host.querySelectorAll(".canvas-floatbar").forEach((bar) => resize.observe(bar));
      measure();
    });
    mutations.observe(host, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      mutations.disconnect();
    };
  }, []);

  const dock = (
      <div className="asset-box" data-open={open || undefined} data-visible={visible || undefined} data-canvas-chrome="" ref={boxRef} style={lift ? { bottom: `calc(${lift}px + env(safe-area-inset-bottom))` } : undefined}>
        {open ? (
          <div aria-label="Asset box" className="asset-box-panel" ref={panelRef} role="dialog">
            <div className="flex items-center justify-between gap-2 px-3 pt-3">
              <div>
                <p className="text-[13px] font-semibold text-foreground">Asset box</p>
                <p className="text-[11px] text-foreground-subtle">{count ? `${count} ${count === 1 ? "item" : "items"} ready to download` : "Drag screens here, or use “Add to box”"}</p>
              </div>
              <button aria-label="Close the asset box" className="canvas-tool canvas-tool-icon" onClick={() => setOpen(false)} title="Close (B)" type="button">
                <svg aria-hidden="true" className="size-3.5" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.6" viewBox="0 0 16 16"><path d="m4 4 8 8M12 4l-8 8" /></svg>
              </button>
            </div>
            {count ? (
              <ul className="asset-box-grid">
                {listed.map((item, index) => {
                  const screen = byId.get(item.frameId)!;
                  return (
                    <li className="asset-tile" key={item.key} style={{ ["--i" as string]: index }}>
                      <span className="asset-tile-art"><AssetThumb area={item.area} screen={screen} size={64} /></span>
                      <span className="asset-tile-name" title={item.kind === "element" ? `${item.name} · in ${screen.name}` : item.name}>{item.name}</span>
                      <span className="asset-tile-kind">{item.kind === "screen" ? "Screen" : "Element"}</span>
                      <button aria-label={`Take ${item.name} (${item.kind === "screen" ? "screen" : "element"}) out of the box`} className="asset-tile-remove" onClick={() => remove(item.key)} type="button">
                        <svg aria-hidden="true" className="size-2.5" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="2" viewBox="0 0 16 16"><path d="m4 4 8 8M12 4l-8 8" /></svg>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="asset-box-empty">
                <BoxArt open />
                <p>Drop screens from the list, or pick “Add to box” on a screen or element.</p>
              </div>
            )}
            {count ? (
              <div className="border-t border-white/[0.06] p-3">
                <div className="flex items-center gap-1.5">
                  <div aria-label="Format" className="dial-segmented h-7 flex-1" role="group">
                    {(["original", "png", "jpg"] as const).map((option) => (
                      <button aria-pressed={format === option} className="min-h-6 flex-1 px-1.5 text-[11px]" key={option} onClick={() => setFormat(option)} title={option === "original" ? "Screens as captured; elements as their Figma export when there is one" : undefined} type="button">
                        {option === "original" ? "Original" : option.toUpperCase()}
                      </button>
                    ))}
                  </div>
                  <div aria-label="Scale" className="dial-segmented h-7" role="group">
                    {[1, 2, 3].map((option) => (
                      <button aria-pressed={scale === option} className="min-h-6 px-1.5 font-mono text-[11px]" key={option} title={format === "original" ? "Used for elements without a Figma export" : undefined} onClick={() => setScale(option)} type="button">{option}x</button>
                    ))}
                  </div>
                </div>
                <button className="asset-box-download" data-busy={progress ? "" : undefined} disabled={Boolean(progress)} onClick={() => void downloadAll()} type="button">
                  <span className="asset-box-download-fill" style={{ transform: `scaleX(${progress ? progress.done / progress.total : 0})` }} />
                  <span className="relative">{progress ? `Packing ${progress.done} of ${progress.total}…` : `Download all · ${count}`}</span>
                  {celebrate ? <Burst key={celebrate} /> : null}
                </button>
                <button className="mt-1.5 w-full text-center text-[11px] text-foreground-subtle hover:text-foreground" disabled={emptying} onClick={empty} type="button">Empty the box</button>
              </div>
            ) : null}
          </div>
        ) : null}
        <button
          aria-expanded={open}
          aria-label={`Asset box, ${count} ${count === 1 ? "item" : "items"}`}
          className="asset-box-dock"
          data-dragging={dragging || undefined}
          data-over={over || undefined}
          data-receiving={inFlight ? "" : undefined}
          onClick={toggleOpen}
          onPointerEnter={() => setHovering(true)}
          onPointerLeave={() => setHovering(false)}
          onDragLeave={() => setOver(false)}
          onDragOver={(event) => {
            if (!event.dataTransfer.types.includes(assetDragType)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
            setOver(true);
          }}
          onDrop={(event) => {
            const raw = event.dataTransfer.getData(assetDragType);
            if (!raw) return;
            event.preventDefault();
            setOver(false);
            setDragging(false);
            try {
              const ids = JSON.parse(raw) as string[];
              const picked = ids.map((id) => byId.get(id)).filter((screen): screen is CanvasFrameOption => Boolean(screen));
              add(picked.map(screenAsset), { x: event.clientX, y: event.clientY - 40 });
            } catch {
              // Not ours.
            }
          }}
          ref={dockRef}
          title={dragging ? "Drop to add to the box" : "Asset box (B)"}
          type="button"
        >
          {/* Open while its contents are showing, something is on its way in, or a screen is dragged over. */}
          <AssetCrate crateRef={crateRef} insideRef={insideRef} open={open || dragging || over || inFlight > 0 || emptying} peek={hovering} />
          {count ? <span className="asset-box-count" data-leaving={emptying || undefined} key={count}>{count}</span> : null}
          {dragging ? <span className="asset-box-droplabel">{over ? "Let go to add" : "Drop here"}</span> : null}
        </button>
        <span aria-live="polite" className="asset-box-note-slot" role="status">
          {note && !dragging ? <span className="asset-box-note" key={note.id}>{note.text}</span> : null}
        </span>
      </div>
  );

  return (
    <AssetBoxContext.Provider value={api}>
      <AssetDockContext.Provider value={dock}>{children}</AssetDockContext.Provider>
    </AssetBoxContext.Provider>
  );
}

function BoxArt({ open }: { open: boolean }) {
  return (
    <svg aria-hidden="true" className="asset-box-art" data-open={open || undefined} fill="none" viewBox="0 0 32 32">
      <path className="asset-box-body" d="M6 13.5h20l-1.6 11.2a2 2 0 0 1-2 1.8H9.6a2 2 0 0 1-2-1.8L6 13.5Z" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeLinejoin="round" strokeWidth="1.6" />
      <path d="M12.5 18h7" stroke="currentColor" strokeLinecap="round" strokeOpacity="0.6" strokeWidth="1.6" />
      <g className="asset-box-lid">
        <path d="M4.5 9.5h23a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1h-23a1 1 0 0 1-1-1v-2a1 1 0 0 1 1-1Z" fill="currentColor" fillOpacity="0.22" stroke="currentColor" strokeLinejoin="round" strokeWidth="1.6" />
      </g>
    </svg>
  );
}

/** A small burst of confetti off the download button. */
function Burst() {
  const pieces = useMemo(() => Array.from({ length: 14 }, (_, index) => {
    const angle = (index / 14) * Math.PI * 2 + (index % 2 ? 0.2 : -0.1);
    const distance = 38 + (index % 3) * 14;
    return { x: Math.cos(angle) * distance, y: Math.sin(angle) * distance - 12, hue: ["#FF3D7F", "#3B82F6", "#22C55E", "#F59E0B", "#A78BFA"][index % 5], r: (index * 47) % 360 };
  }), []);
  if (reducedMotion()) return null;
  return (
    <span aria-hidden="true" className="asset-burst">
      {pieces.map((piece, index) => (
        <span key={index} style={{ ["--x" as string]: `${piece.x}px`, ["--y" as string]: `${piece.y}px`, ["--r" as string]: `${piece.r}deg`, background: piece.hue }} />
      ))}
    </span>
  );
}
