"use client";

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { formatMotionDuration, formatMotionSize, normalizePrototypeUrl } from "@/src/lib/motion-clip-files";
import { prefersReducedMotion, type MotionClip } from "./motion-clips-client";

const speeds = [0.25, 0.5, 1] as const;
const fallbackFrameSeconds = 1 / 30;

type VideoWithFrames = HTMLVideoElement & {
  requestVideoFrameCallback?: (callback: (now: number, metadata: { mediaTime: number; presentedFrames: number }) => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

function clock(seconds: number) {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  return `${Math.floor(safe / 60)}:${(safe % 60).toFixed(1).padStart(4, "0")}`;
}

/**
 * The video player: play and pause, loop (on by default), 0.25× / 0.5× / 1×, frame stepping with
 * `,` and `.`, and a scrub bar. Frame length comes from requestVideoFrameCallback where the browser
 * has it, otherwise 1/30 s. With reduced motion (the OS setting or the app's), nothing autoplays.
 */
function MotionVideo({ clip }: { clip: MotionClip }) {
  const videoRef = useRef<VideoWithFrames>(null);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(true);
  const [rate, setRate] = useState<(typeof speeds)[number]>(1);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState((clip.durationMs ?? 0) / 1000);
  const [failed, setFailed] = useState(false);
  const frameSecondsRef = useRef(fallbackFrameSeconds);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = rate;
  }, [rate]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !video.requestVideoFrameCallback) return;
    let handle = 0;
    let last: { mediaTime: number; frames: number } | null = null;
    const onFrame = (_now: number, metadata: { mediaTime: number; presentedFrames: number }) => {
      // Two frames shown back to back give the clip's real frame length.
      if (last && metadata.presentedFrames - last.frames === 1) {
        const step = metadata.mediaTime - last.mediaTime;
        if (step > 0.004 && step < 0.2) frameSecondsRef.current = step;
      }
      last = { mediaTime: metadata.mediaTime, frames: metadata.presentedFrames };
      setTime(metadata.mediaTime);
      handle = video.requestVideoFrameCallback!(onFrame);
    };
    handle = video.requestVideoFrameCallback(onFrame);
    return () => video.cancelVideoFrameCallback?.(handle);
  }, [clip.id]);

  const toggle = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) void video.play().catch(() => setPlaying(false));
    else video.pause();
  }, []);

  const step = useCallback((direction: 1 | -1) => {
    const video = videoRef.current;
    if (!video) return;
    video.pause();
    const frame = frameSecondsRef.current;
    // Land in the middle of the next frame, so rounding never shows the same frame twice.
    const target = Math.min(Math.max(0, (Math.floor(video.currentTime / frame + 0.5) + direction) * frame + frame / 2), Math.max(0, (video.duration || duration) - frame / 2));
    video.currentTime = target;
    setTime(target);
  }, [duration]);

  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (target.closest("input[type=text], input[type=url], textarea")) return;
    if (event.key === "," || event.key === ".") {
      event.preventDefault();
      step(event.key === "," ? -1 : 1);
    } else if ((event.key === " " || event.key.toLowerCase() === "k") && target.tagName !== "BUTTON") {
      event.preventDefault();
      toggle();
    }
  };

  if (failed || !clip.videoUrl) {
    return <p className="rounded-chip bg-danger/15 px-2.5 py-2 text-[11px] text-danger" role="alert">This recording couldn’t be loaded. Reopen the panel to try again.</p>;
  }

  return (
    // Focusable, so clicking the video sends , . and Space here (the keys step frames and play).
    <div className="flex flex-col gap-2 outline-none" onKeyDown={onKeyDown} tabIndex={-1}>
      <div className="motion-stage">
        <video
          aria-label={clip.title || "Motion clip"}
          autoPlay={!prefersReducedMotion()}
          className="motion-video"
          key={clip.id}
          loop={loop}
          muted
          onClick={toggle}
          onDurationChange={(event) => { const value = event.currentTarget.duration; if (Number.isFinite(value) && value > 0) setDuration(value); }}
          onError={() => setFailed(true)}
          onPause={() => setPlaying(false)}
          onPlay={() => setPlaying(true)}
          onTimeUpdate={(event) => { if (!videoRef.current?.requestVideoFrameCallback) setTime(event.currentTarget.currentTime); }}
          playsInline
          poster={clip.posterUrl ?? undefined}
          preload="auto"
          ref={videoRef}
          src={clip.videoUrl}
        />
      </div>
      <input
        aria-label="Position"
        aria-valuetext={`${clock(time)} of ${clock(duration)}`}
        className="motion-scrub"
        max={duration || 0}
        min={0}
        onChange={(event) => {
          const video = videoRef.current;
          if (!video) return;
          video.currentTime = Number(event.target.value);
          setTime(Number(event.target.value));
        }}
        step="any"
        type="range"
        value={Math.min(time, duration || 0)}
      />
      <div className="flex flex-wrap items-center gap-1">
        <button aria-label={playing ? "Pause" : "Play"} className="motion-control" onClick={toggle} title={playing ? "Pause (Space)" : "Play (Space)"} type="button">
          {playing ? (
            <svg aria-hidden="true" className="size-3.5" fill="currentColor" viewBox="0 0 16 16"><rect height="10" rx="1" width="3" x="4" y="3" /><rect height="10" rx="1" width="3" x="9" y="3" /></svg>
          ) : (
            <svg aria-hidden="true" className="size-3.5" fill="currentColor" viewBox="0 0 16 16"><path d="M5 3.2v9.6a.6.6 0 0 0 .9.5l7.6-4.8a.6.6 0 0 0 0-1L5.9 2.7a.6.6 0 0 0-.9.5Z" /></svg>
          )}
        </button>
        <button aria-label="Previous frame" aria-keyshortcuts="," className="motion-control" onClick={() => step(-1)} title="Previous frame (,)" type="button">
          <svg aria-hidden="true" className="size-3.5" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" viewBox="0 0 16 16"><path d="M4 3.5v9M12 3.5 6.5 8l5.5 4.5Z" /></svg>
        </button>
        <button aria-label="Next frame" aria-keyshortcuts="." className="motion-control" onClick={() => step(1)} title="Next frame (.)" type="button">
          <svg aria-hidden="true" className="size-3.5" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" viewBox="0 0 16 16"><path d="M12 3.5v9M4 3.5 9.5 8 4 12.5Z" /></svg>
        </button>
        <span className="ml-1 font-mono text-[10.5px] tabular-nums text-foreground-subtle">{clock(time)} / {clock(duration)}</span>
        <span className="flex-1" />
        <div aria-label="Speed" className="dial-segmented" role="group">
          {speeds.map((speed) => (
            <button aria-label={`${speed}× speed`} aria-pressed={rate === speed} className="min-h-7 px-2 font-mono text-[10.5px]" key={speed} onClick={() => setRate(speed)} type="button">
              {speed}×
            </button>
          ))}
        </div>
        <button aria-label="Loop" aria-pressed={loop} className="motion-control" onClick={() => setLoop((current) => !current)} title={loop ? "Loop is on" : "Loop is off"} type="button">
          <svg aria-hidden="true" className="size-3.5" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" viewBox="0 0 16 16"><path d="M3 7V6a2 2 0 0 1 2-2h7.5M10.5 2 12.5 4l-2 2M13 9v1a2 2 0 0 1-2 2H3.5M5.5 14l-2-2 2-2" /></svg>
        </button>
      </div>
    </div>
  );
}

