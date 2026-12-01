"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { CanvasFrameOption } from "./FrameNavigator";
import { noteCursor, pencilCursor } from "./canvas-cursors";
import type { CanvasLayerView, CanvasPagePoint, CanvasPointerTool } from "./CanvasViewport";
import { copyPngToClipboard, intersects, renderPageArea, screenRect, unionRect, type MarkupNote, type MarkupNoteKind, type MarkupStroke, type PageRect } from "./screen-image";

export const markupColors = [
  { value: "#FF5A1F", label: "Orange" },
  { value: "#F0334B", label: "Red" },
  { value: "#2F7BFF", label: "Blue" },
  { value: "#1FB57A", label: "Green" },
  { value: "#FFD43B", label: "Yellow" },
] as const;

export type MarkupTip = "pen" | "highlighter" | "note";
type Markup = { strokes: MarkupStroke[]; notes: MarkupNote[] };
const emptyMarkup: Markup = { strokes: [], notes: [] };

/** On-screen widths, turned into page units at the zoom the stroke starts at. */
const penPx = 3;
const highlighterPx = 18;
/** Notes keep one on-screen size whatever the zoom, like comment pins. */
export const noteWidthPx = 216;
const noteHeightPx = 96;
const historyLimit = 50;

function strokeBounds(stroke: MarkupStroke): PageRect {
  const xs = stroke.points.map(([x]) => x);
  const ys = stroke.points.map(([, y]) => y);
  const pad = stroke.width / 2;
  return { x: Math.min(...xs) - pad, y: Math.min(...ys) - pad, width: Math.max(...xs) - Math.min(...xs) + stroke.width, height: Math.max(...ys) - Math.min(...ys) + stroke.width };
}

/** What the snapshot shows: every screen a mark touches, plus marks off the screens. */
export function snapshotArea(markup: Markup, screens: readonly CanvasFrameOption[], noteScale = 1): PageRect | null {
  const marks = [
    ...markup.strokes.map(strokeBounds),
    ...markup.notes.map((note) => ({ x: note.x, y: note.y, width: noteWidthPx * noteScale, height: noteHeightPx * noteScale })),
  ];
  const all = unionRect(marks);
  if (!all) return null;
  const touched = screens.filter((screen) => marks.some((mark) => intersects(mark, screenRect(screen))));
  return unionRect([all, ...touched.map(screenRect)]);
}

function parseMarkup(value: unknown): Markup {
  // Older saves were a bare list of strokes.
  const raw = Array.isArray(value) ? { strokes: value, notes: [] } : (value ?? {}) as Partial<Markup>;
  return {
    strokes: Array.isArray(raw.strokes) ? raw.strokes.filter((stroke) => stroke && Array.isArray(stroke.points) && stroke.points.length) : [],
    notes: Array.isArray(raw.notes) ? raw.notes.filter((note) => note && typeof note.x === "number" && typeof note.y === "number" && typeof note.text === "string") : [],
  };
}

function readLocal(key: string): Markup | null {
  try {
    const saved = localStorage.getItem(key);
    return saved ? parseMarkup(JSON.parse(saved)) : null;
  } catch {
    return null;
  }
}

function writeLocal(key: string, markup: Markup) {
  try {
    if (markup.strokes.length || markup.notes.length) localStorage.setItem(key, JSON.stringify(markup));
    else localStorage.removeItem(key);
  } catch {
    // Storage blocked or full: the server copy (if any) still has it.
  }
}

const isEmpty = (markup: Markup) => !markup.strokes.length && !markup.notes.length;

/**
 * Annotate mode: private pen, highlighter and sticky notes on top of the screens. Nobody else sees
 * them. They belong to the handoff (so they carry across versions) and, when signed in, are saved to
 * this person's account so they follow them across devices; otherwise they stay on this device.
 * Snapshot copies the marked-up screens as an image to paste into a comment, Slack or a ticket.
 */
