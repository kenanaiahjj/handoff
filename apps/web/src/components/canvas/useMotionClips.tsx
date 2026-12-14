"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { CanvasFrameOption } from "./FrameNavigator";
import type { CanvasLayerView } from "./CanvasViewport";
import { shouldShowCanvasFrameLabel } from "./canvas-frame-label-visibility";
import { showToast } from "@/src/components/shell/Toaster";
import { AddMotionDialog } from "./AddMotionDialog";
import { MotionClipPanel } from "./MotionClipPanel";
import { removeMotionClip, updateMotionClip, type MotionClip, type MotionDraft } from "./motion-clips-client";

type Open =
  | { kind: "play"; screenId: string; clipId: string | null }
  | { kind: "add"; draft: MotionDraft; replacing: MotionClip | null; returnTo: { screenId: string; clipId: string | null } | null };

/**
 * Motion clips on the canvas: a ▶ chip with the clip count on each screen that has any (in page
 * coordinates, so it zooms with the canvas, and hidden when the screen's name label is), the player
 * panel, and the add dialog for designers and owners on the latest version.
 */
export function useMotionClips({ handoffBase, versionId, screens, selectedFrameId, canEdit }: {
  handoffBase: string;
  versionId: string;
  screens: readonly CanvasFrameOption[];
  selectedFrameId: string | null;
  canEdit: boolean;
}) {
  const [clips, setClips] = useState<MotionClip[]>([]);
  const [isLatest, setIsLatest] = useState(false);
  const [open, setOpen] = useState<Open | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredScreenId, setHoveredScreenId] = useState<string | null>(null);
  const listEndpoint = `${handoffBase}/versions/${encodeURIComponent(versionId)}/motion`;

  const load = useCallback(() => {
    let cancelled = false;
    void fetch(listEndpoint, { cache: "no-store" })
      .then((response) => response.ok ? response.json() as Promise<{ clips: MotionClip[]; isLatest: boolean }> : null)
      .then((payload) => {
        if (cancelled || !payload) return;
        setClips(payload.clips);
        setIsLatest(payload.isLatest);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [listEndpoint]);

  useEffect(() => load(), [load]);

  // Signed video links last an hour; refresh the list before they run out on a long-open canvas.
  useEffect(() => {
    const timer = window.setInterval(() => load(), 50 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [load]);

  const canAdd = canEdit && isLatest;
  const byScreen = useMemo(() => {
    const map = new Map<string, MotionClip[]>();
    for (const clip of clips) map.set(clip.screenId, [...(map.get(clip.screenId) ?? []), clip]);
    return map;
  }, [clips]);
  const screensById = useMemo(() => new Map(screens.map((screen) => [screen.id, screen])), [screens]);

  const play = useCallback((screenId: string, clipId: string | null = null) => setOpen({ kind: "play", screenId, clipId }), []);
  const startAdd = useCallback((screenId: string, nodeId: string | null = null) => {
    if (!canAdd) return;
    setOpen({ kind: "add", draft: { screenId, nodeId, title: "", note: "", prototypeUrl: "", replaceClipId: null }, replacing: null, returnTo: null });
  }, [canAdd]);
  const close = useCallback(() => { setOpen(null); setHoveredNodeId(null); }, []);

  const openScreenId = open ? (open.kind === "play" ? open.screenId : open.draft.screenId) : null;
  const activeClip = open?.kind === "play"
    ? (byScreen.get(open.screenId) ?? []).find((clip) => clip.id === open.clipId) ?? byScreen.get(open.screenId)?.[0] ?? null
    : null;
  // Element clips outline their element: the one pointed at in the list, else the one playing.
  const outlinedNodeId = hoveredNodeId ?? activeClip?.nodeId ?? null;
  const outlinedNodes = useMemo(() => {
    const ids = new Set<string>();
    if (outlinedNodeId) ids.add(outlinedNodeId);
    if (hoveredScreenId) for (const clip of byScreen.get(hoveredScreenId) ?? []) if (clip.nodeId) ids.add(clip.nodeId);
    return ids;
  }, [byScreen, hoveredScreenId, outlinedNodeId]);

  const overlay = useCallback((view: CanvasLayerView) => {
    if (!clips.length) return null;
    const k = view.inverseScale;
    const scale = 1 / Math.max(k, 0.0001);
    const outlines: Array<{ key: string; x: number; y: number; width: number; height: number }> = [];
    if (outlinedNodes.size) {
      for (const screenId of new Set([openScreenId, hoveredScreenId].filter((id): id is string => Boolean(id)))) {
        const screen = screensById.get(screenId);
        for (const node of screen?.nodes ?? []) {
          if (!outlinedNodes.has(node.sourceNodeId)) continue;
          const { x, y, width, height } = node.bounds;
          if (x.value === null || y.value === null || width.value === null || height.value === null) continue;
          outlines.push({ key: `${screenId}:${node.sourceNodeId}`, x: screen!.sourceX + x.value, y: screen!.sourceY + y.value, width: width.value, height: height.value });
        }
      }
    }
    return (
      <>
        {outlines.map((outline) => (
          <span
            aria-hidden="true"
            className="motion-node-outline pointer-events-none absolute z-[28]"
            key={outline.key}
            style={{ left: outline.x - view.originX, top: outline.y - view.originY, width: outline.width, height: outline.height, outlineWidth: 1.5 * k, borderRadius: 2 * k }}
          />
        ))}
        {[...byScreen.entries()].map(([screenId, screenClips]) => {
          const screen = screensById.get(screenId);
          if (!screen || !shouldShowCanvasFrameLabel(scale, screen.id === selectedFrameId, screens.length)) return null;
          const count = screenClips.length;
          return (
            <button
              aria-label={`Play motion on ${screen.name} (${count} ${count === 1 ? "clip" : "clips"})`}
              className="motion-badge absolute z-30"
              data-active={openScreenId === screenId || undefined}
              data-canvas-annotation=""
              data-canvas-chrome=""
              key={screenId}
              onBlur={() => setHoveredScreenId(null)}
              onClick={() => play(screenId)}
              onFocus={() => setHoveredScreenId(screenId)}
              onPointerDown={(event) => event.stopPropagation()}
              onPointerEnter={() => setHoveredScreenId(screenId)}
              onPointerLeave={() => setHoveredScreenId(null)}
              style={{
                left: screen.sourceX + screen.sourceWidth - view.originX - 8 * k,
                top: screen.sourceY - view.originY + 8 * k,
                transform: `scale(${k}) translateX(-100%)`,
                transformOrigin: "0 0",
              }}
              title="Play motion"
              type="button"
            >
              <svg aria-hidden="true" className="size-2.5" fill="currentColor" viewBox="0 0 16 16"><path d="M4 2.8v10.4a.7.7 0 0 0 1.06.6l8.5-5.2a.7.7 0 0 0 0-1.2l-8.5-5.2A.7.7 0 0 0 4 2.8Z" /></svg>
              <span>{count}</span>
            </button>
          );
        })}
      </>
    );
  }, [byScreen, clips.length, hoveredScreenId, openScreenId, outlinedNodes, play, screens.length, screensById, selectedFrameId]);

  const nodeNames = useMemo(() => {
    const screen = openScreenId ? screensById.get(openScreenId) : null;
    return new Map((screen?.nodes ?? []).map((node) => [node.sourceNodeId, node.name] as const));
  }, [openScreenId, screensById]);

  const edit = useCallback(async (clip: MotionClip, fields: { title: string; note: string; prototypeUrl: string | null }) => {
    try {
      setClips(await updateMotionClip({ handoffBase, versionId, clipId: clip.id, ...fields }));
      return true;
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : "The clip couldn’t be saved.", "error");
      return false;
    }
  }, [handoffBase, versionId]);

  const remove = useCallback(async (clip: MotionClip) => {
    try {
      setClips(await removeMotionClip({ handoffBase, versionId, clipId: clip.id }));
      showToast("Removed from this version");
      return true;
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : "The clip couldn’t be removed.", "error");
      return false;
    }
  }, [handoffBase, versionId]);

  let panel = null;
  if (open?.kind === "play") {
    const screen = screensById.get(open.screenId);
    panel = (
      <MotionClipPanel
        activeClipId={activeClip?.id ?? null}
        canEdit={canAdd}
        clips={byScreen.get(open.screenId) ?? []}
        key={`play:${open.screenId}`}
        nodeNames={nodeNames}
        onAdd={canAdd ? () => startAdd(open.screenId) : null}
        onClose={close}
        onEdit={edit}
        onHoverNode={setHoveredNodeId}
        onRemove={remove}
        onReplace={(clip) => setOpen({
          kind: "add",
          draft: { screenId: clip.screenId, nodeId: clip.nodeId, title: clip.title, note: clip.note, prototypeUrl: clip.prototypeUrl ?? "", replaceClipId: clip.id },
          replacing: clip,
          returnTo: { screenId: clip.screenId, clipId: clip.id },
        })}
        onSelectClip={(clipId) => setOpen({ kind: "play", screenId: open.screenId, clipId })}
        screenName={screen?.name ?? "Screen"}
      />
    );
  } else if (open?.kind === "add") {
    const screen = screensById.get(open.draft.screenId);
    const elementName = open.draft.nodeId ? screen?.nodes.find((node) => node.sourceNodeId === open.draft.nodeId)?.name ?? "an element" : null;
    panel = (
      <AddMotionDialog
        draft={open.draft}
        elementName={elementName}
        handoffBase={handoffBase}
        key={`add:${open.draft.screenId}:${open.draft.nodeId ?? ""}:${open.draft.replaceClipId ?? ""}`}
        onCancel={() => setOpen(open.returnTo ? { kind: "play", ...open.returnTo } : null)}
        onDone={(next) => {
          setClips(next);
          const added = next.findLast((clip) => clip.screenId === open.draft.screenId && clip.nodeId === open.draft.nodeId);
          showToast(open.replacing ? "Motion replaced" : "Motion added");
          setOpen({ kind: "play", screenId: open.draft.screenId, clipId: added?.id ?? null });
        }}
        replacing={open.replacing}
        screenName={screen?.name ?? "Screen"}
        versionId={versionId}
      />
    );
  }

  return {
    overlay,
    panel,
    canAdd,
    play,
    startAdd,
    clipCountFor: (screenId: string) => byScreen.get(screenId)?.length ?? 0,
    clipsForNode: (nodeId: string) => clips.filter((clip) => clip.nodeId === nodeId),
  };
}
