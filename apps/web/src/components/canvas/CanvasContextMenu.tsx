"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

export type ContextMenuItem =
  | {
      kind?: "item";
      label: string;
      icon?: ReactNode;
      shortcut?: string;
      danger?: boolean;
      disabled?: boolean;
      onSelect: () => void;
    }
  | { kind: "separator" }
  | { kind: "label"; label: string };

type CanvasContextMenuProps = {
  /** Where the right-click happened, in viewport pixels. */
  point: { x: number; y: number };
  items: ContextMenuItem[];
  onClose: () => void;
  /** Read out by screen readers when the menu opens. */
  label: string;
};

const edge = 8;

/**
 * A right-click menu in the style of Figma and Linear: opens at the cursor, flips to stay on screen,
 * and closes on a click outside, Escape, scroll, zoom, or the window losing focus. Arrow keys move
 * through the items; Enter or Space runs one.
 */
export function CanvasContextMenu({ point, items, onClose, label }: CanvasContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number; originX: "left" | "right"; originY: "top" | "bottom" } | null>(null);

  // Place it once its size is known: open right and down from the cursor, flipping where it would overflow.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const { width, height } = menu.getBoundingClientRect();
    const flipX = point.x + width + edge > window.innerWidth;
    const flipY = point.y + height + edge > window.innerHeight;
    setPosition({
      left: Math.max(edge, flipX ? point.x - width : point.x),
      top: Math.max(edge, flipY ? point.y - height : point.y),
      originX: flipX ? "right" : "left",
      originY: flipY ? "bottom" : "top",
    });
  }, [point.x, point.y]);

  useEffect(() => {
    menuRef.current?.querySelector<HTMLButtonElement>("[role=menuitem]:not(:disabled)")?.focus({ preventScroll: true });
    const close = () => onClose();
    function onPointerDown(event: PointerEvent) {
      if (!menuRef.current?.contains(event.target as Node)) onClose();
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    }
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("wheel", close, { passive: true });
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("wheel", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [onClose]);

  function moveFocus(direction: 1 | -1 | "first" | "last") {
    const buttons = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not(:disabled)") ?? [])];
    if (!buttons.length) return;
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = direction === "first" ? 0
      : direction === "last" ? buttons.length - 1
      : (current + direction + buttons.length) % buttons.length;
    buttons[next]?.focus();
  }

  return (
    <div
      aria-label={label}
      className="canvas-context-menu dial-popover fixed z-[80] min-w-[220px] max-w-[280px] p-1"
      data-ready={position ? "" : undefined}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (event.key === "ArrowDown") { event.preventDefault(); moveFocus(1); }
        else if (event.key === "ArrowUp") { event.preventDefault(); moveFocus(-1); }
        else if (event.key === "Home") { event.preventDefault(); moveFocus("first"); }
        else if (event.key === "End") { event.preventDefault(); moveFocus("last"); }
        else if (event.key === "Tab") { event.preventDefault(); moveFocus(event.shiftKey ? -1 : 1); }
      }}
      ref={menuRef}
      role="menu"
      style={{
        left: position?.left ?? point.x,
        top: position?.top ?? point.y,
        transformOrigin: position ? `${position.originY} ${position.originX}` : "top left",
      }}
    >
      {items.map((item, index) => {
        if (item.kind === "separator") return <div aria-hidden="true" className="mx-1.5 my-1 h-px bg-white/[0.07]" key={index} role="separator" />;
        if (item.kind === "label") {
          return <p className="truncate px-2 pb-1 pt-1.5 text-[11px] font-medium text-foreground-subtle" key={index} title={item.label}>{item.label}</p>;
        }
        return (
          <button
            className={
              "group flex h-8 w-full items-center gap-2.5 rounded-[7px] px-2 text-left text-[12.5px] outline-none transition-colors duration-75 disabled:cursor-default disabled:opacity-40 " +
              (item.danger
                ? "text-danger hover:bg-danger/12 focus-visible:bg-danger/12 focus:bg-danger/12"
                : "text-foreground hover:bg-white/[0.07] focus:bg-white/[0.07]")
            }
            disabled={item.disabled}
            key={index}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
            onPointerMove={(event) => event.currentTarget.focus({ preventScroll: true })}
            role="menuitem"
            type="button"
          >
            <span aria-hidden="true" className={"grid size-4 shrink-0 place-items-center " + (item.danger ? "text-danger" : "text-foreground-subtle group-hover:text-foreground-muted group-focus:text-foreground-muted")}>
              {item.icon}
            </span>
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.shortcut ? <kbd className="shrink-0 font-sans text-[11px] tracking-[0.04em] text-foreground-subtle">{item.shortcut}</kbd> : null}
          </button>
        );
      })}
    </div>
  );
}

const stroke = { fill: "none", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", strokeWidth: 1.4 } as const;

export const menuIcons = {
  open: <svg className="size-4" viewBox="0 0 16 16" {...stroke}><rect height="11" rx="1.5" width="11" x="2.5" y="2.5" /><path d="M2.5 5.5h11" /></svg>,
  zoom: <svg className="size-4" viewBox="0 0 16 16" {...stroke}><path d="M2.5 6V3.5a1 1 0 0 1 1-1H6M10 2.5h2.5a1 1 0 0 1 1 1V6M13.5 10v2.5a1 1 0 0 1-1 1H10M6 13.5H3.5a1 1 0 0 1-1-1V10" /></svg>,
  image: <svg className="size-4" viewBox="0 0 16 16" {...stroke}><rect height="11" rx="1.5" width="11" x="2.5" y="2.5" /><circle cx="6" cy="6.25" r="1.1" /><path d="m13.5 10.5-3-3-6 6" /></svg>,
  link: <svg className="size-4" viewBox="0 0 16 16" {...stroke}><path d="M6.75 9.25a2.5 2.5 0 0 0 3.54 0l2-2a2.5 2.5 0 0 0-3.54-3.54l-.5.5" /><path d="M9.25 6.75a2.5 2.5 0 0 0-3.54 0l-2 2a2.5 2.5 0 0 0 3.54 3.54l.5-.5" /></svg>,
  text: <svg className="size-4" viewBox="0 0 16 16" {...stroke}><path d="M3.5 4.5v-1h9v1M8 3.5v9M6.25 12.5h3.5" /></svg>,
  download: <svg className="size-4" viewBox="0 0 16 16" {...stroke}><path d="M8 2.5v7.5M4.75 7 8 10.25 11.25 7M3 13.25h10" /></svg>,
  compare: <svg className="size-4" viewBox="0 0 16 16" {...stroke}><rect height="10" rx="1.5" width="5" x="2" y="3" /><rect height="10" rx="1.5" width="5" x="9" y="3" /></svg>,
  select: <svg className="size-4" viewBox="0 0 16 16" {...stroke}><rect height="11" rx="1.5" strokeDasharray="2 2" width="11" x="2.5" y="2.5" /><path d="m6.5 6.5 4.5 1.75-2 .75-.75 2Z" /></svg>,
  remove: <svg className="size-4" viewBox="0 0 16 16" {...stroke}><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.1a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.6-8.1" /></svg>,
  restore: <svg className="size-4" viewBox="0 0 16 16" {...stroke}><path d="M3 7.5a5 5 0 1 1 1.4 3.5M3 4v3.5h3.5" /></svg>,
};
