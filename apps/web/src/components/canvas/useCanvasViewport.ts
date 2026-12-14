"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "@/src/client/preferences";

export interface CanvasTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
}

// Low enough that Fit shows a whole large Figma page (some are 25,000+ px wide).
const MIN_SCALE = 0.01;
const MAX_SCALE = 5;
/** How long a view moved for you (Follow) takes to glide into place. */
export const glideMs = 450;

const viewMemoryPrefix = "asbir-canvas-view:";

type SavedView = CanvasTransform & { width?: number };

/** A saved view, unless it was saved at a clearly different canvas width (a rotated tablet, a phone-sized window). */
function readView(key: string | null, width: number): CanvasTransform | null {
  if (!key) return null;
  try {
    const saved = JSON.parse(sessionStorage.getItem(viewMemoryPrefix + key) ?? "null") as SavedView | null;
    if (!saved || ![saved.scale, saved.offsetX, saved.offsetY].every(Number.isFinite)) return null;
    if (width > 0 && saved.width && Math.abs(saved.width - width) / saved.width > 0.15) return null;
    return { scale: saved.scale, offsetX: saved.offsetX, offsetY: saved.offsetY };
  } catch {
    return null;
  }
}

/**
 * Pan and zoom for one canvas. With a `memoryKey` the view is remembered for this browser tab, so
 * coming back to a screen (or switching tabs) puts you where you left off instead of fitting again.
 */
type CanvasRect = { x: number; y: number; width: number; height: number };

/**
 * `fitRect` is the part of the canvas Fit should show (the screens), when that's smaller than the
 * whole canvas: a capture of a few screens spread over a big Figma page would otherwise fit at 1%.
 */