/** GIFs play at their own speed; with reduced motion they wait for a click. */
function MotionGif({ clip }: { clip: MotionClip }) {
  const [shown, setShown] = useState(() => !prefersReducedMotion());
  if (!clip.videoUrl) return null;
  return (
    <div className="flex flex-col gap-2">
      <div className="motion-stage">
        {shown ? (
          // eslint-disable-next-line @next/next/no-img-element -- a short-lived signed Storage URL.
          <img alt={clip.title || "Motion clip"} className="motion-video" src={clip.videoUrl} />
        ) : (
          <button className="dial-button min-h-9 px-4 text-[12px]" onClick={() => setShown(true)} type="button">Play GIF</button>
        )}
      </div>
      <p className="text-[10.5px] text-foreground-subtle">GIFs play at their own speed. Upload an MP4 to step through frames.</p>
    </div>
  );
}

function ClipDetails({ clip, elementName, canEdit, onEdit, onReplace, onRemove }: {
  clip: MotionClip;
  elementName: string | null;
  canEdit: boolean;
  onEdit: (fields: { title: string; note: string; prototypeUrl: string | null }) => Promise<boolean>;
  onReplace: () => void;
  onRemove: () => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState(clip.title);
  const [note, setNote] = useState(clip.note);
  const [link, setLink] = useState(clip.prototypeUrl ?? "");
  const linkValid = !link.trim() || Boolean(normalizePrototypeUrl(link));
  const needsLink = !clip.videoUrl && !clip.contentType;

  async function save() {
    setSaving(true);
    const saved = await onEdit({ title: title.trim(), note: note.trim(), prototypeUrl: link.trim() || null });
    setSaving(false);
    if (saved) setEditing(false);
  }

  const meta = [
    clip.createdByName ? `Added by ${clip.createdByName.split(" ")[0]}` : "Added",
    clip.addedInVersionLabel ? `in version ${clip.addedInVersionLabel.split(" · ")[0]}` : null,
  ].filter(Boolean).join(" ");
  const fileFacts = [clip.sizeBytes ? formatMotionSize(clip.sizeBytes) : null, clip.durationMs ? formatMotionDuration(clip.durationMs) : null].filter(Boolean).join(" · ");
  const inputClass = "mt-1 w-full rounded-chip border border-white/[0.08] bg-surface-inset px-2 text-[12px] text-foreground outline-none focus:border-white/25";

  if (editing) {
    return (
      <div className="flex flex-col gap-2" onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setEditing(false); } }}>
        <label className="text-[11px] text-foreground-muted">Title<input autoFocus className={inputClass + " h-8"} maxLength={120} onChange={(event) => setTitle(event.target.value)} value={title} /></label>
        <label className="text-[11px] text-foreground-muted">Note<textarea className={inputClass + " min-h-16 resize-y py-1.5 leading-5"} maxLength={2000} onChange={(event) => setNote(event.target.value)} value={note} /></label>
        <label className="text-[11px] text-foreground-muted">Prototype link<input aria-invalid={!linkValid || undefined} className={inputClass + " h-8"} maxLength={2000} onChange={(event) => setLink(event.target.value)} placeholder="https://" type="url" value={link} /></label>
        {!linkValid ? <p className="text-[11px] text-danger">Enter a link that starts with https://.</p> : null}
        <div className="flex justify-end gap-1.5">
          <button className="min-h-8 rounded-chip px-2.5 text-[12px] text-foreground-muted hover:bg-surface-raised" onClick={() => setEditing(false)} type="button">Cancel</button>
          <button className="min-h-8 rounded-chip bg-primary px-3 text-[12px] font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50" disabled={saving || !linkValid || (needsLink && !link.trim())} onClick={() => void save()} type="button">{saving ? "Saving…" : "Save"}</button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-[13px] font-semibold text-foreground">{clip.title || "Untitled clip"}</h3>
      {elementName ? <p className="text-[11px] text-foreground-subtle">On {elementName}</p> : null}
      {clip.note ? <p className="whitespace-pre-wrap break-words text-[12px] leading-5 text-foreground-muted">{clip.note}</p> : null}
      {clip.prototypeUrl ? (
        <a className="w-fit text-[12px] font-medium text-foreground underline decoration-white/30 underline-offset-2 hover:decoration-white" href={clip.prototypeUrl} rel="noopener noreferrer" target="_blank">
          Open prototype ↗<span className="sr-only"> (opens in a new tab)</span>
        </a>
      ) : null}
      <p className="text-[10.5px] text-foreground-subtle">{meta}{fileFacts ? ` · ${fileFacts}` : ""}</p>
      {canEdit ? (
        confirmRemove ? (
          <div className="mt-1 rounded-chip bg-surface-inset p-2" role="group" aria-label="Remove clip">
            <p className="text-[11px] text-foreground-muted">Remove from this version? Earlier versions keep it.</p>
            <div className="mt-1.5 flex justify-end gap-1.5">
              <button autoFocus className="min-h-7 rounded-chip px-2 text-[11px] text-foreground-muted hover:bg-surface-raised" onClick={() => setConfirmRemove(false)} type="button">Keep</button>
              <button className="min-h-7 rounded-chip px-2 text-[11px] font-medium text-danger hover:bg-danger/10 disabled:opacity-50" disabled={saving} onClick={async () => { setSaving(true); const done = await onRemove(); setSaving(false); if (!done) setConfirmRemove(false); }} type="button">Remove</button>
            </div>
          </div>
        ) : (
          <div className="mt-1 flex gap-1">
            <button className="min-h-7 rounded-chip px-2 text-[11px] text-foreground-muted hover:bg-surface-raised hover:text-foreground" onClick={() => setEditing(true)} type="button">Edit</button>
            <button className="min-h-7 rounded-chip px-2 text-[11px] text-foreground-muted hover:bg-surface-raised hover:text-foreground" onClick={onReplace} type="button">Replace</button>
            <button className="min-h-7 rounded-chip px-2 text-[11px] text-danger/90 hover:bg-danger/10 hover:text-danger" onClick={() => setConfirmRemove(true)} type="button">Remove</button>
          </div>
        )
      ) : null}
    </div>
  );
}