export function useCanvasMarkup({ handoffId, versionId, endpoint, screens, active }: {
  handoffId: string;
  /** Drawings used to be kept per version on this device; the open version's are brought over once. */
  versionId: string;
  /** Where this person's markup is saved, or null to keep it on this device only. */
  endpoint: string | null;
  screens: readonly CanvasFrameOption[];
  active: boolean;
}) {
  const localKey = `asbir-markup:${handoffId}`;
  const [markup, setMarkup] = useState<Markup>(emptyMarkup);
  const [color, setColor] = useState<string>(markupColors[0].value);
  const [tip, setTip] = useState<MarkupTip>("pen");
  const [noteKind, setNoteKind] = useState<MarkupNoteKind>("sticky");
  const [drawing, setDrawing] = useState<MarkupStroke | null>(null);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const viewRef = useRef<CanvasLayerView>({ inverseScale: 1, originX: 0, originY: 0 });
  const drawingRef = useRef<MarkupStroke | null>(null);
  const historyRef = useRef<Markup[]>([]);
  const markupRef = useRef(markup);
  const serverRef = useRef<{ endpoint: string; timer: number | null; pending: Markup | null } | null>(null);

  // Load: this device's copy first (instant), then the account's, which wins. If the account has none
  // yet but this device does, the device's copy is saved up to the account.
  useEffect(() => {
    let cancelled = false;
    const legacyKey = `${localKey}:${versionId}`;
    const local = readLocal(localKey) ?? readLocal(legacyKey);
    const initial = local ?? emptyMarkup;
    historyRef.current = [];
    markupRef.current = initial;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- markup lives in localStorage / on the server, only readable after mount.
    setMarkup(initial);
    serverRef.current = endpoint ? { endpoint, timer: null, pending: null } : null;
    if (!endpoint) return;
    void fetch(endpoint, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(String(response.status));
        return parseMarkup(await response.json());
      })
      .then((saved) => {
        if (cancelled) return;
        if (isEmpty(saved) && local && !isEmpty(local)) {
          void putMarkup(endpoint, local);
          writeLocal(localKey, local);
          return;
        }
        markupRef.current = saved;
        setMarkup(saved);
        writeLocal(localKey, saved);
      })
      .catch(() => {
        // Not signed in, or saving isn't set up yet: keep using this device's copy.
        if (serverRef.current?.endpoint === endpoint) serverRef.current = null;
      });
    return () => {
      cancelled = true;
    };
  }, [endpoint, localKey, versionId]);

  // Send anything still waiting when the tab goes away.
  useEffect(() => {
    function flush() {
      const server = serverRef.current;
      if (!server?.pending) return;
      if (server.timer) window.clearTimeout(server.timer);
      void putMarkup(server.endpoint, server.pending, true);
      server.pending = null;
      server.timer = null;
    }
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [endpoint]);

  const save = useCallback((next: Markup, remember = true) => {
    if (remember) historyRef.current = [...historyRef.current.slice(-(historyLimit - 1)), markupRef.current];
    markupRef.current = next;
    setMarkup(next);
    writeLocal(localKey, next);
    const server = serverRef.current;
    if (!server) return;
    server.pending = next;
    if (server.timer) window.clearTimeout(server.timer);
    server.timer = window.setTimeout(() => {
      server.timer = null;
      const pending = server.pending;
      server.pending = null;
      if (pending) void putMarkup(server.endpoint, pending);
    }, 700);
  }, [localKey]);

  const pointerTool = useMemo<CanvasPointerTool | null>(() => active ? {
    cursor: tip === "note" ? noteCursor : pencilCursor,
    onDown: (point: CanvasPagePoint) => {
      if (tip === "note") {
        const note: MarkupNote = { id: crypto.randomUUID(), x: point.x, y: point.y, text: "", color, kind: noteKind };
        save({ ...markupRef.current, notes: [...markupRef.current.notes, note] });
        setEditingNoteId(note.id);
        return;
      }
      const highlighter = tip === "highlighter";
      const width = (highlighter ? highlighterPx : penPx) * viewRef.current.inverseScale;
      const stroke: MarkupStroke = { id: crypto.randomUUID(), color, width, highlighter, points: [[point.x, point.y]] };
      drawingRef.current = stroke;
      setDrawing(stroke);
    },
    onMove: (point: CanvasPagePoint) => {
      const stroke = drawingRef.current;
      if (!stroke) return;
      const [lastX, lastY] = stroke.points[stroke.points.length - 1];
      if (Math.hypot(point.x - lastX, point.y - lastY) < 1.5 * viewRef.current.inverseScale) return;
      const next = { ...stroke, points: [...stroke.points, [point.x, point.y] as [number, number]] };
      drawingRef.current = next;
      setDrawing(next);
    },
    onUp: () => {
      const stroke = drawingRef.current;
      drawingRef.current = null;
      setDrawing(null);
      if (stroke) save({ ...markupRef.current, strokes: [...markupRef.current.strokes, stroke] });
    },
  } : null, [active, color, noteKind, save, tip]);

  const updateNote = useCallback((id: string, change: Partial<MarkupNote>) => {
    save({ ...markupRef.current, notes: markupRef.current.notes.map((note) => note.id === id ? { ...note, ...change } : note) });
  }, [save]);

  const deleteNote = useCallback((id: string, remember = true) => {
    save({ ...markupRef.current, notes: markupRef.current.notes.filter((note) => note.id !== id) }, remember);
  }, [save]);

  const undo = useCallback(() => {
    const previous = historyRef.current.pop();
    if (!previous) return false;
    save(previous, false);
    return true;
  }, [save]);

  const clear = useCallback(() => {
    if (!isEmpty(markupRef.current)) save(emptyMarkup);
  }, [save]);

  const snapshot = useCallback((fallback: CanvasFrameOption | null) => {
    const noteScale = viewRef.current.inverseScale;
    const current = markupRef.current;
    const area = snapshotArea(current, screens, noteScale) ?? (fallback ? screenRect(fallback) : null);
    if (!area) return Promise.resolve(false);
    return copyPngToClipboard(
      () => renderPageArea(area, [...screens], current.strokes, { notes: current.notes, noteScale }),
      isEmpty(current) ? `“${fallback?.name}”` : "your markup",
    );
  }, [screens]);

  const overlay = useCallback((view: CanvasLayerView) => {
    viewRef.current = view;
    const strokes = drawing ? [...markup.strokes, drawing] : markup.strokes;
    if (!strokes.length && !markup.notes.length) return null;
    return (
      <>
        {strokes.length ? (
          <svg aria-hidden="true" className="pointer-events-none absolute left-0 top-0 z-30 overflow-visible" height="1" width="1">
            {strokes.map((stroke) => stroke.points.length === 1 ? (
              <circle cx={stroke.points[0][0] - view.originX} cy={stroke.points[0][1] - view.originY} fill={stroke.color} key={stroke.id} opacity={stroke.highlighter ? 0.35 : 1} r={stroke.width / 2} />
            ) : (
              <polyline
                fill="none"
                key={stroke.id}
                opacity={stroke.highlighter ? 0.35 : 1}
                points={stroke.points.map(([x, y]) => `${x - view.originX},${y - view.originY}`).join(" ")}
                stroke={stroke.color}
                strokeLinecap={stroke.highlighter ? "butt" : "round"}
                strokeLinejoin="round"
                strokeWidth={stroke.width}
              />
            ))}
          </svg>
        ) : null}
        {markup.notes.map((note) => (
          <PrivateNote
            autoFocus={note.id === editingNoteId}
            key={note.id}
            note={note}
            onDelete={() => deleteNote(note.id)}
            onEdited={() => setEditingNoteId((current) => current === note.id ? null : current)}
            onUpdate={(change) => {
              // A note left empty is dropped quietly, without an undo step.
              if (change.text !== undefined && !change.text.trim()) deleteNote(note.id, Boolean(note.text.trim()));
              else updateNote(note.id, change);
            }}
            view={view}
          />
        ))}
      </>
    );
  }, [deleteNote, drawing, editingNoteId, markup, updateNote]);

  const count = markup.strokes.length + markup.notes.length;
  return { count, color, setColor, tip, setTip, noteKind, setNoteKind, pointerTool, overlay, undo, clear, snapshot };
}

