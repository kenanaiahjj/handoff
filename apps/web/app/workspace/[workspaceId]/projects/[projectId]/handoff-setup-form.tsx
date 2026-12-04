"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DistortionWave } from "distortion-waves";
import { devVersionReadyEvent, useWaveSettings, waveStyle } from "@/src/components/motion/wave";
import { showToast } from "@/src/components/shell/Toaster";
import {
  finalizeVersionLabel,
  releaseNotePreview,
  suggestedVersionNumber,
  versionLabelMaxLength,
  versionLabelSeparator,
  versionNumberOnly,
} from "@/src/lib/version-label";
import { ReleaseNoteDialog } from "./release-note-dialog";

type ReadyVersion = { handoffId: string; versionId: string; label: string; via: "figma" | "upload"; newHandoff: boolean };

/** Snapshot uploads are hidden for now: every version comes from the Figma plugin. Flip to bring the option back. */
const snapshotUploadEnabled = false;
const uploadHint = "Upload a structured ZIP package for exact layout data, or a PNG, JPEG, WebP, or SVG render for visual-only review.";
type HandoffTarget = { id: string; name: string };
type PackageUploadIntent = {
  storageUrl: string;
  bucket: string;
  uploadProtocol?: "tus" | "direct";
  path: string;
  token: string;
  contentType: string;
};

const resumableThresholdBytes = 6 * 1024 * 1024;
const resumableChunkBytes = 6 * 1024 * 1024;

async function sha256Hex(file: File) {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function uploadRequest(input: {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: Blob | null;
  onProgress?: (loaded: number) => void;
}) {
  return new Promise<XMLHttpRequest>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(input.method, input.url);
    xhr.withCredentials = false;
    for (const [name, value] of Object.entries(input.headers)) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) input.onProgress?.(event.loaded);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr);
      else reject(new Error(`Supabase Storage rejected the upload (HTTP ${xhr.status}).`));
    };
    xhr.onerror = () => reject(new Error("Supabase Storage upload failed because the network connection was interrupted."));
    xhr.onabort = () => reject(new Error("The snapshot upload was canceled."));
    xhr.send(input.body ?? null);
  });
}

function signedUploadUrl(intent: PackageUploadIntent) {
  const storageUrl = new URL(intent.storageUrl);
  const path = intent.path.split("/").map((segment) => encodeURIComponent(segment)).join("/");
  const url = new URL(
    `/storage/v1/object/upload/sign/${encodeURIComponent(intent.bucket)}/${path}`,
    storageUrl.origin,
  );
  url.searchParams.set("token", intent.token);
  return url.toString();
}

function encodeUploadMetadata(value: string) {
  return btoa(value);
}

