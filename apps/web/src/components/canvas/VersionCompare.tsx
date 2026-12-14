"use client";

import Image from "next/image";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { SnapshotDiff } from "@/src/server/services/diff";
import { formatComparisonValue, formatPrecisePixelValue } from "./format-captured-measurement";
import {
  comparisonCategoryLabel,
  comparisonChangeLabel,
  formatComparisonChangeCount,
  comparisonValueLabel,
  captureScopeNotice,
  captureCoverageAvailabilityLabel,
  comparisonFrameStatusLabel,
  comparisonFrameStatusShortLabel,
  groupComparisonChanges,
  separateSupplementalChanges,
  sourceIdentityNotice,
} from "./compare-presentation";
import { compareFromVersion } from "@/src/lib/compare-base";
import { PixelDiffView } from "./PixelDiffView";
import { fitView, ZoomControls, ZoomPane, type ZoomView } from "./SyncedZoom";
import {
  compareResultForPair,
  defaultCompareViewMode,
  pixelDiffEnabled,
  preferredCompareFrameId,
  type CompareRouteState,
  type CompareViewMode,
} from "./compare-state";

export type VersionOption = {
  id: string;
  versionLabel: string;
  releaseNote: string | null;
  createdAt: string;
  /** Set on a "fixes a mistake" version: the older version it is compared against by default. */
  compareBaseVersionId?: string | null;
};

type Preview = {
  name: string;
  imageUrl: string;
  width: number | null;
  height: number | null;
  sourceWidth: number;
  sourceHeight: number;
  dimensionsSource: "design" | "image";
} | null;

type ChangeHighlightRect = { x: number; y: number; width: number; height: number };

export type CompareFrame = SnapshotDiff["frames"][number] & {
  before: Preview;
  after: Preview;
};

export type CompareResult = {
  diff: SnapshotDiff;
  frames: CompareFrame[];
  /** Motion clips added or removed per screen between the two versions (titles). */
  motion?: Array<{ screenId: string; added: string[]; removed: string[] }>;
};

function motionTitles(titles: string[]) {
  return titles.map((title) => title || "Untitled clip").join(", ");
}

type PairResultState = {
  fromVersionId: string;
  toVersionId: string;
  result: CompareResult | null;
  error: string | null;
};

type PairFrameSelection = {
  fromVersionId: string;
  toVersionId: string;
  frameId: string;
};

type PairViewPreference = {
  fromVersionId: string;
  toVersionId: string;
  mode: CompareViewMode;
};

type VersionCompareProps = {
  versions: VersionOption[];
  selectedVersionId: string;
  compareEndpointBase: string;
  initialRouteState: CompareRouteState | null;
  initialResult?: CompareResult | null;
  compareScreenRequest: { frameId: string; requestId: number } | null;
  changeHighlightBoundsByFrame: Record<string, ChangeHighlightRect[]>;
  onComparisonChange: (diff: SnapshotDiff | null, fromVersionId: string, toVersionId: string) => void;
  onComparisonFrameSelect: () => void;
  onRouteStateChange: (state: CompareRouteState) => void;
  onClose: () => void;
};

function defaultComparedVersions(versions: VersionOption[], selectedVersionId: string) {
  const chronological = [...versions].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const selectedIndex = chronological.findIndex((version) => version.id === selectedVersionId);
  if (selectedIndex < 0 || chronological.length < 2) {
    return { fromVersionId: selectedVersionId, toVersionId: selectedVersionId };
  }
  if (selectedIndex === 0) {
    return { fromVersionId: chronological[0].id, toVersionId: chronological[1].id };
  }
  const from = compareFromVersion([...chronological].reverse(), selectedVersionId) ?? chronological[selectedIndex - 1];
  return { fromVersionId: from.id, toVersionId: chronological[selectedIndex].id };
}

function versionLabel(versions: VersionOption[], id: string) {
  const version = versions.find((item) => item.id === id);
  return version ? "Version " + version.versionLabel : "Select a version";
}

