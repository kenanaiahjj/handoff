"use client";

import { markupColors, type MarkupTip } from "./useCanvasMarkup";

/** Floats above the canvas toolbar in Draw mode: pen, highlighter or note, colour, undo, clear and snapshot. */
export function MarkupBar({ color, tip, count, onColor, onTip, onUndo, onClear, onSnapshot, onDone }: {
  color: string;
  tip: MarkupTip;
  count: number;
  onColor: (color: string) => void;
  onTip: (tip: MarkupTip) => void;
  onUndo: () => void;
  onClear: () => void;
  onSnapshot: () => void;
  onDone: () => void;
}) {
  return (
    <div aria-label="Draw" className="canvas-floatbar canvas-selectionbar" data-canvas-chrome="" role="toolbar">
      <span className="whitespace-nowrap px-2 text-[12px] font-medium text-foreground" title="Only you see your drawings and notes. They stay with your account.">Draw · only you</span>
      <span aria-hidden="true" className="canvas-floatbar-divider" />
      <div aria-label="Tip" className="flex items-center gap-0.5" role="group">
        <button aria-pressed={tip === "pen"} className="canvas-tool" onClick={() => onTip("pen")} title="Pen" type="button">Pen</button>
        <button aria-pressed={tip === "highlighter"} className="canvas-tool" onClick={() => onTip("highlighter")} title="Highlighter" type="button">Highlight</button>
        <button aria-pressed={tip === "note"} className="canvas-tool" onClick={() => onTip("note")} title="Note: click anywhere to leave yourself a sticky note" type="button">Note</button>
      </div>
      <span aria-hidden="true" className="canvas-floatbar-divider" />
      <div aria-label="Colour" className="flex items-center gap-1 px-1" role="radiogroup">
        {markupColors.map((option) => (
          <button
            aria-checked={color === option.value}
            aria-label={option.label}
            className={"grid size-6 place-items-center rounded-full transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary " + (color === option.value ? "ring-2 ring-white/80 ring-offset-1 ring-offset-[#1b1b1b]" : "")}
            key={option.value}
            onClick={() => onColor(option.value)}
            role="radio"
            title={option.label}
            type="button"
          >
            <span className="size-4 rounded-full" style={{ backgroundColor: option.value }} />
          </button>
        ))}
      </div>
      <span aria-hidden="true" className="canvas-floatbar-divider" />
      <button className="canvas-tool" onClick={onUndo} title="Undo (⌘Z)" type="button">Undo</button>
      <button className="canvas-tool" disabled={!count} onClick={onClear} title="Remove all your drawings and notes on this handoff (Undo brings them back)" type="button">Clear</button>
      <button className="canvas-tool" onClick={onSnapshot} title="Copy the marked-up screens as an image, to paste into a comment or ticket" type="button">Snapshot</button>
      <button className="canvas-tool" onClick={onDone} title="Stop drawing (Esc)" type="button">Done</button>
    </div>
  );
}