async function uploadPackageFile(file: File, intent: PackageUploadIntent, onProgress: (ratio: number) => void) {
  const storageUrl = new URL(intent.storageUrl);
  if (!/^https?:$/.test(storageUrl.protocol) || !intent.bucket || !intent.path || !intent.token) {
    throw new Error("Supabase returned an invalid upload credential.");
  }

  if (intent.uploadProtocol === "direct" || file.size <= resumableThresholdBytes) {
    await uploadRequest({
      method: "PUT",
      url: signedUploadUrl(intent),
      headers: { "Content-Type": intent.contentType },
      body: file,
      onProgress: (loaded) => onProgress(Math.min(1, loaded / file.size)),
    });
    onProgress(1);
    return;
  }

  const endpoint = new URL("/storage/v1/upload/resumable", storageUrl.origin).toString();
  const metadata = [
    ["bucketName", intent.bucket],
    ["objectName", intent.path],
    ["contentType", intent.contentType],
    ["cacheControl", "3600"],
  ].map(([key, value]) => `${key} ${encodeUploadMetadata(value)}`).join(",");
  const created = await uploadRequest({
    method: "POST",
    url: endpoint,
    headers: {
      "Tus-Resumable": "1.0.0",
      "Upload-Length": String(file.size),
      "Upload-Metadata": metadata,
      "x-signature": intent.token,
    },
  });
  const location = created.getResponseHeader("Location");
  if (!location) throw new Error("Supabase did not return a resumable upload URL.");
  const uploadUrl = new URL(location, endpoint);
  if (uploadUrl.origin !== storageUrl.origin) throw new Error("Supabase returned an upload URL on an unexpected host.");

  let offset = 0;
  while (offset < file.size) {
    const chunk = file.slice(offset, Math.min(offset + resumableChunkBytes, file.size));
    const sentOffset = offset;
    const response = await uploadRequest({
      method: "PATCH",
      url: uploadUrl.toString(),
      headers: {
        "Tus-Resumable": "1.0.0",
        "Upload-Offset": String(offset),
        "Content-Type": "application/offset+octet-stream",
        "x-signature": intent.token,
      },
      body: chunk,
      onProgress: (loaded) => onProgress(Math.min(1, (sentOffset + loaded) / file.size)),
    });
    const nextOffset = Number(response.getResponseHeader("Upload-Offset"));
    if (nextOffset !== offset + chunk.size) throw new Error("Supabase did not confirm the full upload chunk.");
    offset = nextOffset;
  }
  onProgress(1);
}