/**
 * Side panel for a screen's motion clips. Not a modal: the frame stays visible beside it. Lists the
 * screen's clips (element clips outline their element while pointed at), plays the chosen one, and
 * shows its title, note, prototype link, who added it and in which version.
 */
export function MotionClipPanel({ clips, screenName, nodeNames, activeClipId, canEdit, onSelectClip, onHoverNode, onAdd, onReplace, onEdit, onRemove, onClose }: {
  clips: MotionClip[];
  screenName: string;
  nodeNames: ReadonlyMap<string, string>;
  activeClipId: string | null;
  canEdit: boolean;
  onSelectClip: (clipId: string) => void;
  onHoverNode: (nodeId: string | null) => void;
  onAdd: (() => void) | null;
  onReplace: (clip: MotionClip) => void;
  onEdit: (clip: MotionClip, fields: { title: string; note: string; prototypeUrl: string | null }) => Promise<boolean>;
  onRemove: (clip: MotionClip) => Promise<boolean>;
  onClose: () => void;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const active = clips.find((clip) => clip.id === activeClipId) ?? clips[0] ?? null;

  useEffect(() => {
    panelRef.current?.focus({ preventScroll: true });
  }, []);

  const elementName = (clip: MotionClip) => clip.nodeId ? nodeNames.get(clip.nodeId) ?? "an element" : null;

  return (
    <section
      aria-labelledby={titleId}
      className="motion-panel"
      data-canvas-chrome=""
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape") onClose();
      }}
      onPointerDown={(event) => event.stopPropagation()}
      ref={panelRef}
      tabIndex={-1}
    >
      <header className="flex items-start gap-2 border-b border-border px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <h2 className="text-[13px] font-semibold text-foreground" id={titleId}>Motion</h2>
          <p className="truncate text-[11px] text-foreground-subtle">{screenName}</p>
        </div>
        {onAdd ? <button className="min-h-7 rounded-chip px-2 text-[11px] text-foreground-muted hover:bg-surface-raised hover:text-foreground" onClick={onAdd} type="button">Add</button> : null}
        <button aria-label="Close motion" className="grid size-7 shrink-0 place-items-center rounded-chip text-foreground-subtle hover:bg-surface-raised hover:text-foreground" onClick={onClose} title="Close (Esc)" type="button">
          <svg aria-hidden="true" className="size-3.5" fill="none" viewBox="0 0 16 16"><path d="m4 4 8 8m0-8-8 8" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" /></svg>
        </button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        {clips.length > 1 ? (
          <div aria-label="Clips on this screen" className="flex flex-col gap-0.5" role="group">
            {clips.map((clip) => (
              <button
                aria-pressed={clip.id === active?.id}
                className="motion-clip-row"
                key={clip.id}
                onBlur={() => onHoverNode(null)}
                onClick={() => onSelectClip(clip.id)}
                onFocus={() => onHoverNode(clip.nodeId)}
                onPointerEnter={() => onHoverNode(clip.nodeId)}
                onPointerLeave={() => onHoverNode(null)}
                type="button"
              >
                <span aria-hidden="true" className="text-[10px]">{clip.videoUrl ? "▶" : "↗"}</span>
                <span className="min-w-0 flex-1 truncate">{clip.title || "Untitled clip"}</span>
                {clip.nodeId ? <span className="max-w-[45%] shrink-0 truncate text-foreground-subtle">{elementName(clip)}</span> : null}
              </button>
            ))}
          </div>
        ) : null}
        {active ? (
          <>
            {active.contentType === "image/gif" ? <MotionGif clip={active} key={active.id} /> : active.videoUrl ? <MotionVideo clip={active} key={active.id} /> : null}
            <ClipDetails
              canEdit={canEdit}
              clip={active}
              elementName={elementName(active)}
              key={`details:${active.id}`}
              onEdit={(fields) => onEdit(active, fields)}
              onRemove={() => onRemove(active)}
              onReplace={() => onReplace(active)}
            />
          </>
        ) : (
          <p className="rounded-control border border-dashed border-border px-3 py-5 text-center text-[11px] text-foreground-subtle">No motion on this screen in this version.</p>
        )}
      </div>
    </section>
  );
}