export function VersionCompare({
  versions,
  selectedVersionId,
  compareEndpointBase,
  initialRouteState,
  initialResult = null,
  compareScreenRequest,
  changeHighlightBoundsByFrame,
  onComparisonChange,
  onComparisonFrameSelect,
  onRouteStateChange,
  onClose,
}: VersionCompareProps) {
  const [defaultFromVersionId, defaultToVersionId] = useMemo(() => {
    const defaults = defaultComparedVersions(versions, selectedVersionId);
    return [defaults.fromVersionId, defaults.toVersionId] as const;
  }, [selectedVersionId, versions]);
  const validInitialRouteState = initialRouteState &&
    initialRouteState.fromVersionId !== initialRouteState.toVersionId &&
    versions.some((version) => version.id === initialRouteState.fromVersionId) &&
    versions.some((version) => version.id === initialRouteState.toVersionId)
    ? initialRouteState
    : null;
  const [toVersionId, setToVersionId] = useState(validInitialRouteState?.toVersionId ?? defaultToVersionId);
  const [fromVersionId, setFromVersionId] = useState(validInitialRouteState?.fromVersionId ?? defaultFromVersionId);
  // Screens list: search by name and optionally show only screens that changed.
  const [screenQuery, setScreenQuery] = useState("");
  // One zoom for both panes, so the same spot of a long screen stays lined up while reviewing.
  // Kept per screen and version pair: opening another screen starts at Fit.
  const [zoomState, setZoomState] = useState<{ key: string; view: ZoomView }>({ key: "", view: fitView });
  const zoomPaneRef = useRef<HTMLDivElement>(null);
  const [changedOnly, setChangedOnly] = useState(Boolean(validInitialRouteState));
  const [pairResultState, setPairResultState] = useState<PairResultState | null>(null);
  const [pairFrameSelection, setPairFrameSelection] = useState<PairFrameSelection | null>(null);
  const [pairViewPreference, setPairViewPreference] = useState<PairViewPreference | null>(() =>
    validInitialRouteState?.mode
      ? { fromVersionId: validInitialRouteState.fromVersionId, toVersionId: validInitialRouteState.toVersionId, mode: validInitialRouteState.mode }
      : null,
  );
  const [overlayAmount, setOverlayAmount] = useState(50);
  const [highlightsEnabled, setHighlightsEnabled] = useState(true);
  const dialogRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const endpoint = useMemo(() =>
    compareEndpointBase + "?from=" + encodeURIComponent(fromVersionId) + "&to=" + encodeURIComponent(toVersionId),
  [compareEndpointBase, fromVersionId, toVersionId]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.focus();
    const focusableElements = () => Array.from(dialog.querySelectorAll<HTMLElement>(
      'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])',
    )).filter((element) => element.getClientRects().length > 0);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }

      if (event.key !== "Tab") return;
      const focusable = focusableElements();
      if (!focusable.length) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === dialog || !dialog.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);

  useEffect(() => {
    if (!fromVersionId || !toVersionId || fromVersionId === toVersionId) return;

    if (initialResult?.diff.fromVersionId === fromVersionId && initialResult.diff.toVersionId === toVersionId) {
      return;
    }

    const controller = new AbortController();
    fetch(endpoint, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const payload = await response.json() as CompareResult | { error?: string };
        if (!response.ok || !("diff" in payload)) {
          throw new Error("error" in payload ? payload.error ?? "Could not load this comparison." : "Could not load this comparison.");
        }
        if (controller.signal.aborted) return;
        setPairResultState({ fromVersionId, toVersionId, result: payload, error: null });
        onComparisonChange(payload.diff, fromVersionId, toVersionId);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted || (cause instanceof DOMException && cause.name === "AbortError")) return;
        setPairResultState({
          fromVersionId,
          toVersionId,
          result: null,
          error: cause instanceof Error ? cause.message : "Could not load this comparison.",
        });
      });
    return () => controller.abort();
  }, [endpoint, fromVersionId, initialResult, onComparisonChange, toVersionId]);

  const pairResult = fromVersionId === toVersionId
    ? { result: null, error: null }
    : compareResultForPair(initialResult, pairResultState, fromVersionId, toVersionId);
  const currentResult = pairResult.result;
  const error = pairResult.error;
  const requestedFrameId = compareScreenRequest?.frameId ?? validInitialRouteState?.frameId ?? null;
  const preferredFrameId = pairFrameSelection?.fromVersionId === fromVersionId && pairFrameSelection.toVersionId === toVersionId
    ? pairFrameSelection.frameId
    : preferredCompareFrameId(currentResult);
  const focusedFrameId = requestedFrameId && currentResult?.frames.some((frame) => frame.frameId === requestedFrameId)
    ? requestedFrameId
    : preferredFrameId;
  const viewMode = pairViewPreference?.fromVersionId === fromVersionId && pairViewPreference.toVersionId === toVersionId
    ? pairViewPreference.mode
    : defaultCompareViewMode(currentResult);
  const activeFrame = currentResult?.frames.find((frame) => frame.frameId === focusedFrameId) ?? null;
  const motionForFrame = activeFrame
    ? currentResult?.motion?.find((entry) => entry.screenId === (activeFrame.afterFrameId ?? activeFrame.frameId)) ?? null
    : null;
  const changeHighlights = toVersionId === selectedVersionId
    ? changeHighlightBoundsByFrame[focusedFrameId] ?? []
    : [];
  const zoomKey = `${fromVersionId}\u0000${toVersionId}\u0000${activeFrame?.frameId ?? ""}`;
  const zoomView = zoomState.key === zoomKey ? zoomState.view : fitView;
  const setZoomView = (update: (view: ZoomView) => ZoomView) =>
    setZoomState((current) => ({ key: zoomKey, view: update(current.key === zoomKey ? current.view : fitView) }));
  const loading = Boolean(
    versions.length >= 2 && fromVersionId && toVersionId && fromVersionId !== toVersionId &&
    !error && !currentResult,
  );
  const selectionError = versions.length >= 2 && fromVersionId === toVersionId ? "Choose two different versions." : null;
  const changesForFrame = currentResult?.diff.changes.filter((change) => change.frameId === focusedFrameId) ?? [];
  const changeGroupsForFrame = groupComparisonChanges(changesForFrame, activeFrame?.name ?? "Screen");
  const captureCoverage = currentResult?.diff.captureCoverage ?? [];
  const captureCoverageForFrame = captureCoverage.filter((difference) => difference.frameId === focusedFrameId);
  const captureCoverageFieldCount = new Set(captureCoverage.map((difference) => difference.path)).size;
  const captureCoverageFieldCountForFrame = new Set(captureCoverageForFrame.map((difference) => difference.path)).size;
  const frameCounts = currentResult ? {
    changed: currentResult.diff.frames.filter((frame) => frame.status === "changed").length,
    added: currentResult.diff.frames.filter((frame) => frame.status === "added").length,
    removed: currentResult.diff.frames.filter((frame) => frame.status === "removed").length,
    onlyInAfterCapture: currentResult.diff.frames.filter((frame) => frame.status === "only-in-after-capture").length,
    onlyInBeforeCapture: currentResult.diff.frames.filter((frame) => frame.status === "only-in-before-capture").length,
  } : null;
  const frameSummary = frameCounts
    ? [
        frameCounts.changed ? frameCounts.changed + " screen" + (frameCounts.changed === 1 ? "" : "s") + " changed" : "",
        frameCounts.added ? frameCounts.added + " new" : "",
        frameCounts.removed ? frameCounts.removed + " removed" : "",
        frameCounts.onlyInAfterCapture ? frameCounts.onlyInAfterCapture + " screen" + (frameCounts.onlyInAfterCapture === 1 ? "" : "s") + " with no match in the before capture" : "",
        frameCounts.onlyInBeforeCapture ? frameCounts.onlyInBeforeCapture + " screen" + (frameCounts.onlyInBeforeCapture === 1 ? "" : "s") + " with no match in the after capture" : "",
      ].filter(Boolean).join(" · ") || "No screen changes"
    : "";
  const comparisonSummary = currentResult
    ? [
        frameSummary,
        formatComparisonChangeCount(
          currentResult.diff.changes.length,
          currentResult.diff.changes.filter((change) => change.category === "visual").length,
        ),
        captureCoverageFieldCount ? captureCoverageFieldCount + " capture fields available in only one version" : "",
      ].filter(Boolean).join(" · ")
    : "Version comparison";

  function updateToVersion(value: string) {
    let nextFromVersionId = fromVersionId;
    if (value === fromVersionId) {
      const replacement = versions.find((version) => version.id !== value);
      nextFromVersionId = replacement?.id ?? "";
    }
    setFromVersionId(nextFromVersionId);
    setToVersionId(value);
    setPairFrameSelection(null);
    onComparisonChange(null, nextFromVersionId, value);
    onRouteStateChange({ fromVersionId: nextFromVersionId, toVersionId: value, frameId: null, mode: null });
  }

  function updateFromVersion(value: string) {
    let nextToVersionId = toVersionId;
    if (value === toVersionId) {
      const replacement = versions.find((version) => version.id !== value);
      nextToVersionId = replacement?.id ?? "";
    }
    setFromVersionId(value);
    setToVersionId(nextToVersionId);
    setPairFrameSelection(null);
    onComparisonChange(null, value, nextToVersionId);
    onRouteStateChange({ fromVersionId: value, toVersionId: nextToVersionId, frameId: null, mode: null });
  }

  function selectComparedFrame(frameId: string) {
    setPairFrameSelection({ fromVersionId, toVersionId, frameId });
    onComparisonFrameSelect();
    onRouteStateChange({ fromVersionId, toVersionId, frameId, mode: viewMode });
  }

  const fromLabel = versionLabel(versions, fromVersionId);
  const toLabel = versionLabel(versions, toVersionId);
  const sourceIdentityMessage = currentResult ? sourceIdentityNotice(currentResult.diff.sourceIdentity) : null;
  const captureScopeMessage = currentResult ? captureScopeNotice(
    currentResult.diff.captureScopeComparison,
    currentResult.diff.frames.some((frame) => frame.status === "only-in-before-capture" || frame.status === "only-in-after-capture"),
  ) : null;

  const allFrames = currentResult?.frames ?? [];
  const changedFrameCount = allFrames.filter((frame) => frame.status !== "unchanged").length;
  const queryWords = screenQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const listedFrames = allFrames.filter(
    (frame) =>
      (!changedOnly || frame.status !== "unchanged") &&
      queryWords.every((word) => frame.name.toLowerCase().includes(word)),
  );
  const screensFilter = (
    <div className="space-y-2">
      <label className="relative block">
        <span className="sr-only">Search screens</span>
        <svg aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-foreground-subtle" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.6" viewBox="0 0 16 16">
          <circle cx="7" cy="7" r="4.5" />
          <path d="m10.5 10.5 3 3" />
        </svg>
        <input
          className="h-8 w-full rounded-control border border-border bg-surface-inset pl-8 pr-2.5 text-[12px] text-foreground outline-none placeholder:text-foreground-subtle focus-visible:border-foreground/30"
          onChange={(event) => setScreenQuery(event.target.value)}
          placeholder="Search screens"
          type="search"
          value={screenQuery}
        />
      </label>
      <div aria-label="Which screens" className="dial-segmented grid grid-cols-2" role="group">
        <button aria-pressed={!changedOnly} className="min-h-7 px-2 text-[11px]" onClick={() => setChangedOnly(false)} type="button">
          All <span className="font-mono text-foreground-subtle">{allFrames.length}</span>
        </button>
        <button aria-pressed={changedOnly} className="min-h-7 px-2 text-[11px]" onClick={() => setChangedOnly(true)} type="button">
          Changed <span className="font-mono text-foreground-subtle">{changedFrameCount}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-[70] bg-surface-inset/95 backdrop-blur-[10px]">
      <section
        aria-labelledby="compare-title"
        aria-modal="true"
        className="flex h-[100dvh] min-h-0 w-full flex-col bg-surface text-foreground"
        ref={dialogRef}
        role="dialog"
        tabIndex={-1}
      >
        <header className="flex min-h-[68px] shrink-0 flex-wrap items-center gap-x-5 gap-y-2 border-b border-border bg-surface px-4 py-2.5 sm:px-6">
          <div className="min-w-[12rem] flex-1 basis-[16rem]">
            <p className="truncate text-[12px] font-medium text-foreground-muted" id="compare-title" title={`${fromLabel} → ${toLabel}`}>{fromLabel} <span aria-hidden="true" className="px-1 text-foreground-subtle">→</span> {toLabel}</p>
            <p aria-live="polite" className="mt-1 break-words text-[13px] leading-5 text-foreground-muted">
              {loading ? "Calculating the version diff…" : comparisonSummary}
            </p>
            {!loading && sourceIdentityMessage ? <p className="mt-1 text-[11px] text-warning" role="status">{sourceIdentityMessage}</p> : null}
            {!loading && captureScopeMessage ? <p className="mt-1 text-[11px] leading-4 text-warning" role="status">{captureScopeMessage}</p> : null}
          </div>
          <div aria-label="Comparison view" className="flex rounded-control border border-border-strong p-0.5" role="group">
            {([
              ["side-by-side", "Side by side"],
              ["overlay", "Overlay"],
              ["pixel-diff", "Pixel diff"],
            ] as const).filter(([mode]) => pixelDiffEnabled || mode !== "pixel-diff").map(([mode, label]) => (
              <button
                aria-pressed={viewMode === mode}
                className={"min-h-8 rounded-control px-2.5 text-[12px] transition-colors sm:px-3 " + (viewMode === mode ? "bg-surface-strong text-white" : "text-foreground-muted hover:text-white")}
                key={mode}
                onClick={() => {
                  setPairViewPreference({ fromVersionId, toVersionId, mode });
                  onRouteStateChange({ fromVersionId, toVersionId, frameId: focusedFrameId || null, mode });
                }}
                type="button"
              >
                {label}
              </button>
            ))}
          </div>
          <button
            className="dial-button min-h-9 shrink-0 px-3 text-[12px]"
            onClick={onClose}
            type="button"
          >
            Close <span className="touch-hidden ml-1 text-foreground-subtle">Esc</span>
          </button>
        </header>
        {versions.length < 2 ? (
          <div className="m-6 rounded-control border border-border bg-surface-muted p-5 text-[13px] text-foreground-muted">Add another version to compare screen and layout changes.</div>
        ) : null}
        {error || selectionError ? <p aria-live="assertive" className="mx-4 mt-3 rounded-control border border-warning/30 bg-warning/10 p-3 text-[12px] text-warning sm:mx-6">{error ?? selectionError}</p> : null}

        {currentResult ? (
          <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[230px_minmax(0,1fr)] lg:grid-cols-[230px_minmax(0,1fr)_300px]">
            <nav aria-label="Compared screens" className="hidden min-h-0 flex-col border-r border-border bg-surface md:flex">
              <div className="shrink-0 space-y-2 border-b border-border px-3 pb-3 pt-3">
                <div className="flex items-center justify-between px-0.5">
                  <h3 className="text-[12px] font-semibold text-foreground-muted">Screens</h3>
                  <span className="font-mono text-[11px] text-foreground-subtle">{listedFrames.length}/{allFrames.length}</span>
                </div>
                {screensFilter}
              </div>
              {!listedFrames.length ? <p className="px-4 py-6 text-center text-[12px] text-foreground-subtle">No screens match.</p> : null}
              <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 py-2">
                {listedFrames.map((frame) => (
                  <li key={frame.sourceFileId + frame.frameId}>
                    <button
                      aria-pressed={frame.frameId === focusedFrameId}
                      className={"min-h-9 w-full rounded-control px-2.5 py-2 text-left transition-colors " + (frame.frameId === focusedFrameId ? "bg-surface-strong text-white" : "text-foreground-muted hover:bg-surface-raised hover:text-white")}
                      data-compare-frame-id={frame.frameId}
                      onClick={() => selectComparedFrame(frame.frameId)}
                      type="button"
                    >
                      <span className="flex items-center justify-between gap-2 text-[12px]">
                        <span className="truncate" title={frame.name}>{frame.name}</span>
                        {comparisonFrameStatusShortLabel(frame.status) ? (
                          <span className={"compare-status shrink-0 rounded-[5px] px-1.5 py-0.5 text-[10px] font-medium"} data-status={frame.status} title={comparisonFrameStatusLabel(frame.status)}>
                            {comparisonFrameStatusShortLabel(frame.status)}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </nav>

            <main className="flex min-h-0 min-w-0 flex-col overflow-hidden">
              <div className="shrink-0 border-b border-border px-4 py-3 sm:px-6">
                <div className="flex items-center gap-3">
                  <div className="min-w-0">
                    <h2 className="truncate text-[14px] font-medium text-foreground">{activeFrame?.name ?? "Select a screen"}</h2>
                    {activeFrame ? <p className="mt-0.5 text-[12px] text-foreground-subtle">{comparisonFrameStatusLabel(activeFrame.status)} · {changesForFrame.length} recorded {changesForFrame.length === 1 ? "change" : "changes"}</p> : null}
                    {motionForFrame?.added.length ? <p className="mt-0.5 text-[12px] text-foreground-muted">Motion added: {motionTitles(motionForFrame.added)}</p> : null}
                    {motionForFrame?.removed.length ? <p className="mt-0.5 text-[12px] text-foreground-muted">Motion removed: {motionTitles(motionForFrame.removed)}</p> : null}
                  </div>
                </div>
                {captureCoverageForFrame.length ? (
                  <details className="mt-2 rounded-control border border-border bg-surface text-[12px]">
                    <summary className="cursor-pointer list-none px-3 py-2 text-foreground-muted">
                      Capture coverage differs · {captureCoverageFieldCountForFrame} fields
                    </summary>
                    <div className="border-t border-border px-3 py-2.5">
                      <p className="text-[11px] leading-5 text-foreground-subtle">
                        Raw source fields present in only one snapshot are listed here and excluded from design changes.
                      </p>
                      <ul className="mt-2 max-h-48 space-y-1.5 overflow-y-auto">
                        {captureCoverageForFrame.map((difference) => (
                          <li className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5" key={difference.path + difference.availableIn}>
                            <code className="break-all text-[11px] text-foreground-muted">{difference.path}</code>
                            <span className="shrink-0 text-[11px] text-foreground-subtle">
                              {captureCoverageAvailabilityLabel(difference.availableIn)} · {difference.nodeCount} {difference.nodeCount === 1 ? "layer" : "layers"}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </details>
                ) : null}
                <div className="mt-3 md:hidden">{screensFilter}</div>
                <div className="mt-2 flex gap-2 overflow-x-auto pb-0.5 md:hidden" aria-label="Compared screens" role="group">
                  {listedFrames.map((frame) => (
                    <button
                      aria-label={`${frame.name}, ${comparisonFrameStatusLabel(frame.status)}`}
                      aria-pressed={frame.frameId === focusedFrameId}
                      className={"min-h-8 shrink-0 rounded-control px-2.5 text-[12px] " + (frame.frameId === focusedFrameId ? "bg-surface-strong text-white" : "bg-surface-muted text-foreground-muted")}
                      data-compare-frame-id={frame.frameId}
                      key={frame.sourceFileId + frame.frameId}
                      onClick={() => selectComparedFrame(frame.frameId)}
                      type="button"
                    >
                      {frame.name}
                    </button>
                  ))}
                </div>
              </div>

              {activeFrame ? (
                <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-5 sm:py-4">
                  <div className="mb-3 grid grid-cols-2 gap-3">
                    <VersionSelect side="Before" value={fromVersionId} versions={versions} onChange={updateFromVersion} />
                    <VersionSelect side="After" value={toVersionId} versions={versions} onChange={updateToVersion} />
                  </div>

                  {viewMode !== "pixel-diff" ? (
                    <div className="mb-2 flex items-center justify-end gap-2">
                      <span className="hidden text-[11px] text-foreground-subtle sm:inline">Ctrl/⌘ + scroll or pinch to zoom · drag to pan · double-click to zoom in or reset</span>
                      {activeFrame.after && changeHighlights.length ? (
                        <button
                          aria-pressed={highlightsEnabled}
                          className={"inline-flex min-h-8 shrink-0 items-center gap-2 rounded-control px-3 text-[12px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 " + (highlightsEnabled ? "bg-[#e3a13a] text-[#1a1203] shadow-sm hover:bg-[#efad4c] focus-visible:outline-[#e3a13a]" : "border border-border-strong bg-surface-raised text-foreground-muted hover:bg-surface-strong hover:text-white focus-visible:outline-white")}
                          onClick={() => setHighlightsEnabled((enabled) => !enabled)}
                          title={highlightsEnabled ? "Hide changed layer highlights" : "Show changed layer highlights"}
                          type="button"
                        >
                          Highlights
                          <span className={"rounded-full px-1.5 py-0.5 text-[10px] font-medium " + (highlightsEnabled ? "bg-black/10 text-[#1a1203]" : "bg-white/[0.08] text-foreground-subtle")}>{highlightsEnabled ? "On" : "Off"}</span>
                        </button>
                      ) : null}
                      <ZoomControls
                        onViewChange={setZoomView}
                        paneSize={() => {
                          const rect = zoomPaneRef.current?.querySelector("[data-zoom-pane]")?.getBoundingClientRect();
                          return rect ? { width: rect.width, height: rect.height } : null;
                        }}
                        view={zoomView}
                      />
                    </div>
                  ) : null}

                  {viewMode === "side-by-side" ? (
                    <div className="grid items-start gap-3 md:grid-cols-2" ref={zoomPaneRef}>
                      <PreviewPanel label="Before" onViewChange={setZoomView} preview={activeFrame.before} view={zoomView} />
                      <PreviewPanel
                        highlights={highlightsEnabled ? changeHighlights : []}
                        label="After"
                        onViewChange={setZoomView}
                        preview={activeFrame.after}
                        view={zoomView}
                      />
                    </div>
                  ) : viewMode === "overlay" ? (
                    <div ref={zoomPaneRef}>
                      <div data-zoom-pane="">
                        <ZoomPane className="h-[360px] rounded-control border border-transparent bg-surface-inset sm:h-[min(68vh,760px)]" onViewChange={setZoomView} view={zoomView}>
                          <div className="relative flex h-full w-full items-center justify-center p-4">
                            {activeFrame.before ? <PreviewImage alt={"Before: " + activeFrame.name} preview={activeFrame.before} className={fittedImageClass} /> : <p className="text-[12px] text-foreground-subtle">No earlier screen</p>}
                            {activeFrame.after ? <PreviewImage alt={"After: " + activeFrame.name} preview={activeFrame.after} className="pointer-events-none absolute inset-4 h-[calc(100%-32px)] w-[calc(100%-32px)] select-none" highlights={highlightsEnabled ? changeHighlights : undefined} style={{ opacity: overlayAmount / 100 }} /> : null}
                          </div>
                        </ZoomPane>
                      </div>
                      <label className="mt-3 flex items-center gap-3 text-[12px] text-foreground-muted">
                        <span>Before</span>
                        <input aria-label="After image opacity" className="min-w-24 flex-1 accent-foreground-muted" max="100" min="0" onChange={(event) => setOverlayAmount(Number(event.target.value))} type="range" value={overlayAmount} />
                        <span>After {overlayAmount}%</span>
                      </label>
                    </div>
                  ) : activeFrame.before && activeFrame.after ? (
                    <PixelDiffView key={activeFrame.before.imageUrl + activeFrame.after.imageUrl} before={activeFrame.before} after={activeFrame.after} />
                  ) : (
                    <p className="rounded-control bg-surface-muted p-4 text-[12px] text-foreground-muted">Pixel diff needs a screen image in both versions.</p>
                  )}

                  <details className="mt-4 rounded-control border border-border lg:hidden">
                    <summary className="cursor-pointer list-none px-3 py-3 text-[12px] font-medium text-foreground-muted">
                      Changes on this screen <span className="ml-1 font-mono text-foreground-subtle">{changesForFrame.length.toString().padStart(2, "0")}</span>
                    </summary>
                    {changesForFrame.length ? (
                      <RecordedChanges groups={changeGroupsForFrame} />
                    ) : <p className="px-3 pb-3 text-[12px] text-foreground-subtle">No structured changes were captured for this screen.</p>}
                  </details>
                </div>
              ) : (
                <p className="m-5 rounded-control bg-surface-muted p-4 text-[12px] text-foreground-muted">No matching screens were found in these versions.</p>
              )}
            </main>

            <aside aria-label="Comparison details" className="hidden min-h-0 flex-col overflow-y-auto border-l border-border bg-surface lg:flex">
              <div className="flex items-center justify-between border-b border-border px-4 py-3">
                <h3 className="text-[12px] font-semibold text-foreground-muted">Changes</h3>
                <span className="font-mono text-[11px] text-foreground-subtle">{changesForFrame.length.toString().padStart(2, "0")}</span>
              </div>
              {changesForFrame.length ? (
                <RecordedChanges groups={changeGroupsForFrame} />
              ) : <p className="p-4 text-[12px] text-foreground-subtle">No structured changes were captured for this screen.</p>}
            </aside>
          </div>
        ) : loading ? (
          <p aria-live="polite" className="m-auto p-6 text-[13px] text-foreground-muted">Calculating the version diff…</p>
        ) : error || selectionError ? null : null}
      </section>
    </div>
  );
}

function rawChangeValue(value: unknown) {
  if (value === undefined) return "Not present";
  if (value === null) return "Unavailable";
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}

function RecordedChanges({ groups }: { groups: ReturnType<typeof groupComparisonChanges> }) {
  return (
    <ul className="divide-y divide-border px-3 sm:px-4">
      {groups.map((group) => {
        const { visible, supplemental } = separateSupplementalChanges(group.changes);
        return (
          <li className="py-3" key={group.id}>
            <div className="flex items-baseline justify-between gap-2">
              <h4 className="min-w-0 truncate text-[12px] font-medium text-foreground" title={group.label}>{group.label}</h4>
              <span className="shrink-0 font-mono text-[10px] text-foreground-subtle">
                {visible.length ? `${visible.length} ${visible.length === 1 ? "change" : "changes"}` : ""}
                {visible.length && supplemental.length ? " · " : ""}
                {supplemental.length ? `${supplemental.length} capture fields` : ""}
              </span>
            </div>
            {visible.length ? (
              <ul className="mt-2 space-y-3">
                {visible.map((change, index) => (
                  <li className="border-l border-border-strong pl-2.5" key={change.path + index}>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-[9px] uppercase tracking-[0.08em] text-foreground-subtle">{comparisonCategoryLabel(change.category)}</span>
                      <span className="text-[11px] text-foreground-muted">{comparisonChangeLabel(change)}</span>
                    </div>
                    <div className="mt-1.5 grid grid-cols-[42px_minmax(0,1fr)] items-baseline gap-x-2 gap-y-1">
                      <span className="text-[10px] text-foreground-subtle">Before</span>
                      <p className="break-words font-mono text-[11px] leading-4 text-foreground-muted">{comparisonValueLabel(change, "before", formatComparisonValue)}</p>
                      <span className="text-[10px] text-foreground-subtle">After</span>
                      <p className="break-words font-mono text-[11px] leading-4 text-foreground">{comparisonValueLabel(change, "after", formatComparisonValue)}</p>
                    </div>
                    <details className="mt-1.5 text-[10px] text-foreground-subtle">
                      <summary className="w-fit cursor-pointer rounded-chip focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">Captured source details</summary>
                      <div className="mt-1.5 max-h-40 space-y-1 overflow-auto rounded-chip bg-surface-inset p-2">
                        <p className="break-all font-mono">Path: {change.path}</p>
                        {group.sourceNodeId ? <p className="break-all font-mono">Layer ID: {group.sourceNodeId}</p> : null}
                        {change.path !== "node" ? (
                          <>
                            <p className="break-all font-mono">Before: {rawChangeValue(change.before)}</p>
                            <p className="break-all font-mono">After: {rawChangeValue(change.after)}</p>
                          </>
                        ) : null}
                      </div>
                    </details>
                  </li>
                ))}
              </ul>
            ) : null}
            {supplemental.length ? (
              <details className="mt-2 text-[10px] text-foreground-subtle">
                <summary className="w-fit cursor-pointer rounded-chip focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">Show captured paint data ({supplemental.length})</summary>
                <ul className="mt-1.5 max-h-40 space-y-2 overflow-auto rounded-chip bg-surface-inset p-2">
                  {supplemental.map((change, index) => (
                    <li className="space-y-1" key={change.path + index}>
                      <p className="break-all font-mono">{change.path}</p>
                      <p className="break-all font-mono">Before: {rawChangeValue(change.before)}</p>
                      <p className="break-all font-mono">After: {rawChangeValue(change.after)}</p>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function VersionSelect({
  side,
  value,
  versions,
  onChange,
  disabled = false,
}: {
  side: "Before" | "After";
  value: string;
  versions: VersionOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <label className="grid min-w-0 gap-1.5 rounded-control border border-border bg-surface p-2.5 text-[12px] text-foreground-muted">
      <span>{side} version</span>
      <select
        aria-label={side + " version"}
        className="min-h-9 w-full min-w-0 rounded-control border border-border-strong bg-surface-raised px-2 text-[12px] text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        value={value}
      >
        {versions.map((version) => (
          <option key={version.id} value={version.id}>Version {version.versionLabel}</option>
        ))}
      </select>
    </label>
  );
}

function PreviewPanel({
  label,
  preview,
  highlights = [],
  view,
  onViewChange,
}: {
  label: string;
  preview: Preview;
  highlights?: ChangeHighlightRect[];
  view: ZoomView;
  onViewChange: (update: (view: ZoomView) => ZoomView) => void;
}) {
  const rasterSizeDiffers = preview !== null
    && preview.width !== null
    && preview.height !== null
    && (preview.width !== preview.sourceWidth || preview.height !== preview.sourceHeight);

  return (
    <section aria-label={label + " screen"} className="min-w-0">
      <div className="mb-2 flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <span className="shrink-0 pt-0.5 text-[12px] font-medium leading-4 text-foreground-muted">{label}</span>
        {preview ? (
          <span className="ml-auto flex min-w-0 flex-col items-end font-mono tabular-nums">
            <span className="text-[12px] leading-4 text-foreground-muted">{formatPrecisePixelValue(preview.sourceWidth)} × {formatPrecisePixelValue(preview.sourceHeight)} {preview.dimensionsSource === "design" ? "design px" : "image px"}</span>
            {preview.dimensionsSource === "design" && rasterSizeDiffers ? (
              <span className="text-[10px] leading-4 text-foreground-subtle">Raster {preview.width} × {preview.height} px</span>
            ) : null}
          </span>
        ) : null}
      </div>
      <div data-zoom-pane="">
        <ZoomPane className="h-[340px] rounded-control border border-transparent bg-surface-inset sm:h-[min(68vh,760px)]" onViewChange={onViewChange} view={view}>
          <div className="flex h-full w-full items-center justify-center p-3">
            {preview ? <PreviewImage alt={label + ": " + preview.name} preview={preview} className={fittedImageClass} highlights={highlights.length ? highlights : undefined} /> : <p className="text-[12px] text-foreground-subtle">No screen in this version</p>}
          </div>
        </ZoomPane>
      </div>
    </section>
  );
}

/**
 * Fills the pane's box and letterboxes the screen inside it with object-contain, so a tall portrait
 * screen shrinks to the pane's height instead of overflowing and being clipped.
 */
const fittedImageClass = "pointer-events-none h-full min-h-0 w-full min-w-0 select-none";

function PreviewImage({
  alt,
  preview,
  className,
  highlights,
  style,
}: {
  alt: string;
  preview: NonNullable<Preview>;
  className: string;
  highlights?: ChangeHighlightRect[];
  style?: CSSProperties;
}) {
  const wrapperPosition = className.split(" ").includes("absolute") ? "" : "relative ";
  const rasterWidth = preview.width ?? 1280;
  const rasterHeight = preview.height ?? 900;
  const canShowHighlights = Boolean(highlights?.length && preview.sourceWidth > 0 && preview.sourceHeight > 0);

  return (
    <div className={wrapperPosition + className}>
      <Image
        alt={alt}
        className="pointer-events-none block h-full w-full select-none object-contain"
        height={preview.height ?? 900}
        src={preview.imageUrl}
        style={style}
        unoptimized
        width={preview.width ?? 1280}
      />
      {canShowHighlights ? (
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full"
          preserveAspectRatio="xMidYMid meet"
          viewBox={`0 0 ${rasterWidth} ${rasterHeight}`}
        >
          {highlights?.map((rect, index) => {
            return (
              <rect
                fill="#e3a13a"
                fillOpacity="0.12"
                height={rect.height * rasterHeight / preview.sourceHeight}
                key={`${rect.x}:${rect.y}:${index}`}
                stroke="#e3a13a"
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
                width={rect.width * rasterWidth / preview.sourceWidth}
                x={rect.x * rasterWidth / preview.sourceWidth}
                y={rect.y * rasterHeight / preview.sourceHeight}
              />
            );
          })}
        </svg>
      ) : null}
    </div>
  );
}