export function useCanvasViewport(
  frameWidth: number,
  frameHeight: number,
  memoryKey: string | null = null,
  fitRect: CanvasRect | null = null,
  /** Called when the person moves the view themselves (not when `showRect` moves it for them). */
  onUserMove?: () => void,
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const onUserMoveRef = useRef(onUserMove);
  useEffect(() => {
    onUserMoveRef.current = onUserMove;
  });
  const fitRectRef = useRef(fitRect);
  useEffect(() => {
    fitRectRef.current = fitRect;
  });
  // A saved view waiting to be applied; layout resizes refit only once the person has moved.
  const restoreRef = useRef<CanvasTransform | null>(null);
  const touchedRef = useRef(false);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  // False until the first fit or restore, so the canvas isn't shown at the placeholder zoom.
  const [fitted, setFitted] = useState(false);
  const [transform, setTransformState] = useState<CanvasTransform>({
    scale: 0.3,
    offsetX: 0,
    offsetY: 0,
  });
  // Wheel, trackpad and drag events can arrive far faster than the screen refreshes (and each one
  // re-renders the canvas), so gestures update `latestRef` and commit at most once per frame.
  const latestRef = useRef(transform);
  const frameRequestRef = useRef<number | null>(null);
  // True while a gesture is moving the canvas, so it can be promoted to its own GPU layer.
  const [interacting, setInteracting] = useState(false);
  const idleTimerRef = useRef<number | null>(null);

  const markInteracting = useCallback(() => {
    setInteracting(true);
    if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
    idleTimerRef.current = window.setTimeout(() => {
      idleTimerRef.current = null;
      setInteracting(false);
    }, 180);
  }, []);

  /** Applies a view right away (fit, focus, restore), dropping any gesture frame still queued. */
  const setTransform = useCallback((next: CanvasTransform) => {
    if (frameRequestRef.current !== null) {
      cancelAnimationFrame(frameRequestRef.current);
      frameRequestRef.current = null;
    }
    latestRef.current = next;
    setTransformState(next);
  }, []);

  /** A gesture step: builds on the newest view (including steps not yet drawn) and draws next frame. */
  const updateTransform = useCallback((update: (current: CanvasTransform) => CanvasTransform) => {
    onUserMoveRef.current?.();
    latestRef.current = update(latestRef.current);
    markInteracting();
    if (frameRequestRef.current !== null) return;
    frameRequestRef.current = requestAnimationFrame(() => {
      frameRequestRef.current = null;
      setTransformState(latestRef.current);
    });
  }, [markInteracting]);

  useEffect(() => () => {
    if (frameRequestRef.current !== null) cancelAnimationFrame(frameRequestRef.current);
    if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
  }, []);

  const fitToFrame = useCallback(() => {
    const container = containerRef.current;
    if (!container || frameWidth <= 0 || frameHeight <= 0) return;

    container.scrollLeft = 0;
    container.scrollTop = 0;
    const rect = container.getBoundingClientRect();
    const availableWidth = Math.max(1, rect.width - 72);
    const availableHeight = Math.max(1, rect.height - 72);
    const area = fitRectRef.current && fitRectRef.current.width > 0 && fitRectRef.current.height > 0
      ? fitRectRef.current
      : { x: 0, y: 0, width: frameWidth, height: frameHeight };
    const scale = Math.max(
      MIN_SCALE,
      Math.min(1, availableWidth / area.width, availableHeight / area.height),
    );

    // The canvas is drawn centred on the viewport, so offsets are measured from its centre.
    setTransform({
      scale,
      offsetX: -(area.x + area.width / 2 - frameWidth / 2) * scale,
      offsetY: -(area.y + area.height / 2 - frameHeight / 2) * scale,
    });
    setFitted(true);
  }, [frameHeight, frameWidth, setTransform]);

  // Layout changes (panels opening, window resizes) refit only until the person pans, zooms or
  // jumps to a screen; after that their view is kept.
  const autoFit = useCallback(() => {
    if (touchedRef.current) return;
    if (restoreRef.current) {
      setTransform(restoreRef.current);
      setFitted(true);
      return;
    }
    fitToFrame();
  }, [fitToFrame, setTransform]);

  useEffect(() => {
    restoreRef.current = readView(memoryKey, containerRef.current?.clientWidth ?? 0);
    touchedRef.current = false;
    autoFit();
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver((entries) => {
      const contentRect = entries[0]?.contentRect;
      if (contentRect) {
        const nextSize = { width: contentRect.width, height: contentRect.height };
        setViewportSize((current) => current.width === nextSize.width && current.height === nextSize.height ? current : nextSize);
      }
      autoFit();
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [autoFit, memoryKey]);

  // The canvas moves by transform only. Focusing something off-screen (a comment box, a layer) makes
  // the browser scroll this overflow-hidden box to it, shifting everything out of view, so undo that.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const resetScroll = () => {
      if (container.scrollLeft || container.scrollTop) {
        container.scrollLeft = 0;
        container.scrollTop = 0;
      }
    };
    container.addEventListener("scroll", resetScroll);
    return () => container.removeEventListener("scroll", resetScroll);
  }, []);

  // Save the view once the person has panned or zoomed.
  useEffect(() => {
    if (!memoryKey || !touchedRef.current) return;
    const timer = window.setTimeout(() => {
      try {
        sessionStorage.setItem(viewMemoryPrefix + memoryKey, JSON.stringify({ ...transform, width: containerRef.current?.clientWidth ?? 0 }));
      } catch {
        // Storage blocked: the view just isn't remembered.
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [memoryKey, transform]);

  const fitByUser = useCallback(() => {
    onUserMoveRef.current?.();
    touchedRef.current = true;
    restoreRef.current = null;
    fitToFrame();
  }, [fitToFrame]);

  /** Centres an area of the canvas (in canvas pixels from its top-left) and zooms so it fits, up to 100%. */
  const zoomToRect = useCallback((rect: { x: number; y: number; width: number; height: number }) => {
    const container = containerRef.current;
    if (!container || rect.width <= 0 || rect.height <= 0) return;
    onUserMoveRef.current?.();
    const bounds = container.getBoundingClientRect();
    const scale = Math.max(
      MIN_SCALE,
      Math.min(1, Math.max(1, bounds.width - 120) / rect.width, Math.max(1, bounds.height - 120) / rect.height),
    );
    touchedRef.current = true;
    restoreRef.current = null;
    setFitted(true);
    // The canvas is drawn centred on the viewport, so offsets are measured from its centre.
    setTransform({
      scale,
      offsetX: -(rect.x + rect.width / 2 - frameWidth / 2) * scale,
      offsetY: -(rect.y + rect.height / 2 - frameHeight / 2) * scale,
    });
  }, [frameHeight, frameWidth, setTransform]);

  const zoomBy = useCallback((factor: number) => {
    onUserMoveRef.current?.();
    touchedRef.current = true;
    const current = latestRef.current;
    setTransform({ ...current, scale: Math.max(MIN_SCALE, Math.min(MAX_SCALE, current.scale * factor)) });
  }, [setTransform]);

  const zoomAt = useCallback((factor: number, point: { x: number; y: number }) => {
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const center = { x: rect.width / 2, y: rect.height / 2 };
    const pointer = { x: point.x - rect.left, y: point.y - rect.top };
    touchedRef.current = true;

    updateTransform((current) => {
      const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, current.scale * factor));
      const contentPoint = {
        x: (pointer.x - center.x - current.offsetX) / current.scale,
        y: (pointer.y - center.y - current.offsetY) / current.scale,
      };

      return {
        scale,
        offsetX: pointer.x - center.x - contentPoint.x * scale,
        offsetY: pointer.y - center.y - contentPoint.y * scale,
      };
    });
  }, [updateTransform]);

  /** Moves the view so a canvas point (pixels from the canvas's top-left) is in the middle, keeping the zoom. */
  const centerOn = useCallback((x: number, y: number) => {
    onUserMoveRef.current?.();
    touchedRef.current = true;
    restoreRef.current = null;
    const current = latestRef.current;
    setTransform({
      ...current,
      offsetX: -(x - frameWidth / 2) * current.scale,
      offsetY: -(y - frameHeight / 2) * current.scale,
    });
  }, [frameHeight, frameWidth, setTransform]);

  const panBy = useCallback((deltaX: number, deltaY: number) => {
    touchedRef.current = true;
    updateTransform((current) => ({
      ...current,
      offsetX: current.offsetX + deltaX,
      offsetY: current.offsetY + deltaY,
    }));
  }, [updateTransform]);

  // A short glide when the view is moved for the person (Follow), so the jump is easy to follow.
  const [gliding, setGliding] = useState(false);
  const glideTimerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (glideTimerRef.current !== null) window.clearTimeout(glideTimerRef.current);
  }, []);

  /** Shows exactly this area (canvas pixels from the top-left), as large as fits, without the 100% cap. */
  const showRect = useCallback((rect: CanvasRect) => {
    const container = containerRef.current;
    if (!container || rect.width <= 0 || rect.height <= 0) return;
    const bounds = container.getBoundingClientRect();
    const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, bounds.width / rect.width, bounds.height / rect.height));
    const next = {
      scale,
      offsetX: -(rect.x + rect.width / 2 - frameWidth / 2) * scale,
      offsetY: -(rect.y + rect.height / 2 - frameHeight / 2) * scale,
    };
    const current = latestRef.current;
    if (Math.abs(next.scale - current.scale) / current.scale < 0.002 && Math.abs(next.offsetX - current.offsetX) < 1 && Math.abs(next.offsetY - current.offsetY) < 1) return;
    touchedRef.current = true;
    restoreRef.current = null;
    setFitted(true);
    if (!prefersReducedMotion()) {
      setGliding(true);
      if (glideTimerRef.current !== null) window.clearTimeout(glideTimerRef.current);
      glideTimerRef.current = window.setTimeout(() => {
        glideTimerRef.current = null;
        setGliding(false);
      }, glideMs);
    }
    setTransform(next);
  }, [frameHeight, frameWidth, setTransform]);

  /** The area on screen now, in canvas pixels from the top-left (null before layout). */
  const getViewRect = useCallback((): CanvasRect | null => {
    const container = containerRef.current;
    if (!container) return null;
    const { width, height } = container.getBoundingClientRect();
    if (width <= 0 || height <= 0) return null;
    const { scale, offsetX, offsetY } = latestRef.current;
    return {
      x: (-offsetX - width / 2) / scale + frameWidth / 2,
      y: (-offsetY - height / 2) / scale + frameHeight / 2,
      width: width / scale,
      height: height / scale,
    };
  }, [frameHeight, frameWidth]);

  return {
    containerRef,
    viewportSize,
    transform,
    interacting,
    gliding,
    showRect,
    getViewRect,
    fitted,
    fitToFrame: fitByUser,
    zoomToRect,
    centerOn,
    zoomBy,
    zoomAt,
    panBy,
  };
}