export function HandoffSetupForm({ input, mode }: {
  input: {
    workspaceId: string;
    projectId: string;
    handoffs: HandoffTarget[];
    initialHandoffId?: string;
    /** Label of the initial handoff's newest version; other handoffs' labels are fetched when picked. */
    latestVersionLabel?: string | null;
  };
  mode: "project" | "handoff";
}) {
  const router = useRouter();
  // The wave pictures both views, so each needs the pane's own opaque background.
  const paneBackground = mode === "project" ? "bg-[var(--workspace-pane)]" : "bg-[#121212]";
  const [handoffId, setHandoffId] = useState(input.initialHandoffId ?? "");
  const [handoffName, setHandoffName] = useState("");
  /** Null until the person types a number, so the suggestion can follow the picked handoff. */
  const [versionNumberInput, setVersionNumberInput] = useState<string | null>(null);
  const [versionName, setVersionName] = useState("");
  const [releaseNote, setReleaseNote] = useState("");
  const [releaseNoteOpen, setReleaseNoteOpen] = useState(false);
  const [fetchedLatest, setFetchedLatest] = useState<{ handoffId: string; label: string | null } | null>(null);
  const [source, setSource] = useState<"figma" | "upload">("figma");
  const [token, setToken] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [pendingFinalizeUploadId, setPendingFinalizeUploadId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [notice, setNotice] = useState("");
  /** Set once the new version exists (upload finalized, or the Figma plugin finished): the wave reveals it. */
  const [ready, setReady] = useState<ReadyVersion | null>(null);
  const [tokenLabel, setTokenLabel] = useState("");
  const [tokenCopied, setTokenCopied] = useState(false);
  const wave = useWaveSettings();
  const submitRef = useRef<HTMLButtonElement>(null);
  const copyTokenRef = useRef<HTMLButtonElement>(null);
  const openCanvasRef = useRef<HTMLAnchorElement>(null);
  const isNewHandoff = !handoffId;
  const latestVersionLabel = !handoffId
    ? null
    : fetchedLatest?.handoffId === handoffId
      ? fetchedLatest.label
      : handoffId === input.initialHandoffId ? input.latestVersionLabel ?? null : null;
  const versionNumber = versionNumberInput ?? suggestedVersionNumber(latestVersionLabel);
  const normalizedVersionNumber = versionNumber.trim();
  const normalizedVersionName = versionName.trim();
  const versionLabel = normalizedVersionNumber && normalizedVersionName
    ? `${normalizedVersionNumber}${versionLabelSeparator}${normalizedVersionName}`
    : normalizedVersionNumber;
  const versionNameMaxLength = Math.max(0, versionLabelMaxLength - normalizedVersionNumber.length - versionLabelSeparator.length);

  function resetVersionLabel() {
    setVersionNumberInput(null);
    setVersionName("");
  }

  // While a capture token is showing, watch for the Figma plugin to finish so the form can say so.
  useEffect(() => {
    if (!token || ready) return;
    let cancelled = false;
    const check = async () => {
      try {
        const response = await fetch("/api/capture-sessions/status", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceId: input.workspaceId, token }),
          cache: "no-store",
        });
        if (!response.ok || cancelled) return;
        const result = await response.json() as { status: string; handoffId?: string; versionId?: string };
        if (result.status === "ready" && result.handoffId && result.versionId && !cancelled) {
          setReady({ handoffId: result.handoffId, versionId: result.versionId, label: tokenLabel, via: "figma", newHandoff: !handoffId });
          router.refresh();
        }
      } catch {
        // Offline for a moment; the next check tries again.
      }
    };
    const interval = window.setInterval(() => void check(), 3000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [handoffId, input.workspaceId, ready, router, token, tokenLabel]);

  // Local testing: the Waves bar shows the ready view with pretend data (nothing is created).
  useEffect(() => {
    if (process.env.NODE_ENV !== "development") return;
    const play = () => setReady((current) => current ? null : {
      handoffId: input.handoffs[0]?.id ?? "demo",
      versionId: "demo",
      label: finalizeVersionLabel(versionLabel) || "2.0",
      via: "upload",
      newHandoff: !input.handoffs.length,
    });
    window.addEventListener(devVersionReadyEvent, play);
    return () => window.removeEventListener(devVersionReadyEvent, play);
  }, [input.handoffs, versionLabel]);

  function addAnother() {
    setReady(null);
    setToken(null);
    setExpiresAt(null);
    resetVersionLabel();
    setReleaseNote("");
    setNotice("");
    setErrorMessage("");
  }

  // Picking another handoff in the project form: look up its newest label for the suggestion.
  useEffect(() => {
    if (!handoffId || (handoffId === input.initialHandoffId && input.latestVersionLabel !== undefined)) return;
    const controller = new AbortController();
    const url = `/api/workspaces/${encodeURIComponent(input.workspaceId)}/projects/${encodeURIComponent(input.projectId)}/handoffs/${encodeURIComponent(handoffId)}/versions/latest`;
    fetch(url, { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((result: { latest?: { versionLabel?: string } | null } | null) => {
        setFetchedLatest({ handoffId, label: result?.latest?.versionLabel ?? null });
      })
      .catch(() => {
        // No suggestion when the lookup fails; the field still works.
      });
    return () => controller.abort();
  }, [handoffId, input.initialHandoffId, input.latestVersionLabel, input.projectId, input.workspaceId]);

  function updateVersionNumber(rawValue: string) {
    const value = versionNumberOnly(rawValue);
    setPendingFinalizeUploadId(null);
    setVersionNumberInput(value);
    const nextNameMaxLength = Math.max(0, versionLabelMaxLength - value.trim().length - versionLabelSeparator.length);
    setVersionName((current) => current.slice(0, nextNameMaxLength));
  }

  async function writeTokenToClipboard(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      return false;
    }
  }

  function flashTokenCopied() {
    setTokenCopied(true);
    window.setTimeout(() => setTokenCopied(false), 1800);
  }

  async function copyToken() {
    if (!token) return;
    setErrorMessage("");
    if (await writeTokenToClipboard(token)) flashTokenCopied();
    else setErrorMessage("Clipboard access was blocked. Select the token and copy it manually.");
  }

  function discardToken() {
    setToken(null);
    setExpiresAt(null);
    setTokenCopied(false);
    resetVersionLabel();
    setReleaseNote("");
    setNotice("");
    setErrorMessage("");
  }

  async function finalizePackageImport(uploadId: string) {
    setPendingFinalizeUploadId(uploadId);
    let response: Response;
    try {
      response = await fetch(`/api/uploads/packages/${encodeURIComponent(uploadId)}/finalize`, { method: "POST" });
    } catch {
      throw new Error("The upload reached Storage, but we couldn't confirm finalization. Retry finalization.");
    }

    let result: { error?: string; handoffId?: string; versionId?: string };
    try {
      result = await response.json();
    } catch {
      if (!response.ok) result = {};
      else throw new Error("We couldn't confirm the finalization response. Retry finalization.");
    }
    if (!response.ok) {
      if (response.status < 500) setPendingFinalizeUploadId(null);
      throw new Error(result.error ?? "We couldn't finalize this snapshot.");
    }

    if (!result.handoffId || !result.versionId) {
      throw new Error("We couldn't confirm the finalization response. Retry finalization.");
    }
    setPendingFinalizeUploadId(null);
    setReady({ handoffId: result.handoffId, versionId: result.versionId, label: finalizeVersionLabel(versionLabel), via: "upload", newHandoff: !handoffId });
    // The page's version lists catch up underneath; the canvas opens from the ready view.
    router.refresh();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setPending(true);
    setErrorMessage("");
    setNotice("");
    setUploadProgress(null);
    const finalVersionLabel = finalizeVersionLabel(versionLabel);

    try {
      if (!finalVersionLabel) throw new Error("Add a version number.");
      if (pendingFinalizeUploadId) {
        await finalizePackageImport(pendingFinalizeUploadId);
        return;
      }

      if (source === "figma") {
        const response = await fetch("/api/capture-sessions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            workspaceId: input.workspaceId,
            projectId: input.projectId,
            handoffId: handoffId || null,
            handoffName: handoffId ? null : handoffName,
            versionLabel: finalVersionLabel,
            releaseNote: releaseNote || null,
          }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "We couldn't create a capture token.");
        setToken(result.token);
        setTokenLabel(finalVersionLabel);
        setExpiresAt(result.expiresAt);
        const copied = await writeTokenToClipboard(result.token);
        showToast(copied ? "Capture token copied" : "Capture token created");
        if (copied) flashTokenCopied();
        return;
      }

      const fileInput = form.elements.namedItem("file");
      const file = fileInput instanceof HTMLInputElement ? fileInput.files?.[0] : undefined;
      if (!file) throw new Error("Choose a snapshot file to upload.");
      if (file.size === 0) throw new Error("The snapshot file is empty.");
      if (file.size > 100_000_000) throw new Error("The snapshot file is larger than 100 MB.");

      const response = await fetch("/api/uploads/packages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: input.workspaceId,
          projectId: input.projectId,
          handoffId: handoffId || null,
          handoffName: handoffId ? null : handoffName,
          versionLabel: finalVersionLabel,
          releaseNote: releaseNote || null,
          fileName: file.name,
          sizeBytes: file.size,
          sha256: await sha256Hex(file),
        }),
      });
      const upload = await response.json();
      if (!response.ok) throw new Error(upload.error ?? "We couldn't prepare the snapshot upload.");

      await uploadPackageFile(file, upload as PackageUploadIntent, setUploadProgress);
      await finalizePackageImport(upload.uploadId);
    } catch (cause) {
      setErrorMessage(cause instanceof Error ? cause.message : "We couldn't complete this handoff.");
    } finally {
      setPending(false);
    }
  }

  const compact = mode === "handoff";
  const label = "block text-[12px] font-medium text-foreground";
  const field = "mt-1.5 h-10 w-full rounded-[9px] border border-white/[0.08] bg-white/[0.03] px-3 text-[13px] text-foreground outline-none transition-colors placeholder:text-foreground-subtle/70 hover:border-white/[0.12] focus:border-white/25 focus:bg-white/[0.045] disabled:opacity-50";
  const expiresTime = expiresAt ? new Date(expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : null;

  return (
    <section
      aria-label={compact ? "Add a version" : undefined}
      aria-labelledby={compact ? undefined : "handoff-setup-title"}
      className={compact ? "" : "workspace-pane p-5"}
    >
      {compact ? null : (
        <>
          <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-foreground" id="handoff-setup-title">Start a handoff</h2>
          <p className="mt-2 text-[13px] leading-5 text-foreground-muted">Create a new handoff or add a version. Capture from Figma or upload a snapshot.</p>
        </>
      )}

      {/* Capturing needs Figma's desktop plugin and uploads need its exported file, so phones get a pointer instead. */}
      <p className="phone-only mt-4 rounded-[10px] bg-white/[0.03] px-3.5 py-3 text-[12px] leading-5 text-foreground-muted ring-1 ring-inset ring-white/[0.06]">
        Adding a version needs Figma on a computer. Open this page there to capture screens or upload a snapshot.
      </p>
      <div className="phone-hidden">
      <DistortionWave
        className="wave-capture"
        live={false}
        onFinish={(revealed) => { if (revealed) openCanvasRef.current?.focus({ preventScroll: true }); }}
        palette={wave.palette}
        waveStyle={waveStyle}
        reducedMotion={wave.reducedMotion}
        revealed={Boolean(ready)}
        revealedContent={ready ? (
          <div className={"flex h-full flex-col pb-6 pt-2 " + paneBackground}>
            <span aria-hidden="true" className="grid size-9 place-items-center rounded-full bg-[#ff8a3d]/15 text-[#ff8a3d]">
              <svg className="size-4" fill="none" viewBox="0 0 16 16"><path d="m3.5 8.2 2.8 2.8 6.2-6.2" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" /></svg>
            </span>
            <p className="mt-4 text-[18px] font-semibold tracking-[-0.01em] text-foreground" role="status">
              {ready.label ? `v${ready.label.split(" · ")[0].replace(/^v/i, "")} is ready` : "Your version is ready"}
            </p>
            <p className="mt-1.5 text-[13px] leading-5 text-foreground-muted">
              {ready.newHandoff ? "Your new handoff" : input.handoffs.find((handoff) => handoff.id === ready.handoffId)?.name ?? "The handoff"}
              {ready.via === "figma" ? " has the screens you captured in Figma." : " has the snapshot you uploaded."} Publish it from the canvas when you want reviewers to see it.
            </p>
            <div className="mt-6 flex flex-wrap gap-2">
              <Link
                className="capture-primary-action inline-flex min-h-11 items-center rounded-control px-5 text-sm font-semibold"
                href={`/projects/${encodeURIComponent(input.projectId)}/handoffs/${encodeURIComponent(ready.handoffId)}?versionId=${encodeURIComponent(ready.versionId)}`}
                ref={openCanvasRef}
              >
                Open canvas
              </Link>
              <button className="dial-button min-h-11 px-4 text-sm" onClick={addAnother} type="button">Add another version</button>
            </div>
          </div>
        ) : null}
        source={ready?.via === "figma" ? copyTokenRef : submitRef}
      >
      <div className={"h-full " + paneBackground}>
      {token ? (
        <div className="mt-4">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-[13px] font-semibold text-foreground">Paste this token in the Figma plugin</p>
            {tokenLabel ? (
              <span className="shrink-0 truncate rounded-full bg-white/[0.05] px-2 py-0.5 text-[11px] font-medium text-foreground-muted ring-1 ring-inset ring-white/[0.08]" title={tokenLabel}>
                {tokenLabel}
              </span>
            ) : null}
          </div>

          <div className="mt-3 flex items-center gap-1.5 rounded-[12px] bg-black/50 p-1.5 ring-1 ring-inset ring-white/[0.08]">
            <input
              aria-label="One-time capture token"
              className="h-10 min-w-0 flex-1 bg-transparent px-2.5 font-mono text-[13px] tracking-[0.03em] text-foreground outline-none selection:bg-[#ff8a3d]/30"
              id="figma-capture-token"
              onFocus={(event) => event.currentTarget.select()}
              readOnly
              value={token}
            />
            <button
              className="capture-primary-action flex h-10 shrink-0 items-center gap-1.5 !rounded-[9px] px-3.5 text-[12px]"
              onClick={() => void copyToken()}
              ref={copyTokenRef}
              type="button"
            >
              {tokenCopied ? (
                <svg aria-hidden="true" className="size-3.5" fill="none" viewBox="0 0 16 16"><path d="m3.5 8.2 2.8 2.8 6.2-6.2" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" /></svg>
              ) : (
                <svg aria-hidden="true" className="size-3.5" fill="none" stroke="currentColor" strokeLinejoin="round" strokeWidth="1.4" viewBox="0 0 16 16"><rect height="9" rx="1.75" width="9" x="5" y="5" /><path d="M11 5V3.75A1.75 1.75 0 0 0 9.25 2h-5.5A1.75 1.75 0 0 0 2 3.75v5.5A1.75 1.75 0 0 0 3.75 11H5" /></svg>
              )}
              <span aria-live="polite">{tokenCopied ? "Copied" : "Copy"}</span>
            </button>
          </div>
          <p className="mt-2 flex items-center gap-1.5 px-0.5 text-[11px] text-foreground-subtle tabular-nums">
            Works once{expiresTime ? <><span aria-hidden="true">·</span>Expires at {expiresTime}</> : null}
          </p>

          <ol className="mt-4 space-y-2.5 rounded-[12px] bg-white/[0.025] p-3.5 ring-1 ring-inset ring-white/[0.06]">
            {[
              "Open the Asbir Handoff plugin in Figma",
              "Paste the token when it asks for one",
              "Select frames or sections, then capture",
            ].map((step, index) => (
              <li className="flex items-center gap-2.5 text-[12px] text-foreground-muted" key={step}>
                <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center rounded-full bg-white/[0.06] text-[10.5px] font-semibold text-foreground tabular-nums">{index + 1}</span>
                {step}
              </li>
            ))}
          </ol>

          <div className="mt-4 flex items-center justify-between gap-3 border-t border-white/[0.06] pt-3.5">
            <p className="flex min-w-0 items-center gap-2 text-[12px] text-foreground-muted" role="status">
              <span aria-hidden="true" className="relative flex size-2 shrink-0">
                <span className="absolute inset-0 animate-ping rounded-full bg-[#ff8a3d]/60 motion-reduce:animate-none" />
                <span className="relative size-2 rounded-full bg-[#ff8a3d]" />
              </span>
              <span className="truncate">Waiting for Figma…</span>
            </p>
            <button
              className="shrink-0 rounded-[8px] px-2.5 py-1.5 text-[12px] font-medium text-foreground-subtle transition-colors hover:bg-white/[0.06] hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/50"
              onClick={discardToken}
              type="button"
            >
              Start over
            </button>
          </div>
          {errorMessage ? <p className="mt-3 text-[12px] text-warning" role="alert">{errorMessage}</p> : null}
        </div>
      ) : (
        <form className="mt-4 grid gap-4" onSubmit={submit}>
          {mode === "project" && input.handoffs.length ? (
            <label className={label} htmlFor="handoff-destination">
              Handoff
              <select id="handoff-destination" value={handoffId} onChange={(event) => { setPendingFinalizeUploadId(null); setHandoffId(event.target.value); }} className={field}>
                <option value="">New handoff</option>
                {input.handoffs.map((handoff) => <option key={handoff.id} value={handoff.id}>{handoff.name}</option>)}
              </select>
            </label>
          ) : null}

          {isNewHandoff ? (
            <label className={label} htmlFor="setup-handoff-name">
              Handoff name
              <input id="setup-handoff-name" name="handoffName" value={handoffName} onChange={(event) => { setPendingFinalizeUploadId(null); setHandoffName(event.target.value); }} required maxLength={100} placeholder="Checkout redesign" className={field} />
            </label>
          ) : null}

          {snapshotUploadEnabled ? <div aria-label="Version source" className="dial-segmented grid w-full grid-cols-2" role="group">
            {(["figma", "upload"] as const).map((option) => (
              <button
                aria-pressed={source === option}
                className="min-h-9 px-2 text-[12.5px]"
                key={option}
                onClick={() => { setPendingFinalizeUploadId(null); setSource(option); setErrorMessage(""); setNotice(""); }}
                type="button"
              >
                {option === "figma" ? "Capture from Figma" : "Upload snapshot"}
              </button>
            ))}
          </div> : null}

          <div>
            <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2.5">
              <div className="min-w-0">
                <label className={label} htmlFor="setup-version-number">Version</label>
                <input
                  aria-describedby="setup-version-preview"
                  className={field + " tabular-nums"}
                  id="setup-version-number"
                  inputMode="decimal"
                  maxLength={versionLabelMaxLength}
                  name="versionNumber"
                  onChange={(event) => updateVersionNumber(event.target.value)}
                  placeholder="1.0.0"
                  required
                  value={versionNumber}
                />
              </div>
              <div className="min-w-0">
                <label className={label} htmlFor="setup-version-name">
                  Description <span className="font-normal text-foreground-subtle">(optional)</span>
                </label>
                <input
                  aria-describedby="setup-version-preview"
                  className={field}
                  disabled={!versionNameMaxLength}
                  id="setup-version-name"
                  maxLength={versionNameMaxLength}
                  name="versionName"
                  onChange={(event) => { setPendingFinalizeUploadId(null); setVersionName(event.target.value); }}
                  placeholder="Added schedules"
                  value={versionName}
                />
              </div>
            </div>
            {/* The version already in Handoff, above the one this upload saves. The Figma plugin shows the same. */}
            <dl className="mt-2 grid min-w-0 gap-1 text-[12px]" id="setup-version-preview">
              <div className="grid min-w-0 grid-cols-[96px_minmax(0,1fr)] items-baseline gap-2">
                <dt className="text-foreground-subtle">Current version</dt>
                <dd className="min-w-0 truncate tabular-nums text-foreground-muted" title={latestVersionLabel ?? undefined}>
                  {latestVersionLabel || (handoffId ? "None yet" : "None yet · new handoff")}
                </dd>
              </div>
              <div className="grid min-w-0 grid-cols-[96px_minmax(0,1fr)] items-baseline gap-2">
                <dt className="text-foreground-subtle">This upload</dt>
                <dd className="min-w-0 truncate font-medium tabular-nums text-foreground" title={versionLabel || undefined}>
                  {versionLabel || "—"}
                </dd>
              </div>
            </dl>
          </div>

          {releaseNote ? (
            <div className="flex items-start gap-3 rounded-[10px] bg-white/[0.03] px-3 py-2.5 ring-1 ring-inset ring-white/[0.08]">
              <div className="min-w-0 flex-1">
                <span className="block text-[11px] font-medium text-foreground-subtle">Release note</span>
                <p className="mt-0.5 truncate text-[12.5px] text-foreground" title={releaseNote}>{releaseNotePreview(releaseNote)}</p>
              </div>
              <button aria-haspopup="dialog" className="shrink-0 rounded-[7px] px-2 py-1 text-[12px] text-foreground-muted hover:bg-white/[0.06] hover:text-foreground" onClick={() => setReleaseNoteOpen(true)} type="button">
                Edit<span className="sr-only"> release note</span>
              </button>
              <button className="shrink-0 rounded-[7px] px-2 py-1 text-[12px] text-foreground-subtle hover:bg-white/[0.06] hover:text-foreground" onClick={() => { setPendingFinalizeUploadId(null); setReleaseNote(""); }} type="button">
                Remove<span className="sr-only"> release note</span>
              </button>
            </div>
          ) : (
            <button
              aria-haspopup="dialog"
              className="flex h-10 w-full items-center gap-2 rounded-[9px] border border-dashed border-white/[0.12] px-3 text-left text-[12.5px] text-foreground-muted transition-colors hover:border-white/20 hover:bg-white/[0.025] hover:text-foreground"
              onClick={() => setReleaseNoteOpen(true)}
              type="button"
            >
              <svg aria-hidden="true" className="size-3.5 text-foreground-subtle" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" viewBox="0 0 16 16"><path d="M8 3.25v9.5M3.25 8h9.5" /></svg>
              Add a release note
              <span className="ml-auto text-[11px] text-foreground-subtle">Optional</span>
            </button>
          )}

          {source === "upload" ? (
            <label className={label} htmlFor="setup-snapshot-file">
              Snapshot file
              <input
                accept=".zip,.png,.jpg,.jpeg,.webp,.svg,image/png,image/jpeg,image/webp,image/svg+xml,application/zip"
                aria-describedby="setup-upload-hint"
                className="mt-1.5 block w-full rounded-[9px] border border-white/[0.08] bg-white/[0.03] px-2 py-2 text-[12.5px] text-foreground-muted file:mr-3 file:rounded-[7px] file:border-0 file:bg-white/[0.08] file:px-3 file:py-1.5 file:text-[12px] file:font-medium file:text-foreground hover:file:bg-white/[0.12]"
                id="setup-snapshot-file"
                name="file"
                onChange={() => setPendingFinalizeUploadId(null)}
                required
                type="file"
              />
              <span className="mt-1.5 block text-[11px] font-normal leading-4 text-foreground-subtle" id="setup-upload-hint">{uploadHint}</span>
            </label>
          ) : null}

          {errorMessage ? <p className="text-[12px] text-danger" role="alert">{errorMessage}</p> : null}
          {pending && uploadProgress !== null ? (
            <div className="space-y-1.5" role="status">
              <div className="h-1 overflow-hidden rounded-full bg-white/[0.06]">
                <div className="h-full rounded-full bg-[#ff8a3d] transition-[width] duration-200" style={{ width: `${Math.round(uploadProgress * 100)}%` }} />
              </div>
              <p className="text-[11px] text-foreground-subtle tabular-nums">Uploading… {Math.round(uploadProgress * 100)}%</p>
            </div>
          ) : null}

          <div>
            <button className="capture-primary-action h-11 w-full px-4 text-[13px] font-semibold disabled:opacity-60" disabled={pending} ref={submitRef} type="submit">
              {pending ? source === "figma" ? "Creating token…" : "Uploading…" : pendingFinalizeUploadId ? "Retry finalization" : source === "figma" ? "Create capture token" : handoffId ? "Upload version" : "Create handoff"}
            </button>
            {source === "figma" ? (
              <p className="mt-2 text-center text-[11px] text-foreground-subtle">You&apos;ll get a one-time token to paste into the Figma plugin.</p>
            ) : null}
          </div>
        </form>
      )}
      {releaseNoteOpen ? (
        <ReleaseNoteDialog
          initialValue={releaseNote}
          onClose={() => setReleaseNoteOpen(false)}
          onSave={(note) => {
            setPendingFinalizeUploadId(null);
            setReleaseNote(note);
            setReleaseNoteOpen(false);
          }}
        />
      ) : null}
      {notice && !token ? <p className="mt-3 text-[12px] leading-5 text-success" role="status">{notice}</p> : null}
      </div>
      </DistortionWave>
      </div>
    </section>
  );
}