async function putMarkup(endpoint: string, markup: Markup, keepalive = false) {
  try {
    await fetch(endpoint, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(markup), keepalive });
  } catch {
    // Offline: this device's copy keeps it, and the next change sends everything again.
  }
}

export const noteKinds = [
  { value: "sticky", label: "Sticky note" },
  { value: "bubble", label: "Speech bubble" },
  { value: "label", label: "Label" },
  { value: "todo", label: "To-do" },
] as const satisfies ReadonlyArray<{ value: MarkupNoteKind; label: string }>;

/** Small glyphs for the note types, shared by the Draw bar and each note's footer. */
export function NoteKindIcon({ kind, className = "size-3.5" }: { kind: MarkupNoteKind; className?: string }) {
  return (
    <svg aria-hidden="true" className={className} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.4" viewBox="0 0 16 16">
      {kind === "sticky" ? <path d="M3 3h10v6.5L9.5 13H3V3Zm6.5 10V9.5H13" /> : null}
      {kind === "bubble" ? <path d="M3 4.5A1.5 1.5 0 0 1 4.5 3h7A1.5 1.5 0 0 1 13 4.5v5A1.5 1.5 0 0 1 11.5 11H7l-3 2.5V11h.5" /> : null}
      {kind === "label" ? <path d="M2.5 8 6 4.5h7.5v7H6L2.5 8ZM6.5 8h.01" /> : null}
      {kind === "todo" ? <path d="M3 3.5h10v9H3zM5.5 8l1.8 1.8L10.8 6.3" /> : null}
    </svg>
  );
}

