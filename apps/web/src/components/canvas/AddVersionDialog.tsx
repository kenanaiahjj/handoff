"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * "Add version" in the canvas toolbar, for owners and designers. Opens the capture/upload form in a
 * modal. The form stays mounted after the first open, so closing the dialog while a capture token is
 * waiting for Figma doesn't lose the token.
 */
export function AddVersionButton({ form, handoffName }: { form: ReactNode; handoffName: string }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open, mounted]);

  return (
    <>
      <button
        aria-expanded={open}
        aria-haspopup="dialog"
        className="canvas-tool hidden whitespace-nowrap sm:inline-flex"
        onClick={() => { setMounted(true); setOpen(true); }}
        title="Capture a new version from Figma or upload a snapshot"
        type="button"
      >
        <svg aria-hidden="true" className="size-3.5" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" viewBox="0 0 16 16">
          <path d="M8 3.25v9.5M3.25 8h9.5" />
        </svg>
        <span>Add version</span>
      </button>
      {mounted ? (
        <dialog
          aria-labelledby="add-version-title"
          className="add-version-dialog fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-[480px] overflow-y-auto rounded-[16px] border border-white/[0.08] bg-[#121212] p-0 text-foreground shadow-[0_32px_80px_-16px_rgb(0_0_0/0.9)] backdrop:bg-black/65 backdrop:backdrop-blur-[2px]"
          onCancel={(event) => { event.preventDefault(); setOpen(false); }}
          onClick={(event) => { if (event.target === event.currentTarget) setOpen(false); }}
          ref={dialogRef}
        >
          <header className="flex items-start justify-between gap-4 px-5 pb-1 pt-5">
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-foreground" id="add-version-title">Add a version</h2>
              <p className="mt-0.5 truncate text-[12px] text-foreground-subtle" title={handoffName}>{handoffName}</p>
            </div>
            <button
              aria-label="Close"
              className="-mr-1.5 -mt-1 grid size-8 shrink-0 place-items-center rounded-[8px] text-foreground-subtle transition-colors hover:bg-white/[0.06] hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/50"
              onClick={() => setOpen(false)}
              type="button"
            >
              <svg aria-hidden="true" className="size-3.5" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" viewBox="0 0 16 16"><path d="m4 4 8 8M12 4l-8 8" /></svg>
            </button>
          </header>
          <div className="px-5 pb-5">{form}</div>
        </dialog>
      ) : null}
    </>
  );
}
