"use client";

import { useEffect, useId, useRef, useState, type DragEvent } from "react";
import { formatMotionDuration, formatMotionSize, motionAccept, normalizePrototypeUrl } from "@/src/lib/motion-clip-files";
import { addMotionLink, addMotionRecording, cancelMotionUpload, type MotionClip, type MotionDraft } from "./motion-clips-client";
import { checkMotionFile, MotionFileError, type CheckedMotionFile } from "./motion-file-check";

type Props = {
  handoffBase: string;
  versionId: string;
  screenName: string;
  elementName: string | null;
  draft: MotionDraft;
  replacing: MotionClip | null;
  onDone: (clips: MotionClip[]) => void;
  onCancel: () => void;
};

const inputClass = "mt-1 w-full rounded-chip border border-white/[0.08] bg-surface-inset px-2 text-[12px] text-foreground outline-none placeholder:text-foreground-subtle focus:border-white/25";

/**
 * Add (or replace) motion on a screen or one element: drop a recording or paste a prototype link,
 * plus a title and note. The recording is checked in the browser first (plays here, not HEVC, under
 * 100 MB and 2 minutes), then uploaded straight to Storage.
 */
export function AddMotionDialog({ handoffBase, versionId, screenName, elementName, draft, replacing, onDone, onCancel }: Props) {
  const titleId = useId();
  const [title, setTitle] = useState(draft.title);
  const [note, setNote] = useState(draft.note);
  const [link, setLink] = useState(draft.prototypeUrl);
  const [checked, setChecked] = useState<CheckedMotionFile | null>(null);
  const [posterUrl, setPosterUrl] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const startedClipRef = useRef<string | null>(null);
  const finishedRef = useRef(false);

  useEffect(() => () => {
    if (checked) URL.revokeObjectURL(checked.previewUrl);
    if (posterUrl) URL.revokeObjectURL(posterUrl);
  }, [checked, posterUrl]);

  // Closing mid-upload drops the half-finished clip instead of leaving it for the expiry cleanup.
  useEffect(() => () => {
    if (startedClipRef.current && !finishedRef.current) cancelMotionUpload({ handoffBase, versionId, clipId: startedClipRef.current });
  }, [handoffBase, versionId]);

  async function pick(file: File | undefined) {
    if (!file) return;
    setFileError(null);
    setChecked(null);
    setPosterUrl(null);
    setChecking(true);
    try {
      const result = await checkMotionFile(file);
      setChecked(result);
      setPosterUrl(result.poster ? URL.createObjectURL(result.poster) : null);
      if (!title.trim()) setTitle(file.name.replace(/\.[^.]+$/, "").slice(0, 120));
    } catch (cause) {
      setFileError(cause instanceof MotionFileError ? cause.message : "This file couldn’t be read.");
    } finally {
      setChecking(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  const linkValid = !link.trim() || Boolean(normalizePrototypeUrl(link));
  const canSubmit = !checking && progress === null && linkValid && (Boolean(checked) || Boolean(link.trim()));

  async function submit() {
    if (!canSubmit) return;
    setError(null);
    const next: MotionDraft = { ...draft, title: title.trim(), note: note.trim(), prototypeUrl: link.trim() };
    try {
      setProgress(0);
      const clips = checked
        ? await addMotionRecording({ handoffBase, versionId, draft: next, checked, onProgress: setProgress, onStarted: (clipId) => { startedClipRef.current = clipId; } })
        : await addMotionLink({ handoffBase, versionId, draft: next });
      finishedRef.current = true;
      onDone(clips);
    } catch (cause) {
      setProgress(null);
      setError(cause instanceof Error ? cause.message : "The motion couldn’t be added.");
    }
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    void pick(event.dataTransfer.files[0]);
  }

  const busy = progress !== null;
  const preview = checked ? (checked.contentType === "image/gif" ? checked.previewUrl : posterUrl) : null;

  return (
    <section
      aria-labelledby={titleId}
      className="motion-panel"
      data-canvas-chrome=""
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" && !busy) onCancel();
      }}
      onPointerDown={(event) => event.stopPropagation()}
      role="dialog"
    >
      <header className="flex items-start gap-2 border-b border-border px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <h2 className="text-[13px] font-semibold text-foreground" id={titleId}>{replacing ? "Replace motion" : "Add motion"}</h2>
          <p className="truncate text-[11px] text-foreground-subtle">{elementName ? `On ${elementName} in ${screenName}` : `On ${screenName}`}</p>
        </div>
        <button aria-label="Close" className="grid size-7 shrink-0 place-items-center rounded-chip text-foreground-subtle hover:bg-surface-raised hover:text-foreground disabled:opacity-40" disabled={busy} onClick={onCancel} type="button">
          <svg aria-hidden="true" className="size-3.5" fill="none" viewBox="0 0 16 16"><path d="m4 4 8 8m0-8-8 8" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" /></svg>
        </button>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        <div
          className={"motion-drop" + (dragging ? " motion-drop-active" : "")}
          onDragLeave={() => setDragging(false)}
          onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
          onDrop={onDrop}
        >
          {checked ? (
            <div className="flex items-center gap-3">
              {preview ? (
                // eslint-disable-next-line @next/next/no-img-element -- a local object URL, not an optimizable image.
                <img alt="" className="size-14 shrink-0 rounded-[6px] bg-black object-contain" src={preview} />
              ) : (
                <span aria-hidden="true" className="grid size-14 shrink-0 place-items-center rounded-[6px] bg-black text-foreground-subtle">▶</span>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12px] font-medium text-foreground">{checked.file.name}</p>
                <p className="font-mono text-[10.5px] text-foreground-subtle">
                  {formatMotionSize(checked.sizeBytes)} · {formatMotionDuration(checked.durationMs)} · {checked.width}×{checked.height}
                </p>
                {!busy ? (
                  <button className="mt-1 text-[11px] text-foreground-muted underline-offset-2 hover:text-foreground hover:underline" onClick={() => setChecked(null)} type="button">Choose another file</button>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="text-center">
              <p className="text-[12px] text-foreground-muted">{checking ? "Checking the recording…" : "Drop a recording here"}</p>
              <p className="mt-0.5 text-[10.5px] text-foreground-subtle">MP4, WebM, MOV or GIF · up to 100 MB and 2 minutes</p>
              <button className="dial-button mt-2 min-h-8 px-3 text-[12px]" disabled={checking} onClick={() => fileInputRef.current?.click()} type="button">Choose a file</button>
            </div>
          )}
          <input accept={motionAccept} aria-label="Recording" className="sr-only" onChange={(event) => void pick(event.target.files?.[0])} ref={fileInputRef} tabIndex={-1} type="file" />
        </div>
        {fileError ? <p className="rounded-chip bg-danger/15 px-2.5 py-2 text-[11px] leading-4 text-danger" role="alert">{fileError}</p> : null}

        <label className="block text-[11px] text-foreground-muted">
          Prototype link{checked ? <span className="text-foreground-subtle"> (optional)</span> : null}
          <input
            aria-invalid={!linkValid || undefined}
            className={inputClass + " h-8"}
            inputMode="url"
            maxLength={2000}
            onChange={(event) => setLink(event.target.value)}
            placeholder="https://"
            type="url"
            value={link}
          />
        </label>
        {!linkValid ? <p className="-mt-2 text-[11px] text-danger">Enter a link that starts with https://.</p> : null}

        <label className="block text-[11px] text-foreground-muted">
          Title
          <input className={inputClass + " h-8"} maxLength={120} onChange={(event) => setTitle(event.target.value)} placeholder="e.g. Open the filter sheet" value={title} />
        </label>
        <label className="block text-[11px] text-foreground-muted">
          Note
          <textarea className={inputClass + " min-h-16 resize-y py-1.5 leading-5"} maxLength={2000} onChange={(event) => setNote(event.target.value)} placeholder="e.g. Spring 0.4s, overshoot on open" value={note} />
        </label>

        {busy ? (
          <div>
            <div aria-label="Uploading" aria-valuemax={100} aria-valuemin={0} aria-valuenow={Math.round((progress ?? 0) * 100)} className="h-1.5 overflow-hidden rounded-full bg-surface-inset" role="progressbar">
              <div className="h-full bg-primary transition-[width]" style={{ width: `${Math.round((progress ?? 0) * 100)}%` }} />
            </div>
            <p className="mt-1 text-[11px] text-foreground-subtle">{checked ? `Uploading ${formatMotionSize(checked.sizeBytes)}…` : "Saving…"}</p>
          </div>
        ) : null}
        {error ? <p className="rounded-chip bg-danger/15 px-2.5 py-2 text-[11px] leading-4 text-danger" role="alert">{error}</p> : null}
        {replacing ? <p className="text-[11px] text-foreground-subtle">Earlier versions keep the clip they had.</p> : null}
      </div>

      <footer className="flex justify-end gap-1.5 border-t border-border px-3 py-2.5">
        <button className="min-h-8 rounded-chip px-2.5 text-[12px] text-foreground-muted hover:bg-surface-raised disabled:opacity-40" disabled={busy} onClick={onCancel} type="button">Cancel</button>
        <button className="min-h-8 rounded-chip bg-primary px-3 text-[12px] font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50" disabled={!canSubmit} onClick={() => void submit()} type="button">
          {busy ? "Adding…" : replacing ? "Replace" : "Add motion"}
        </button>
      </footer>
    </section>
  );
}