/**
 * One private note. Every kind can be typed in, dragged by its handle and removed with ×:
 * - sticky: a warm paper card
 * - bubble: a dark speech bubble whose corner points at the spot it's about
 * - label: a short coloured tag
 * - todo: a card with a tick box that strikes it through when done
 */
function PrivateNote({ note, view, autoFocus, onUpdate, onDelete, onEdited }: {
  note: MarkupNote;
  view: CanvasLayerView;
  autoFocus: boolean;
  onUpdate: (change: Partial<MarkupNote>) => void;
  onDelete: () => void;
  onEdited: () => void;
}) {
  const kind: MarkupNoteKind = note.kind ?? "sticky";
  const [text, setText] = useState(note.text);
  const [offset, setOffset] = useState<{ dx: number; dy: number } | null>(null);
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; scale: number } | null>(null);
  const [syncedText, setSyncedText] = useState(note.text);
  // Undo (or another device) changed the text: show it, unless this note is being typed in.
  if (note.text !== syncedText) {
    setSyncedText(note.text);
    setText(note.text);
  }

  function startDrag(event: ReactPointerEvent<HTMLElement>) {
    if (event.button !== 0 || (event.target as HTMLElement).closest("button, input")) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, scale: view.inverseScale };
    setOffset({ dx: 0, dy: 0 });
  }
  function moveDrag(event: ReactPointerEvent<HTMLElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setOffset({ dx: (event.clientX - drag.startX) * drag.scale, dy: (event.clientY - drag.startY) * drag.scale });
  }
  function endDrag(event: ReactPointerEvent<HTMLElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    const moved = offset;
    setOffset(null);
    if (moved && (moved.dx || moved.dy)) onUpdate({ x: note.x + moved.dx, y: note.y + moved.dy });
  }
  const dragHandlers = { onPointerCancel: endDrag, onPointerDown: startDrag, onPointerMove: moveDrag, onPointerUp: endDrag };

  const deleteButton = (
    <button aria-label="Delete note" className="private-note-delete" onClick={onDelete} title="Delete note" type="button">
      <svg aria-hidden="true" className="size-3" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.6" viewBox="0 0 16 16"><path d="m4.5 4.5 7 7M11.5 4.5l-7 7" /></svg>
    </button>
  );

  return (
    <div
      aria-label="Your private note"
      className="private-note absolute z-30"
      data-canvas-annotation=""
      data-canvas-chrome=""
      data-done={kind === "todo" && note.done ? "" : undefined}
      data-dragging={offset ? "" : undefined}
      data-kind={kind}
      role="group"
      style={{
        left: note.x - view.originX + (offset?.dx ?? 0),
        top: note.y - view.originY + (offset?.dy ?? 0),
        width: kind === "label" ? undefined : noteWidthPx,
        transform: `scale(${view.inverseScale})`,
        transformOrigin: "top left",
        ["--note-color" as string]: note.color,
      }}
    >
      {kind === "label" ? (
        <span aria-hidden="true" className="private-note-labelgrip" title="Drag to move" {...dragHandlers}>
          <span className="private-note-dot" />
        </span>
      ) : (
        <div className="private-note-bar" title="Drag to move" {...dragHandlers}>
          <span aria-hidden="true" className="private-note-dot" />
          <span className="private-note-tag">
            <svg aria-hidden="true" className="size-[10px]" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.6" viewBox="0 0 16 16"><rect height="6.5" rx="1.5" width="9" x="3.5" y="7" /><path d="M5.5 7V5.25a2.5 2.5 0 0 1 5 0V7" /></svg>
            {kind === "todo" ? (note.done ? "Done" : "To-do") : "Private"}
          </span>
          <span aria-hidden="true" className="private-note-grip">
            <svg className="size-3" fill="currentColor" viewBox="0 0 16 16"><circle cx="5.5" cy="5" r="1.1" /><circle cx="10.5" cy="5" r="1.1" /><circle cx="5.5" cy="8" r="1.1" /><circle cx="10.5" cy="8" r="1.1" /><circle cx="5.5" cy="11" r="1.1" /><circle cx="10.5" cy="11" r="1.1" /></svg>
          </span>
          {deleteButton}
        </div>
      )}
      <div className="private-note-body">
        {kind === "todo" ? (
          <button
            aria-label={note.done ? "Mark as not done" : "Mark as done"}
            aria-pressed={Boolean(note.done)}
            className="private-note-check"
            onClick={() => onUpdate({ done: !note.done })}
            onPointerDown={(event) => event.stopPropagation()}
            type="button"
          >
            <svg aria-hidden="true" className="size-2.5" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" viewBox="0 0 16 16"><path d="m3.5 8.5 3 3 6-7" /></svg>
          </button>
        ) : null}
        <textarea
          aria-label="Note"
          autoFocus={autoFocus}
          className="private-note-text"
          maxLength={kind === "label" ? 120 : 4000}
          onBlur={() => {
            onEdited();
            if (text !== note.text || !text.trim()) onUpdate({ text });
          }}
          onChange={(event) => setText(kind === "label" ? event.target.value.replace(/\n/g, " ") : event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" || (kind === "label" && event.key === "Enter")) {
              event.preventDefault();
              (event.target as HTMLTextAreaElement).blur();
            }
            event.stopPropagation();
          }}
          onPointerDown={(event) => event.stopPropagation()}
          placeholder={kind === "label" ? "Label" : kind === "todo" ? "Something to do…" : "Write a note…"}
          rows={kind === "label" ? 1 : 2}
          value={text}
        />
        {kind === "label" ? deleteButton : null}
      </div>
      <div aria-label="Note style" className="private-note-footer" role="group">
        <span className="flex items-center gap-0.5" role="radiogroup" aria-label="Type">
          {noteKinds.map((option) => (
            <button
              aria-checked={kind === option.value}
              aria-label={option.label}
              className="private-note-kind"
              key={option.value}
              onClick={() => onUpdate({ kind: option.value })}
              // Keep the focus in the text, so the footer stays open while picking.
              onPointerDown={(event) => { event.preventDefault(); event.stopPropagation(); }}
              role="radio"
              title={option.label}
              type="button"
            >
              <NoteKindIcon className="size-3" kind={option.value} />
            </button>
          ))}
        </span>
        <span aria-hidden="true" className="private-note-footer-divider" />
        <span className="flex items-center gap-[5px]" role="radiogroup" aria-label="Colour">
          {markupColors.map((option) => (
            <button
              aria-checked={note.color === option.value}
              aria-label={option.label}
              className="private-note-swatch"
              key={option.value}
              onClick={() => onUpdate({ color: option.value })}
              onPointerDown={(event) => { event.preventDefault(); event.stopPropagation(); }}
              role="radio"
              style={{ backgroundColor: option.value }}
              title={option.label}
              type="button"
            />
          ))}
        </span>
      </div>
    </div>
  );
}
