"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";
import type { ReactNode } from "react";
import { buildOverviewOverlayFromScreens, type CanvasNodeSummary } from "./canvas-node-summary";
import { useFrameNodeDetails } from "./useFrameNodeDetails";
import { useConfirm } from "@/src/components/ConfirmDialog";
import { CommentThread, type PendingCommentPoint } from "../comments/CommentThread";
import type { CommentIdentity, HandoffComment } from "../comments/CommentPin";
import { CanvasToolbar, ZoomControls } from "./CanvasToolbar";
import { CanvasViewport, type CanvasSearchHighlight, type CanvasViewportControls } from "./CanvasViewport";
import { InstallAppButton } from "@/src/components/shell/InstallAppButton";
import { BrandMark } from "@/src/components/shell/BrandMark";
import { AgentHandoffPanel } from "./AgentHandoffPanel";
import { ElementInspector } from "./ElementInspector";
import { LocalPreviewOverlay } from "./LocalPreviewPanel";
import { CommentMediaProvider } from "../comments/comment-media";
import { CanvasAnnotationsPanel, type CanvasAnnotationRecord } from "./CanvasAnnotationsPanel";
import { McpConnectionPanel } from "./McpConnectionPanel";
import { CanvasShortcuts } from "./CanvasShortcuts";
import { PublishChangesDialog } from "./PublishChangesDialog";
import { AddVersionButton } from "./AddVersionDialog";
import { ChangesIcon, CommentIcon, CompareIcon, CursorIcon, GridIcon, HandIcon, InspectIcon, KeyboardIcon, EyedropperIcon, AnnotateIcon, MeasureIcon, RulerIcon, FlowIcon, MoreIcon, InfoIcon, NoteIcon, OutlineIcon, PanelLeftIcon, PanelRightIcon, VersionIcon } from "./canvas-icons";
import { mergeMarqueeSelection } from "./canvas-marquee";
import { ScreenSelectionBar } from "./ScreenSelectionBar";
import { useCanvasMeasure } from "./useCanvasMeasure";
import { useCanvasGuides } from "./useCanvasGuides";
import { useCanvasFlows } from "./useCanvasFlows";
import { useMotionClips } from "./useMotionClips";
import { AssetBoxDock, AssetBoxProvider, screenAsset, type AssetBoxApi } from "./AssetBox";
import { CopyNotice, showCopyNotice } from "./CopyNotice";
import { copyScreensImage, renderPageArea, screenRect } from "./screen-image";
import { CanvasContextMenu, menuIcons, type ContextMenuItem } from "./CanvasContextMenu";
import { download } from "./InspectorExport";
import { useCanvasEyedropper } from "./useCanvasEyedropper";
import { useCanvasMarkup } from "./useCanvasMarkup";
import { firstName, presenceColor, useCanvasPresence } from "./useCanvasPresence";
import { PresenceAvatars } from "./PresenceAvatars";
import { MarkupBar } from "./MarkupBar";
import { stepOpenThread, visibleThreadIds, type CommentFilter } from "../comments/comment-filters";
import { authClient } from "@/src/client/auth-client";
import { ProjectInfoPanel } from "./ProjectInfoPanel";
import { showToast } from "@/src/components/shell/Toaster";
import type { ProjectTeamMember } from "@/src/server/services/project-access";
import { getMeasureUnit, measureUnits, setMeasureUnit } from "./measure-unit";
import { getPreferences, loadAccountPreferences, setPreference, usePreference } from "@/src/client/preferences";
import { hasVisibleLayoutGrids } from "./LayoutGridOverlay";
import { formatComparisonChangeCount } from "./compare-presentation";
import { formatCapturedAt } from "./captured-at";
import { filterChangedFrames } from "./changed-frame-filter";
import { overviewCanvasFrameId } from "./canvas-anchor";
import { focusCanvasScreenEvent, showScreenViewEvent } from "./MobileReview";
import { CanvasTour } from "./CanvasTour";
import { canvasTourEvent } from "./canvas-tour-state";
import {
  FrameNavigator,
  type CanvasFrameChangeStatus,
  type CanvasFrameOption,
  type FrameComparisonSummary,
} from "./FrameNavigator";
import type { VersionOption } from "./VersionCompare";
import { compareFromVersion, fixedInVersions } from "@/src/lib/compare-base";
import { cssTextForNode } from "./css-from-node";
import { screensInFlowOrder } from "./screen-flow-order";
import { prefetchScreenImages, screenPrefetchPlan } from "./screen-prefetch";
import type { RoleFeatureFlags } from "@/src/lib/role-features";
import { assignVersionSlugs } from "@/src/lib/route-slugs";
import type { SnapshotDiffChange } from "../../server/services/diff";

export type ReviewMetadata = {
  projectName: string;
  projectHref: string;
  handoffName: string;
  versionLabel: string;
  selectedVersionId: string;
  versionHrefPrefix: string;
  versions: VersionOption[];
  capturedAt: string;
  source: string;
  captureScope: string | null;
  sourceRevisionId: string | null;
  releaseNote: string | null;
  visualOnly: boolean;
  reviewHref: string | null;
  latestPublishedEndpoint: string | null;
  publishedVersionId: string | null;
  versionIsPublished: boolean;
  contentHash: string;
  canManageIntegrations: boolean;
  canManageSharing: boolean;
  canAnnotate: boolean;
  canComment: boolean;
  commentIdentity: CommentIdentity | null;
  canUseLocalPreview: boolean;
  /** Where this person's private drawings and notes are saved; absent keeps them on this device. */
  markupEndpoint?: string | null;
  /** Project team for the Info tab; null hides the tab (e.g. anonymous public review links). */
  team: ProjectTeamMember[] | null;
  /** Canvas features this viewer's role gets; owners choose them in Settings → Features by role. */
  features: RoleFeatureFlags;
};

export type ReviewDockPanels = Partial<Record<"version", ReactNode>> & {
  /** The add-version form, for owners and designers: opened from "Add version" in the toolbar. */
  addVersion?: ReactNode;
};

type HandoffCanvasProps = {
  frames: CanvasFrameOption[];
  commentsEndpoint: string;
  workspaceId: string;
  projectId: string;
  handoffId: string;
  frameStatuses: Record<string, CanvasFrameChangeStatus>;
  comparisonSummary: FrameComparisonSummary | null;
  /** Elements changed in this version (outlined when Changes is on). */
  changedNodeIds?: string[];
  /** Every change in this version, for the inspector's "Changed since" list. */
  versionChanges?: SnapshotDiffChange[];
  /** Arrived from a "N new" link: start with only the changed screens. */
  startChangedOnly?: boolean;
  canCompare: boolean;
  onCompareScreen: (frameId: string) => void;
  onOpenComparison: (frameId?: string) => void;
  /** Opens the list of changed screens with before/after renders. */
  onOpenChangesList?: () => void;
  comparisonOpen: boolean;
  metadata: ReviewMetadata;
  dockPanels: ReviewDockPanels;
  /** Offered when this person last looked at an older version than the one just before this one. */
  baselineChoice?: { sinceLastVisit: boolean; lastVisitLabel: string; previousLabel: string; onToggle: () => void } | null;
};

const searchResultLimit = 500;

type CommentPayload = { comments: HandoffComment[] };
type AnnotationPayload = { annotations: CanvasAnnotationRecord[] };
type SearchCategory = "All" | "Screens" | "Text" | "Colors" | "Elements";
type SearchResult = {
  frame: CanvasFrameOption;
  /** Null for a screen matched by its name. */
  node: CanvasNodeSummary | null;
  category: Exclude<SearchCategory, "All">;
  detail: string;
};

function summaryText(summary: FrameComparisonSummary | null) {
  if (!summary) return "";
  const parts = [];
  if (summary.changed) parts.push(summary.changed + " changed");
  const added = summary.added + summary.onlyInAfterCapture;
  const removed = summary.removed + summary.onlyInBeforeCapture;
  if (added) parts.push(added + " new");
  if (removed) parts.push(removed + " removed");
  if (summary.changeCount) parts.push(formatComparisonChangeCount(summary.changeCount, summary.visualChangeCount));
  return (parts.join(", ") || "No changes") + " since " + summary.earlierVersionLabel;
}

function subscribeToLocationHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  window.addEventListener("handofflocationchange", onChange);
  return () => {
    window.removeEventListener("hashchange", onChange);
    window.removeEventListener("handofflocationchange", onChange);
  };
}

const phoneQuery = "(max-width: 767px), (pointer: coarse) and (max-height: 500px)";

function subscribeToPhoneQuery(onChange: () => void) {
  const media = window.matchMedia(phoneQuery);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function getLocationHash() {
  return window.location.hash;
}

function getServerLocationHash() {
  return "";
}

const MOBILE_PANEL_FOCUSABLE_SELECTOR = "a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex='-1'])";

/** Canvas preferences (side panels, change highlights): saved with the person's preferences. */
type CanvasPreference = "screensPanel" | "detailsPanel" | "showChanges";

function readCanvasPreference(name: CanvasPreference) {
  return getPreferences()[`canvas.${name}`];
}

function writeCanvasPreference(name: CanvasPreference, value: boolean) {
  void setPreference(`canvas.${name}`, value);
}

function getFocusableElements(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLElement>(MOBILE_PANEL_FOCUSABLE_SELECTOR))
    .filter((element) => element.getClientRects().length > 0 && !element.closest("[hidden], [aria-hidden='true']"));
}

type CanvasToolName = "eyedropper" | "draw" | "measure" | "flow";

export function HandoffCanvas({
  frames: framesProp,
  commentsEndpoint,
  workspaceId,
  projectId,
  handoffId,
  frameStatuses,
  comparisonSummary,
  changedNodeIds = [],
  versionChanges = [],
  startChangedOnly = false,
  canCompare: canCompareProp,
  onCompareScreen,
  onOpenComparison,
  onOpenChangesList,
  comparisonOpen,
  baselineChoice = null,
  metadata,
  dockPanels,
}: HandoffCanvasProps) {
  // The server sends each element once (per screen); derive the overview's hit areas here.
  const frames = useMemo(() => framesProp.map((frame) => frame.kind === "overview" && frame.exact
    ? { ...frame, overlayNodes: buildOverviewOverlayFromScreens(framesProp.filter((candidate) => candidate.kind === "frame")) }
    : frame), [framesProp]);
  const sharingEndpoint = metadata.canManageSharing
    ? `/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/handoffs/${encodeURIComponent(handoffId)}`
    : null;
  const overviewFrame = frames.find((frame) => frame.kind === "overview") ?? frames[0];
  const latestVersion = metadata.versions[0];
  const canRemoveScreens = Boolean(sharingEndpoint) && !metadata.visualOnly && latestVersion?.id === metadata.selectedVersionId;
  const [removingScreen, setRemovingScreen] = useState(false);
  // Pending changes for the next version: screens marked for removal (Delete or Backspace on the
  // selected screens, the right-click menu, the list's Select mode, or the inspector). Kept on this device until published or discarded.
  const [removalSelecting, setRemovalSelecting] = useState(false);
  const [removalPicked, setRemovalPicked] = useState<Set<string>>(() => new Set());
  const [publishDialogOpen, setPublishDialogOpen] = useState(false);
  const draftKey = `asbir-draft-removals:${handoffId}:${metadata.versions[0]?.id ?? ""}`;
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(draftKey) ?? "[]");
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the draft lives in localStorage, only readable after mount.
      if (Array.isArray(saved) && saved.length) setRemovalPicked(new Set(saved.filter((id): id is string => typeof id === "string")));
    } catch {
      // No saved draft.
    }
  }, [draftKey]);
  const updateDraft = useCallback((next: Set<string>) => {
    setRemovalPicked(next);
    try {
      if (next.size) localStorage.setItem(draftKey, JSON.stringify([...next]));
      else localStorage.removeItem(draftKey);
    } catch {
      // Storage blocked: the draft lasts until the page reloads.
    }
  }, [draftKey]);
  const router = useRouter();
  const [versionSwitching, startVersionSwitch] = useTransition();
  const { confirm: confirmRemoval, dialog: removalDialog } = useConfirm();
  const screens = useMemo(() => frames.filter((frame) => frame.kind === "frame"), [frames]);
  const locationHash = useSyncExternalStore(subscribeToLocationHash, getLocationHash, getServerLocationHash);
  const linkValues = useMemo(() => new URLSearchParams(locationHash.slice(1)), [locationHash]);
  const linkedFrameId = linkValues.get("screen");
  const linkedNodeId = linkValues.get("element");
  const linkedCommentId = linkValues.get("comment");
  const linkedNode = useMemo(
    () => linkedNodeId ? screens.flatMap((frame) => frame.nodes).find((node) => node.sourceNodeId === linkedNodeId) ?? null : null,
    [linkedNodeId, screens],
  );
  const [localSelectedFrameId, setSelectedFrameId] = useState<string | null>(null);
  const [localSelectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [changedOnly, setChangedOnly] = useState(startChangedOnly);
  const [showChanges, setShowChanges] = useState(true);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // Centres and zooms the canvas to a screen; each request gets a new seq so repeats still apply.
  const [focusRequest, setFocusRequest] = useState<{ frameId: string; nodeId?: string; seq: number } | null>(null);
  const focusScreen = useCallback((frameId: string) => {
    setFocusRequest((current) => ({ frameId, seq: (current?.seq ?? 0) + 1 }));
  }, []);
  const [moreOpen, setMoreOpen] = useState(false);
  const [screenMenu, setScreenMenu] = useState<{ kind: "screen" | "section"; id: string; point: { x: number; y: number } } | null>(null);
  const closeScreenMenu = useCallback(() => setScreenMenu(null), []);
  // The phone screen view opens the canvas on the screen it was showing.
  useEffect(() => {
    const onFocusScreen = (event: Event) => {
      const frameId = (event as CustomEvent<string>).detail;
      if (typeof frameId !== "string") return;
      setSelectedFrameId(frameId);
      focusScreen(frameId);
    };
    window.addEventListener(focusCanvasScreenEvent, onFocusScreen);
    return () => window.removeEventListener(focusCanvasScreenEvent, onFocusScreen);
  }, [focusScreen]);
  // Phones (upright or sideways) hide desktop-only tools: local preview and AI tool setup.
  const isPhone = useSyncExternalStore(subscribeToPhoneQuery, () => window.matchMedia(phoneQuery).matches, () => false);
  const [panelMoreOpen, setPanelMoreOpen] = useState(false);
  const [comments, setComments] = useState<HandoffComment[]>([]);
  const [annotations, setAnnotations] = useState<CanvasAnnotationRecord[]>([]);
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);
  const [localSelectedCommentId, setSelectedCommentId] = useState<string | null>(null);
  const [showResolvedPins, setShowResolvedPins] = useState(false);
  const viewerId = authClient.useSession().data?.user.id ?? null;
  const [commentFilter, setCommentFilter] = useState<CommentFilter>("all");
  const threadFilter = useMemo(() => visibleThreadIds(comments, commentFilter, viewerId), [comments, commentFilter, viewerId]);
  const [panelMode, setPanelMode] = useState<"inspect" | "comments" | "annotations" | "version" | "info" | "agent" | "mcp">("inspect");
  const [localPreviewOpen, setLocalPreviewOpen] = useState(false);
  const closeLocalPreview = useCallback(() => setLocalPreviewOpen(false), []);
  const [canvasModeOverride, setCanvasModeOverride] = useState<"view" | "inspect" | "select" | null>(null);
  // Several screens picked at once (Shift-click in any tool, or the Select tool's box), for copying,
  // exporting, or marking for removal together.
  const [screenSelection, setScreenSelection] = useState<ReadonlySet<string>>(() => new Set());
  // Open by default so the server render already has the desktop layout (screen list included);
  // until the real viewport is known, the list stays hidden below the desktop breakpoint.
  const [statesOpen, setStatesOpen] = useState(true);
  // The details panel on the right. Only used at desktop widths; below them it is a sheet
  // opened with mobilePanelOpenOverride.
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [layoutReady, setLayoutReady] = useState(false);
  const [mobilePanelOpenOverride, setMobilePanelOpenOverride] = useState<boolean | null>(null);
  const [isMobile, setIsMobile] = useState(false);
  // Roles without element inspection (Settings → Features by role) stay in View: a click selects the whole screen.
  const features = metadata.features;
  const canCompare = canCompareProp && features.versionCompare;
  // Holding Alt in View (pan) inspects until it is let go, so you can point at an element (and
  // Alt's distance guides still show) without leaving View.
  const [altPeek, setAltPeek] = useState(false);
  const chosenCanvasMode = canvasModeOverride ?? (linkedNode ? "inspect" : "view");
  const requestedCanvasMode = altPeek && chosenCanvasMode === "view" ? "inspect" : chosenCanvasMode;
  const panModeRef = useRef(false);
  panModeRef.current = chosenCanvasMode === "view";
  const canvasMode = requestedCanvasMode === "inspect" && !features.elementInspection ? "view" : requestedCanvasMode;
  const mobilePanelOpen = mobilePanelOpenOverride ?? (isMobile && Boolean(linkedNode));
  const [commentMode, setCommentMode] = useState(false);
  const [commentThreadOpen, setCommentThreadOpen] = useState(false);
  const [annotationMode, setAnnotationMode] = useState(false);
  const [pendingPoint, setPendingPoint] = useState<PendingCommentPoint | null>(null);
  const [pendingAnnotationPoint, setPendingAnnotationPoint] = useState<PendingCommentPoint | null>(null);
  const [commentError, setCommentError] = useState<string | null>(null);
  const [annotationError, setAnnotationError] = useState<string | null>(null);
  const [outlinesVisible, setOutlinesVisible] = useState(false);
  const [layoutGridsVisible, setLayoutGridsVisible] = useState(false);
  const [viewportControls, setViewportControls] = useState<CanvasViewportControls | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchCategory, setSearchCategory] = useState<SearchCategory>("All");
  const [activeSearchIndex, setActiveSearchIndex] = useState(-1);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const screenPanelRef = useRef<HTMLDivElement | null>(null);
  const detailsPanelRef = useRef<HTMLElement | null>(null);
  const mobilePanelOpenerRef = useRef<HTMLElement | null>(null);
  const activeMobilePanelRef = useRef<HTMLElement | null>(null);
  const mobilePanelWasOpenRef = useRef(false);
  const [highlightedNodeIds, setHighlightedNodeIds] = useState<string[]>([]);
  // Shift+click a second layer to compare it with the selected one.
  const [compareNodeId, setCompareNodeId] = useState<string | null>(null);
  const [latestPublished, setLatestPublished] = useState<{ versionId: string; versionLabel: string } | null>(null);
  // Only point at the published version when it is newer than the one open (versions are newest
  // first; one missing from the list was published after this page loaded, so it is newer too).
  const publishedIndex = latestPublished ? metadata.versions.findIndex((version) => version.id === latestPublished.versionId) : -1;
  const openIndex = metadata.versions.findIndex((version) => version.id === metadata.selectedVersionId);
  const newerPublished = latestPublished && latestPublished.versionId !== metadata.selectedVersionId
    && (publishedIndex === -1 || openIndex === -1 || publishedIndex < openIndex) ? latestPublished : null;

  const closeSearchPanel = useCallback(() => {
    setSearchOpen(false);
    window.requestAnimationFrame(() => document.getElementById("canvas-search-screens-trigger")?.focus());
  }, []);

  useEffect(() => {
    if (!metadata.latestPublishedEndpoint) return;
    let active = true;
    const refresh = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const response = await fetch(metadata.latestPublishedEndpoint!, { cache: "no-store" });
        if (!response.ok) return;
        const payload = await response.json() as { versionId?: string; versionLabel?: string };
        if (active && payload.versionId && payload.versionLabel) {
          setLatestPublished({ versionId: payload.versionId, versionLabel: payload.versionLabel });
        }
      } catch {
        // Keep the last successful published-version status when the network is unavailable.
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 20_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [metadata.latestPublishedEndpoint]);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 1023px)");
    const updateLayout = () => {
      setIsMobile(media.matches);
      // Desktop remembers which side panels were hidden; on small screens both start closed.
      setStatesOpen(!media.matches && readCanvasPreference("screensPanel"));
      setDetailsOpen(readCanvasPreference("detailsPanel"));
      setShowChanges(readCanvasPreference("showChanges"));
      setMobilePanelOpenOverride(null);
      setLayoutReady(true);
    };
    updateLayout();
    media.addEventListener("change", updateLayout);
    return () => media.removeEventListener("change", updateLayout);
  }, []);

  useEffect(() => {
    if (!layoutReady || isMobile) return;
    writeCanvasPreference("screensPanel", statesOpen);
    writeCanvasPreference("detailsPanel", detailsOpen);
  }, [detailsOpen, isMobile, layoutReady, statesOpen]);

  useEffect(() => {
    if (layoutReady) writeCanvasPreference("showChanges", showChanges);
  }, [layoutReady, showChanges]);

  // The account's preferences arrive after the first paint on a new browser (and change from another
  // tab or the Preferences page): follow them. Toggling here writes them, so both stay in step.
  const preferredScreensPanel = usePreference("canvas.screensPanel");
  const preferredDetailsPanel = usePreference("canvas.detailsPanel");
  const preferredShowChanges = usePreference("canvas.showChanges");
  useEffect(() => {
    if (!layoutReady || isMobile) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- mirrors the saved preference, which lives outside React.
    setStatesOpen(preferredScreensPanel);
    setDetailsOpen(preferredDetailsPanel);
  }, [isMobile, layoutReady, preferredDetailsPanel, preferredScreensPanel]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- mirrors the saved preference, which lives outside React.
    if (layoutReady) setShowChanges(preferredShowChanges);
  }, [layoutReady, preferredShowChanges]);
  useEffect(() => {
    void loadAccountPreferences();
  }, []);

  // Switching panels from the toolbar or a menu (comments, AI tools) brings a hidden details panel back.
  const previousPanelModeRef = useRef(panelMode);
  useEffect(() => {
    if (previousPanelModeRef.current === panelMode) return;
    previousPanelModeRef.current = panelMode;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reacts to panel switches made in many handlers.
    if (!isMobile) setDetailsOpen(true);
  }, [isMobile, panelMode]);

  // The right panel reopens on the tab used last (in this browser). Agent and MCP aren't restored:
  // they depend on the version and are opened on purpose.
  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem("asbir.canvas.panelTab");
    } catch {
      // Storage blocked: start on Inspect.
    }
    if (saved === "comments" || saved === "annotations" || saved === "version" || saved === "info") {
      // Restoring isn't a switch, so it shouldn't reopen a details panel the user hid.
      previousPanelModeRef.current = saved;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is only readable after mount.
      setPanelMode(saved);
    }
  }, []);
  useEffect(() => {
    if (panelMode === "agent" || panelMode === "mcp") return;
    try {
      localStorage.setItem("asbir.canvas.panelTab", panelMode);
    } catch {
      // Storage blocked: the tab isn't remembered.
    }
  }, [panelMode]);

  const toggleScreensPanel = useCallback(() => {
    setSearchOpen(false);
    setStatesOpen((current) => !current);
    if (isMobile) setMobilePanelOpenOverride(false);
  }, [isMobile]);

  const toggleDetailsPanel = useCallback(() => {
    if (isMobile) {
      setStatesOpen(false);
      setSearchOpen(false);
      setMobilePanelOpenOverride((current) => !(current ?? Boolean(linkedNode)));
      return;
    }
    setDetailsOpen((current) => !current);
  }, [isMobile, linkedNode]);

  useEffect(() => {
    if (!isMobile) return;
    const panel = statesOpen ? screenPanelRef.current : mobilePanelOpen ? detailsPanelRef.current : null;
    if (!panel) {
      if (mobilePanelWasOpenRef.current) {
        const opener = mobilePanelOpenerRef.current;
        window.requestAnimationFrame(() => {
          if (opener?.isConnected) opener.focus();
          else document.getElementById("canvas-mobile-screens-toggle")?.focus();
        });
      }
      mobilePanelWasOpenRef.current = false;
      activeMobilePanelRef.current = null;
      mobilePanelOpenerRef.current = null;
      return;
    }
    const activePanel = panel;

    if (!mobilePanelWasOpenRef.current) {
      const activeElement = document.activeElement;
      mobilePanelOpenerRef.current = activeElement instanceof HTMLElement && activeElement !== document.body ? activeElement : null;
      mobilePanelWasOpenRef.current = true;
    }
    if (activeMobilePanelRef.current !== activePanel) {
      activeMobilePanelRef.current = activePanel;
      window.requestAnimationFrame(() => {
        const initialTarget = searchOpen
          ? activePanel.querySelector<HTMLElement>("#handoff-search-input")
          : getFocusableElements(activePanel)[0];
        (initialTarget ?? activePanel).focus();
      });
    }

    function containMobilePanelFocus(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (searchOpen) {
          closeSearchPanel();
          return;
        }
        if (commentMode || annotationMode) {
          setCommentMode(false);
          setAnnotationMode(false);
          setPendingPoint(null);
          setPendingAnnotationPoint(null);
          return;
        }
        setStatesOpen(false);
        setSearchOpen(false);
        setMobilePanelOpenOverride(false);
        return;
      }
      // The screens drawer is modal; the details panel isn't, so the canvas beside it stays usable.
      if (event.key !== "Tab" || !statesOpen) return;

      const focusable = getFocusableElements(activePanel);
      if (!focusable.length) {
        event.preventDefault();
        activePanel.focus();
        return;
      }
      const activeIndex = focusable.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey && (activeIndex <= 0 || !activePanel.contains(document.activeElement))) {
        event.preventDefault();
        focusable[focusable.length - 1].focus();
      } else if (!event.shiftKey && (activeIndex < 0 || activeIndex === focusable.length - 1 || !activePanel.contains(document.activeElement))) {
        event.preventDefault();
        focusable[0].focus();
      }
    }

    document.addEventListener("keydown", containMobilePanelFocus);
    return () => document.removeEventListener("keydown", containMobilePanelFocus);
  }, [annotationMode, closeSearchPanel, commentMode, isMobile, mobilePanelOpen, searchOpen, statesOpen]);

  const requestedSelectedFrameId = localSelectedFrameId ??
    (linkedFrameId === overviewCanvasFrameId || screens.some((frame) => frame.id === linkedFrameId)
      ? linkedFrameId
      : linkedNode?.sourceFrameId ?? null);
  const overviewSelected = requestedSelectedFrameId === overviewCanvasFrameId;
  const changedOnlyActive = changedOnly && Boolean(comparisonSummary);
  const canvasScreens = useMemo(
    () => filterChangedFrames(screens, changedOnlyActive, frameStatuses, Boolean(comparisonSummary)),
    [screens, changedOnlyActive, frameStatuses, comparisonSummary],
  );
  const selectedFrameId = overviewSelected
    ? overviewCanvasFrameId
    : changedOnlyActive && !canvasScreens.some((frame) => frame.id === requestedSelectedFrameId)
    ? canvasScreens[0]?.id ?? null
    : requestedSelectedFrameId;
  // Without element inspection nothing below a screen is ever selected (search, links and comments still find the screen).
  const requestedSelectedNodeId = features.elementInspection ? localSelectedNodeId ?? linkedNode?.sourceNodeId ?? null : null;
  const selectedCommentId = localSelectedCommentId ?? linkedCommentId;
  const annotationsEndpoint = commentsEndpoint.replace(/\/comments$/, "/annotations");
  const selectedFrame = screens.find((frame) => frame.id === selectedFrameId) ?? null;
  // Once the canvas has settled, quietly download every screen (small copies, then full quality)
  // so it stays complete and sharp when the connection slows down. Starts over for another version.
  const prefetchFirstId = useRef(selectedFrameId);
  const prefetchUrls = useMemo(() => {
    const images = overviewFrame?.kind === "overview" ? [overviewFrame, ...screens] : screens;
    return screenPrefetchPlan(images, prefetchFirstId.current ? [prefetchFirstId.current] : []);
  }, [overviewFrame, screens]);
  // Keyed on the addresses themselves, so a re-render with the same screens never restarts it.
  const prefetchKey = prefetchUrls.join("\n");
  useEffect(() => {
    if (!prefetchKey) return;
    const controller = new AbortController();
    const start = window.setTimeout(() => void prefetchScreenImages(prefetchKey.split("\n"), { signal: controller.signal }), 2500);
    return () => {
      window.clearTimeout(start);
      controller.abort();
    };
  }, [prefetchKey]);
  // Picked screens still on the canvas, in page order (the order they export in).
  const selectedScreens = screenSelection.size ? canvasScreens.filter((frame) => screenSelection.has(frame.id)) : [];
  // Tools that take the pointer over from pan and select: the eyedropper (E), Draw (P), Measure (R) and Flow (F).
  const [canvasTool, setCanvasTool] = useState<CanvasToolName | null>(null);
  const eyedropper = useCanvasEyedropper(canvasScreens, canvasTool === "eyedropper");
  const measure = useCanvasMeasure(canvasScreens, canvasTool === "measure");
  const [rulersVisible, setRulersVisible] = useState(false);
  const guides = useCanvasGuides(handoffId, rulersVisible);
  const handoffBase = `/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/handoffs/${encodeURIComponent(handoffId)}`;
  const [flowsVisible, setFlowsVisible] = useState(true);
  const flows = useCanvasFlows({
    endpoint: `${handoffBase}/flows`,
    screens: canvasScreens,
    active: canvasTool === "flow",
    visible: flowsVisible,
    canEdit: metadata.canAnnotate,
  });
  const motion = useMotionClips({ handoffBase, versionId: metadata.selectedVersionId, screens: canvasScreens, selectedFrameId, canEdit: metadata.canAnnotate });
  const assetBoxRef = useRef<AssetBoxApi | null>(null);
  const markup = useCanvasMarkup({
    handoffId,
    versionId: metadata.selectedVersionId,
    endpoint: metadata.markupEndpoint ?? null,
    screens,
    active: canvasTool === "draw",
  });
  // Follow: whose view this canvas copies, if anyone's. Any pan or zoom of your own stops it.
  const [followingUserId, setFollowingUserId] = useState<string | null>(null);
  const viewportControlsRef = useRef(viewportControls);
  useEffect(() => {
    viewportControlsRef.current = viewportControls;
  });
  const getPageView = useCallback(() => viewportControlsRef.current?.getPageView() ?? null, []);
  const presenceFollow = useMemo(() => ({ getView: getPageView, following: followingUserId }), [followingUserId, getPageView]);
  const presence = useCanvasPresence(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/handoffs/${encodeURIComponent(handoffId)}/presence`,
    metadata.selectedVersionId,
    screens,
    selectedFrame?.id ?? null,
    presenceFollow,
  );
  const followedViewer = followingUserId ? presence.viewers.find((viewer) => viewer.userId === followingUserId) ?? null : null;
  const stopFollowing = useCallback(() => setFollowingUserId(null), []);
  // Stop when they leave or go to another version.
  const followedGone = Boolean(followingUserId) && (!followedViewer || followedViewer.versionId !== metadata.selectedVersionId);
  if (followedGone) setFollowingUserId(null);
  // Older clients send no view; then following just waits until they do.
  const followedView = followedViewer?.view ?? null;
  const followedViewKey = followedView ? `${followedView.x},${followedView.y},${followedView.width},${followedView.height}` : null;
  const viewportReady = viewportControls !== null;
  useEffect(() => {
    if (!followingUserId || !followedView || !viewportReady) return;
    viewportControlsRef.current?.showPageRect(followedView);
    // Only a change in their view (or a newly ready viewport) moves yours.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [followingUserId, followedViewKey, viewportReady]);
  useEffect(() => {
    if (!followingUserId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFollowingUserId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [followingUserId]);
  const followViewer = useCallback((userId: string) => {
    setFollowingUserId((current) => (current === userId ? null : userId));
  }, []);
  const overviewOrigin = useMemo(() => ({ sourceX: overviewFrame.sourceX, sourceY: overviewFrame.sourceY }), [overviewFrame.sourceX, overviewFrame.sourceY]);
  const presenceScreenNames = useMemo(() => Object.fromEntries(screens.map((screen) => [screen.id, screen.name])), [screens]);
  const versionSlugs = useMemo(() => assignVersionSlugs(metadata.versions), [metadata.versions]);
  const versionHref = (versionId: string) => `${metadata.versionHrefPrefix}?v=${encodeURIComponent(versionSlugs.get(versionId) ?? versionId)}`;
  const presenceVersionLabels = useMemo(() => Object.fromEntries(metadata.versions.map((version) => [version.id, version.versionLabel])), [metadata.versions]);
  // Version picker: versions a "fixes a mistake" capture skipped are listed indented under the newest fix.
  const versionPickerEntries = useMemo(() => {
    const fixedBy = fixedInVersions(metadata.versions);
    const entries: Array<{ version: VersionOption; fixedIn: VersionOption | null; index: number }> = [];
    metadata.versions.forEach((version, index) => {
      if (fixedBy.has(version.id)) return;
      entries.push({ version, fixedIn: null, index });
      metadata.versions.forEach((skipped, skippedIndex) => {
        if (fixedBy.get(skipped.id)?.id === version.id) entries.push({ version: skipped, fixedIn: version, index: skippedIndex });
      });
    });
    return entries;
  }, [metadata.versions]);
  const compareTargetLabel = useMemo(() => {
    const target = compareFromVersion(metadata.versions, metadata.selectedVersionId);
    return target ? `version ${target.versionLabel.split(" · ")[0]}` : "the previous version";
  }, [metadata.selectedVersionId, metadata.versions]);
  const { overlay: markupOverlay } = markup;
  const { overlay: eyedropperOverlay } = eyedropper;
  const { overlay: presenceOverlay } = presence;
  const { overlay: measureOverlay } = measure;
  const { overlay: flowsOverlay } = flows;
  const { overlay: motionOverlay } = motion;
  const layerOverlay = useCallback((view: Parameters<typeof markupOverlay>[0]) => (
    <>{flowsOverlay(view)}{motionOverlay(view)}{markupOverlay(view)}{measureOverlay(view)}{eyedropperOverlay(view)}{presenceOverlay(view)}</>
  ), [eyedropperOverlay, flowsOverlay, markupOverlay, measureOverlay, motionOverlay, presenceOverlay]);
  const markupUndoRef = useRef(markup.undo);
  useEffect(() => {
    markupUndoRef.current = markup.undo;
  });
  function chooseCanvasTool(tool: CanvasToolName) {
    setCommentMode(false);
    setAnnotationMode(false);
    setPendingPoint(null);
    setCanvasTool((current) => current === tool ? null : tool);
  }
  const visualFrame = overviewFrame?.exact || overviewSelected
    ? overviewFrame
    : changedOnlyActive
      ? canvasScreens.find((frame) => frame.id === selectedFrameId) ?? canvasScreens[0] ?? overviewFrame
      : selectedFrame ?? overviewFrame;
  const hasLayoutGrids = useMemo(() => hasVisibleLayoutGrids(
    visualFrame?.kind === "overview" && visualFrame.exact ? canvasScreens : visualFrame ? [visualFrame] : [],
  ), [canvasScreens, visualFrame]);
  const requestedSelectedNode = useMemo<CanvasNodeSummary | null>(() => {
    if (!requestedSelectedNodeId) return null;
    return screens.flatMap((frame) => frame.nodes).find((node) => node.sourceNodeId === requestedSelectedNodeId) ?? null;
  }, [screens, requestedSelectedNodeId]);
  const selectedNode = changedOnlyActive && requestedSelectedNode &&
    !canvasScreens.some((frame) => frame.id === requestedSelectedNode.sourceFrameId)
    ? null
    : requestedSelectedNode;
  const selectedNodeId = selectedNode?.sourceNodeId ?? (changedOnlyActive ? null : requestedSelectedNodeId);

  // The canvas renders from element summaries; full details load per screen on demand.
  const frameNodesEndpoint = useCallback(
    (frameId: string) => commentsEndpoint.replace(/\/comments$/, `/frames/${encodeURIComponent(frameId)}/nodes`),
    [commentsEndpoint],
  );
  const frameDetails = useFrameNodeDetails(frameNodesEndpoint);
  const { ensure: ensureFrameNodes } = frameDetails;
  useEffect(() => {
    if (selectedNode) ensureFrameNodes(selectedNode.sourceFrameId);
  }, [ensureFrameNodes, selectedNode]);
  const selectedFrameNodes = selectedNode ? frameDetails.nodesFor(selectedNode.sourceFrameId) : null;
  const detailedSelectedNode = selectedNode
    ? selectedFrameNodes?.find((node) => node.sourceNodeId === selectedNode.sourceNodeId) ?? null
    : null;
  const compareNodeSummary = compareNodeId ? screens.flatMap((frame) => frame.nodes).find((node) => node.sourceNodeId === compareNodeId) ?? null : null;
  const detailedCompareNode = compareNodeSummary && compareNodeSummary.sourceNodeId !== selectedNode?.sourceNodeId
    ? frameDetails.nodesFor(compareNodeSummary.sourceFrameId)?.find((node) => node.sourceNodeId === compareNodeSummary.sourceNodeId) ?? null
    : null;
  useEffect(() => {
    if (compareNodeSummary) ensureFrameNodes(compareNodeSummary.sourceFrameId);
  }, [compareNodeSummary, ensureFrameNodes]);
  const selectedNodeChanges = useMemo(
    () => selectedNode ? versionChanges.filter((change) => change.sourceNodeId === selectedNode.sourceNodeId) : [],
    [selectedNode, versionChanges],
  );

  const commentCount = comments.filter((comment) => comment.parentCommentId === null).length;
  const openCommentCount = comments.filter((comment) => comment.parentCommentId === null && !comment.resolvedAt).length;

  const searchResults = useMemo<SearchResult[]>(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return [];
    const results: SearchResult[] = [];
    if (searchCategory === "All" || searchCategory === "Screens") {
      for (const frame of screens) {
        if (frame.name.toLowerCase().includes(query)) results.push({ frame, node: null, category: "Screens", detail: "Screen" });
      }
    }
    if (searchCategory === "Screens") return results.slice(0, searchResultLimit);
    for (const frame of screens) {
      for (const node of frame.nodes) {
        const textValue = [node.name, node.typography?.content ?? ""].join(" ");
        const colorValue = [...node.fills, ...node.strokes].map((paint) => paint.color ?? "").concat(node.tokens.map((token) => token.name + " " + JSON.stringify(token.value))).join(" ");
        const elementValue = [node.name, node.type, node.sourceNodeId].join(" ");
        const candidates: Array<{ category: Exclude<SearchCategory, "All" | "Screens">; value: string; detail: string }> = [
          { category: "Text", value: textValue, detail: node.typography?.content || node.name },
          { category: "Colors", value: colorValue, detail: colorValue || "No captured color" },
          { category: "Elements", value: elementValue, detail: node.name + " · " + node.type },
        ];
        const match = candidates.find((candidate) =>
          (searchCategory === "All" || searchCategory === candidate.category) && candidate.value.toLowerCase().includes(query),
        );
        if (match) results.push({ frame, node, category: match.category, detail: match.detail });
      }
    }
    return results.slice(0, searchResultLimit);
  }, [screens, searchCategory, searchQuery]);
  const searchHighlight = useMemo<CanvasSearchHighlight | null>(() => {
    if (!searchOpen || !searchResults.length) return null;
    const active = searchResults[activeSearchIndex];
    return {
      nodeIds: searchResults.flatMap((result) => result.node ? [result.node.sourceNodeId] : []),
      frameIds: searchResults.flatMap((result) => result.node ? [] : [result.frame.id]),
      activeId: active ? active.node?.sourceNodeId ?? active.frame.id : null,
    };
  }, [activeSearchIndex, searchOpen, searchResults]);

  const refreshComments = useCallback(async () => {
    const response = await fetch(commentsEndpoint, { cache: "no-store" });
    const payload = await response.json() as CommentPayload | { error?: string };
    if (!response.ok || !("comments" in payload)) {
      throw new Error("error" in payload ? payload.error ?? "Could not load comments." : "Could not load comments.");
    }
    setComments(payload.comments);
  }, [commentsEndpoint]);

  const refreshAnnotations = useCallback(async () => {
    const response = await fetch(annotationsEndpoint, { cache: "no-store" });
    const payload = await response.json().catch(() => ({})) as AnnotationPayload | { error?: string };
    if (!response.ok || !("annotations" in payload)) {
      throw new Error("error" in payload ? payload.error ?? "Could not load canvas notes." : "Could not load canvas notes.");
    }
    setAnnotations(payload.annotations);
  }, [annotationsEndpoint]);

  useEffect(() => {
    const controller = new AbortController();
    fetch(commentsEndpoint, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({})) as CommentPayload | { error?: string };
        if (!response.ok || !("comments" in payload)) {
          throw new Error("error" in payload ? payload.error ?? "Could not load comments." : "Could not load comments.");
        }
        setComments(payload.comments);
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setCommentError(cause instanceof Error ? cause.message : "Could not load comments.");
      });
    return () => controller.abort();
  }, [commentsEndpoint]);

  useEffect(() => {
    const controller = new AbortController();
    // A failed request can come back with an empty or HTML body (a timeout, or mid-deploy), so the body
    // is read leniently and the load is tried once more before showing an error.
    const load = async (attempt: number): Promise<void> => {
      const response = await fetch(annotationsEndpoint, { cache: "no-store", signal: controller.signal });
      const payload = await response.json().catch(() => ({})) as AnnotationPayload | { error?: string };
      if (response.ok && "annotations" in payload) {
        setAnnotations(payload.annotations);
        setAnnotationError(null);
        return;
      }
      if (attempt === 0 && response.status >= 500) {
        await new Promise((resolve) => window.setTimeout(resolve, 1500));
        return load(1);
      }
      throw new Error(("error" in payload && payload.error) || "Couldn’t load canvas notes. Reload to try again.");
    };
    load(0).catch((cause: unknown) => {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      setAnnotationError(cause instanceof Error ? cause.message : "Couldn’t load canvas notes. Reload to try again.");
    });
    return () => controller.abort();
  }, [annotationsEndpoint]);

  const updateLinkState = useCallback((frameId: string | null, nodeId: string | null, commentId?: string | null) => {
    const url = new URL(window.location.href);
    const hash = new URLSearchParams();
    if (frameId) hash.set("screen", frameId);
    if (nodeId) hash.set("element", nodeId);
    if (commentId) hash.set("comment", commentId);
    url.hash = hash.toString();
    window.history.replaceState(null, "", url.toString());
    window.dispatchEvent(new Event("handofflocationchange"));
  }, []);

  // Selects a match and zooms to it; the search, its query and the other matches stay as they are.
  const previewSearchResult = useCallback((result: SearchResult) => {
    const nodeId = result.node?.sourceNodeId ?? null;
    setSelectedFrameId(result.frame.id);
    setSelectedNodeId(nodeId);
    setSelectedCommentId(null);
    setPanelMode("inspect");
    setCanvasModeOverride("inspect");
    setHighlightedNodeIds([]);
    setFocusRequest((current) => ({ frameId: result.frame.id, nodeId: nodeId ?? undefined, seq: (current?.seq ?? 0) + 1 }));
    updateLinkState(result.frame.id, nodeId);
  }, [updateLinkState]);
  // Steps to the next (or previous) match, wrapping around, like Figma's find.
  const stepSearchResult = useCallback((direction: 1 | -1) => {
    if (!searchResults.length) return;
    const count = searchResults.length;
    const nextIndex = activeSearchIndex < 0
      ? (direction === 1 ? 0 : count - 1)
      : (activeSearchIndex + direction + count) % count;
    setActiveSearchIndex(nextIndex);
    previewSearchResult(searchResults[nextIndex]);
  }, [activeSearchIndex, previewSearchResult, searchResults]);

  const selectSearchResult = useCallback((result: SearchResult) => {
    previewSearchResult(result);
    setSearchOpen(false);
    if (isMobile) {
      setStatesOpen(false);
      setMobilePanelOpenOverride(true);
    }
  }, [isMobile, previewSearchResult]);

  // Opens search on a colour and lights up every layer that uses it.
  const findColor = useCallback((color: string) => {
    const needle = color.toLowerCase();
    setSearchQuery(color);
    setSearchCategory("Colors");
    setActiveSearchIndex(-1);
    setSearchOpen(true);
    setStatesOpen(true);
    setMobilePanelOpenOverride(false);
    const matches = screens.flatMap((frame) => frame.nodes)
      .filter((node) => [...node.fills, ...node.strokes].some((paint) => paint.color?.toLowerCase() === needle))
      .map((node) => node.sourceNodeId);
    setHighlightedNodeIds(matches);
    showToast(`${matches.length} ${matches.length === 1 ? "layer uses" : "layers use"} ${color}`);
  }, [screens]);

  const copySearchHighlights = useCallback(() => {
    setHighlightedNodeIds(searchResults.flatMap((result) => result.node ? [result.node.sourceNodeId] : []));
    if (searchResults[0]) {
      setActiveSearchIndex(0);
      previewSearchResult(searchResults[0]);
    }
  }, [previewSearchResult, searchResults]);

  useEffect(() => {
    if (!searchOpen || activeSearchIndex < 0) return;
    document.getElementById(`handoff-search-result-${activeSearchIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [activeSearchIndex, searchOpen]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const editing = target?.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName ?? "");
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        setSearchOpen(true);
        setStatesOpen(true);
        setMobilePanelOpenOverride(false);
        searchInputRef.current?.focus();
        return;
      }
      // ⌘+ / ⌘− / ⌘0 (Ctrl on Windows) zoom the canvas instead of the browser page. Matched by key
      // position too, so it works on layouts where "=" or "-" sit elsewhere.
      if ((event.metaKey || event.ctrlKey) && !event.altKey) {
        const zoomIn = event.key === "=" || event.key === "+" || event.code === "Equal" || event.code === "NumpadAdd";
        const zoomOut = event.key === "-" || event.key === "_" || event.code === "Minus" || event.code === "NumpadSubtract";
        const fit = event.key === "0" || event.code === "Digit0" || event.code === "Numpad0";
        if (zoomIn || zoomOut || fit) {
          event.preventDefault();
          if (zoomIn) viewportControls?.zoomIn();
          else if (zoomOut) viewportControls?.zoomOut();
          else viewportControls?.fitToFrame();
          return;
        }
      }
      if (searchOpen) {
        if (event.key === "Escape") {
          event.preventDefault();
          closeSearchPanel();
          return;
        }
        // ↓ / Enter go to the next match and ↑ / Shift+Enter to the previous one, keeping the search open.
        // Arrows also work with focus on the canvas; Enter only from the box, so it still presses focused buttons.
        const inSearchBox = target?.id === "handoff-search-input";
        if ((inSearchBox || !editing) && searchResults.length && !event.metaKey && !event.ctrlKey && !event.altKey) {
          const enter = inSearchBox && event.key === "Enter";
          const forward = event.key === "ArrowDown" || (enter && !event.shiftKey);
          const backward = event.key === "ArrowUp" || (enter && event.shiftKey);
          if (forward || backward) {
            event.preventDefault();
            stepSearchResult(forward ? 1 : -1);
            return;
          }
        }
      }
      if (event.key === "Escape" && target instanceof Element && target.closest("[data-comment-popover]")) {
        event.preventDefault();
        setPendingPoint(null);
        setCommentThreadOpen(false);
        return;
      }
      if (editing) return;
      if ((event.key === "Delete" || event.key === "Backspace") && !event.metaKey && !event.ctrlKey && !event.altKey) {
        if (removeSelectedRef.current()) event.preventDefault();
        return;
      }
      // ⌘A / Ctrl+A with the Select tool picks every screen on the canvas.
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "a" && canvasMode === "select") {
        event.preventDefault();
        setScreenSelection(new Set(canvasScreens.map((frame) => frame.id)));
        return;
      }
      // ⌘Z in Draw removes the last stroke.
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "z" && canvasToolRef.current === "draw") {
        event.preventDefault();
        markupUndoRef.current();
        return;
      }
      const modified = event.metaKey || event.ctrlKey || event.altKey;
      if (!modified && !event.shiftKey && (event.key.toLowerCase() === "e" || event.key.toLowerCase() === "p" || event.key.toLowerCase() === "r")) {
        event.preventDefault();
        chooseCanvasToolRef.current(({ e: "eyedropper", p: "draw", r: "measure" } as const)[event.key.toLowerCase() as "e" | "p" | "r"]);
        return;
      }
      // Shift+R shows or hides the rulers.
      if (!modified && event.shiftKey && event.key.toLowerCase() === "r") {
        event.preventDefault();
        setRulersVisible((current) => !current);
        return;
      }
      // F draws flow arrows between screens (designers); B opens the asset box.
      if (!modified && !event.shiftKey && event.key.toLowerCase() === "f" && metadata.canAnnotate) {
        event.preventDefault();
        setFlowsVisible(true);
        chooseCanvasToolRef.current("flow");
        return;
      }
      if (!modified && !event.shiftKey && event.key.toLowerCase() === "b") {
        event.preventDefault();
        assetBoxRef.current?.toggleOpen();
        return;
      }
      if (!modified && event.key.toLowerCase() === "c" && metadata.canComment) {
        setCanvasTool(null);
        event.preventDefault();
        setAnnotationMode(false);
        setPendingAnnotationPoint(null);
        setPendingPoint(null);
        setCommentThreadOpen(false);
        // C also brings up the Comments list on the right, opening that panel if it was hidden.
        setPanelMode("comments");
        setDetailsOpen(true);
        setCommentMode((current) => !current);
        return;
      }
      if (event.key === "?") {
        event.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      // ⌘\ / Ctrl+\ shows or hides both side panels, as in Figma.
      if ((event.metaKey || event.ctrlKey) && event.key === "\\") {
        event.preventDefault();
        togglePanelsRef.current();
        return;
      }
      // ⌘C with nothing highlighted copies the selection as an image, for Slack or a ticket.
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "c" && !window.getSelection()?.toString()) {
        if (copyImageRef.current()) event.preventDefault();
        return;
      }
      // ⌘⇧C copies the selected layer's CSS.
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === "c" && !editing) {
        if (copyCssRef.current()) event.preventDefault();
        return;
      }
      // ⌘[ / ⌘] go back and forward through what you selected, like a browser's history.
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && (event.code === "BracketLeft" || event.code === "BracketRight") && !editing) {
        event.preventDefault();
        historyNavRef.current(event.code === "BracketRight" ? 1 : -1);
        return;
      }
      // ⌘L / Ctrl+L copies a link to the selected screen or element, as in Figma. Opening it selects
      // and zooms to that screen.
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "l") {
        event.preventDefault();
        const current = new URLSearchParams(window.location.hash.slice(1));
        const url = new URL(window.location.href);
        const hash = new URLSearchParams();
        const screenId = current.get("screen");
        const elementId = current.get("element");
        if (screenId) hash.set("screen", screenId);
        if (elementId) hash.set("element", elementId);
        url.hash = hash.toString();
        const screenName = screenId ? screens.find((screen) => screen.id === screenId)?.name : undefined;
        const label = elementId ? "Link to element copied" : screenName ? `Link to “${screenName}” copied` : "Link to handoff copied";
        navigator.clipboard?.writeText(url.toString()).then(() => showToast(label), () => showToast("Couldn’t copy the link"));
        return;
      }
      // Layer moves only when focus isn't on a control, so Tab and Enter still work in the panels.
      const onPage = !target || target === document.body || !(target instanceof Element) || Boolean(target.closest("[data-canvas-viewport]"));
      if (onPage && !event.metaKey && !event.ctrlKey && !event.altKey && (event.key === "Enter" || event.key === "Tab")) {
        const move = event.key === "Enter" ? (event.shiftKey ? "parent" : "child") : (event.shiftKey ? "previous" : "next");
        if (layerNavRef.current(move)) event.preventDefault();
        return;
      }
      if (modified) return;
      const key = event.key.toLowerCase();
      if (key === "o") {
        setCanvasModeOverride("inspect");
        setPanelMode("inspect");
        setOutlinesVisible((current) => !current);
      }
      if (key === "v" || key === "i" || key === "s") setCanvasTool(null);
      if (key === "v") setCanvasModeOverride("view");
      if (key === "s") {
        setCommentMode(false);
        setAnnotationMode(false);
        setCanvasModeOverride("select");
      }
      if (key === "i") {
        setCanvasModeOverride("inspect");
        setPanelMode("inspect");
      }
      if (key === "n") {
        event.preventDefault();
        stepCommentRef.current(event.shiftKey ? -1 : 1);
        return;
      }
      if (key === "g") setLayoutGridsVisible((current) => !current);
      if (key === "d") setShowChanges((current) => !current);
      if (key === "u") {
        const current = measureUnits.indexOf(getMeasureUnit());
        setMeasureUnit(measureUnits[(current + 1) % measureUnits.length]);
      }
      // Shift+[ and Shift+] step through the changed elements (the keys arrive as "{" and "}").
      if (event.shiftKey && (event.code === "BracketLeft" || event.code === "BracketRight")) {
        event.preventDefault();
        stepChangeRef.current(event.code === "BracketRight" ? 1 : -1);
      } else if (event.key === "[" || event.key === "]") {
        event.preventDefault();
        stepScreenRef.current(event.key === "]" ? 1 : -1);
      }
      // Zoom works wherever focus is (not only on the canvas). Shift+digit is matched by key position,
      // because Shift+1 types "!" on most layouts.
      if (event.key === "+" || event.key === "=") viewportControls?.zoomIn();
      if (event.key === "-" || event.key === "_") viewportControls?.zoomOut();
      if (event.key === "0" || (event.shiftKey && event.code === "Digit1")) viewportControls?.fitToFrame();
      if (event.shiftKey && event.code === "Digit2" && selectedFrameIdRef.current) focusScreen(selectedFrameIdRef.current);
      if (event.key === "Escape") {
        setCanvasTool(null);
        setCompareNodeId(null);
        setScreenSelection(new Set());
        setRemovalSelecting(false);
        setSearchOpen(false);
        setCommentMode(false);
        setAnnotationMode(false);
        setPendingAnnotationPoint(null);
        setPendingPoint(null);
        setCommentThreadOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeSearchIndex, canvasMode, canvasScreens, closeSearchPanel, focusScreen, metadata.canAnnotate, metadata.canComment, screens, searchOpen, searchResults, stepSearchResult, viewportControls]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Alt" || event.repeat || event.metaKey || event.ctrlKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName ?? "")) return;
      if (!panModeRef.current || canvasToolRef.current || commentMode || annotationMode) return;
      setAltPeek(true);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Alt") setAltPeek(false);
    };
    const release = () => setAltPeek(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", release);
    };
  }, [annotationMode, commentMode]);

  // Pinch and Ctrl+scroll over the toolbar or side panels would zoom the whole page. The canvas
  // handles its own pinch (and marks the event), so everywhere else just swallow it.
  useEffect(() => {
    const blockPageZoom = (event: WheelEvent) => {
      if (event.ctrlKey && !event.defaultPrevented) event.preventDefault();
    };
    const blockGesture = (event: Event) => {
      if (!event.defaultPrevented) event.preventDefault();
    };
    window.addEventListener("wheel", blockPageZoom, { passive: false });
    window.addEventListener("gesturestart", blockGesture, { passive: false });
    window.addEventListener("gesturechange", blockGesture, { passive: false });
    return () => {
      window.removeEventListener("wheel", blockPageZoom);
      window.removeEventListener("gesturestart", blockGesture);
      window.removeEventListener("gesturechange", blockGesture);
    };
  }, []);

  // Clicking anywhere outside the anchored comment (or another pin) closes it, like Figma.
  useEffect(() => {
    if (!pendingPoint && !commentThreadOpen) return;
    function closeOnOutsidePointer(event: PointerEvent) {
      const target = event.target;
      if (target instanceof Element && target.closest("[data-comment-popover], [data-comment-pin], [data-comment-list]")) return;
      setPendingPoint(null);
      setCommentThreadOpen(false);
    }
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [commentThreadOpen, pendingPoint]);

  // Live comments: poll every ten seconds while visible, never overlapping, and refresh as soon as
  // the tab becomes visible or focused again. Failures back off (up to a minute) so a struggling
  // server isn't hammered by every open tab; the last good list stays on screen.
  useEffect(() => {
    let active = true;
    let inFlight = false;
    let delay = 10_000;
    let timer: number | undefined;
    function schedule() {
      if (active) timer = window.setTimeout(() => void poll(), delay);
    }
    async function poll() {
      window.clearTimeout(timer);
      if (inFlight) return;
      if (document.visibilityState !== "visible") return schedule();
      inFlight = true;
      try {
        const response = await fetch(commentsEndpoint, { cache: "no-store" });
        if (!response.ok) throw new Error(String(response.status));
        const payload = await response.json() as CommentPayload;
        if (active && Array.isArray(payload.comments)) setComments(payload.comments);
        delay = 10_000;
      } catch {
        delay = Math.min(delay * 2, 60_000);
      } finally {
        inFlight = false;
        schedule();
      }
    }
    schedule();
    const onVisible = () => { if (document.visibilityState === "visible") void poll(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [commentsEndpoint]);

  // "[" and "]" step through the screens in list order (only the changed ones when filtered).
  const stepScreenRef = useRef<(direction: 1 | -1) => void>(() => {});
  // Shift+[ and Shift+] (and the arrows by Changes) step through the changed elements in screen
  // order, top to bottom, zooming to each.
  const stepChangeRef = useRef<(direction: 1 | -1) => void>(() => {});
  const copyCssRef = useRef<() => boolean>(() => false);
  // ⌘C copies what's selected as a picture: picked screens, the selected element, or its screen.
  const copyImageRef = useRef<() => boolean>(() => false);
  // Delete or Backspace marks the selected screens for removal in the next version.
  const removeSelectedRef = useRef<() => boolean>(() => false);
  const canvasToolRef = useRef<CanvasToolName | null>(null);
  const chooseCanvasToolRef = useRef<(tool: CanvasToolName) => void>(() => {});
  // N and Shift+N step through the open comment threads (those the filter shows), zooming to each.
  const stepCommentRef = useRef<(direction: 1 | -1) => void>(() => {});
  // Back/forward through selections (⌘[ / ⌘]). Moving through history doesn't add to it.
  const historyRef = useRef<{ entries: Array<{ frameId: string | null; nodeId: string | null }>; index: number; navigating: boolean }>({ entries: [], index: -1, navigating: false });
  const historyNavRef = useRef<(direction: 1 | -1) => void>(() => {});
  const selectedFrameIdRef = useRef<string | null>(null);
  const togglePanelsRef = useRef<() => void>(() => {});
  // Figma-style layer moves: Enter goes into the selection, Shift+Enter out to its parent, and
  // Tab / Shift+Tab to the next or previous layer beside it. Returns false when there is nowhere to go.
  const layerNavRef = useRef<(move: "child" | "parent" | "next" | "previous") => boolean>(() => false);
  useEffect(() => {
    layerNavRef.current = (move) => {
      if (!features.elementInspection) return false;
      const screen = screens.find((frame) => frame.id === (selectedNode?.sourceFrameId ?? selectedFrameId));
      if (!screen) return false;
      const layers = screen.nodes.filter((node) => node.visible !== false && node.sourceNodeId !== screen.id);
      const ids = new Set(layers.map((node) => node.sourceNodeId));
      // A layer's parent within this screen; null for the screen's top-level layers.
      const parentOf = (node: CanvasNodeSummary) => node.parentSourceNodeId && ids.has(node.parentSourceNodeId) ? node.parentSourceNodeId : null;
      const childrenOf = (parentId: string | null) => layers.filter((node) => parentOf(node) === parentId);
      const current = selectedNode && ids.has(selectedNode.sourceNodeId) ? selectedNode : null;
      if (move === "child") {
        const first = childrenOf(current?.sourceNodeId ?? null)[0];
        if (!first) return false;
        selectNode(first.sourceNodeId);
        return true;
      }
      if (!current) return false;
      if (move === "parent") {
        const parentId = parentOf(current);
        if (parentId) selectNode(parentId);
        else selectFrame(screen.id);
        return true;
      }
      const siblings = childrenOf(parentOf(current));
      if (siblings.length < 2) return false;
      const index = siblings.findIndex((node) => node.sourceNodeId === current.sourceNodeId);
      selectNode(siblings[(index + (move === "next" ? 1 : -1) + siblings.length) % siblings.length].sourceNodeId);
      return true;
    };
    stepScreenRef.current = (direction) => {
      const list = screensInFlowOrder(canvasScreens.length ? canvasScreens : screens);
      if (!list.length) return;
      const index = list.findIndex((frame) => frame.id === selectedFrameId);
      const next = index === -1 ? (direction === 1 ? 0 : list.length - 1) : (index + direction + list.length) % list.length;
      selectFrame(list[next].id);
      focusScreen(list[next].id);
    };
    stepChangeRef.current = (direction) => {
      if (!changedNodeIds.length) return;
      if (!showChanges) setShowChanges(true);
      const changed = new Set(changedNodeIds);
      const list = screensInFlowOrder(canvasScreens.length ? canvasScreens : screens);
      const ordered = list.flatMap((screen) => screen.nodes
        .filter((node) => changed.has(node.sourceNodeId))
        .sort((a, b) => ((a.bounds.y.value ?? 0) - (b.bounds.y.value ?? 0)) || ((a.bounds.x.value ?? 0) - (b.bounds.x.value ?? 0))));
      if (!ordered.length) return;
      const index = ordered.findIndex((node) => node.sourceNodeId === selectedNode?.sourceNodeId);
      const next = index === -1 ? (direction === 1 ? 0 : ordered.length - 1) : (index + direction + ordered.length) % ordered.length;
      const target = ordered[next];
      selectNode(target.sourceNodeId);
      setFocusRequest((current) => ({ frameId: target.sourceFrameId, nodeId: target.sourceNodeId, seq: (current?.seq ?? 0) + 1 }));
    };
    canvasToolRef.current = canvasTool;
    chooseCanvasToolRef.current = chooseCanvasTool;
    stepCommentRef.current = (direction) => {
      const next = stepOpenThread(comments, selectedCommentId, direction, threadFilter);
      if (!next) {
        showToast(threadFilter ? "No open comments in this filter" : "No open comments");
        return;
      }
      selectComment(next.id);
      if (next.frameId !== overviewCanvasFrameId) {
        setFocusRequest((current) => ({ frameId: next.frameId, nodeId: next.sourceNodeId ?? undefined, seq: (current?.seq ?? 0) + 1 }));
      }
    };
    copyImageRef.current = () => {
      if (!features.copyImage) return false;
      if (selectedScreens.length) {
        void copyScreensImage(selectedScreens, screens);
        return true;
      }
      const screen = screens.find((frame) => frame.id === (selectedNode?.sourceFrameId ?? selectedFrameId));
      if (!screen) {
        showCopyNotice("Nothing selected", "error", "Click a screen first, then copy");
        return true;
      }
      const { x, y, width, height } = selectedNode?.bounds ?? {};
      if (selectedNode && selectedNode.sourceNodeId !== screen.id && x?.value != null && y?.value != null && width?.value && height?.value) {
        void copyScreensImage([screen], screens, { x: screen.sourceX + x.value, y: screen.sourceY + y.value, width: width.value, height: height.value }, `“${selectedNode.name || "element"}”`);
        return true;
      }
      void copyScreensImage([screen], screens);
      return true;
    };
    copyCssRef.current = () => {
      if (!detailedSelectedNode) return false;
      const name = detailedSelectedNode.name || "this layer";
      navigator.clipboard?.writeText(cssTextForNode(detailedSelectedNode)).then(() => showToast("Copied CSS for " + name), () => showToast("The browser blocked copying"));
      return true;
    };
    historyNavRef.current = (direction) => {
      const history = historyRef.current;
      const nextIndex = history.index + direction;
      const entry = history.entries[nextIndex];
      if (!entry) {
        showToast(direction === -1 ? "Nothing to go back to" : "Nothing to go forward to");
        return;
      }
      history.index = nextIndex;
      history.navigating = true;
      if (entry.nodeId) {
        selectNode(entry.nodeId);
        setFocusRequest((current) => ({ frameId: entry.frameId ?? "", nodeId: entry.nodeId ?? undefined, seq: (current?.seq ?? 0) + 1 }));
      } else if (entry.frameId) {
        selectFrame(entry.frameId);
        focusScreen(entry.frameId);
      }
    };
    selectedFrameIdRef.current = selectedFrameId;
    removeSelectedRef.current = () => {
      if (!canRemoveScreens) return false;
      // The picked screens, or the open screen when no layer inside it is selected.
      const picked = screens.filter((frame) => screenSelection.has(frame.id)).map((frame) => frame.id);
      const openScreen = selectedFrame && (!selectedNode || selectedNode.sourceNodeId === selectedFrame.id) ? [selectedFrame.id] : [];
      const targets = picked.length ? picked : openScreen;
      if (!targets.length) return false;
      markScreensForRemoval(targets);
      return true;
    };
    togglePanelsRef.current = () => {
      if (isMobile) {
        toggleScreensPanel();
        return;
      }
      const show = !statesOpen && !detailsOpen;
      setStatesOpen(show);
      setDetailsOpen(show);
    };
  });

  useEffect(() => {
    const history = historyRef.current;
    if (!selectedFrameId && !selectedNodeId) return;
    if (history.navigating) {
      history.navigating = false;
      return;
    }
    const current = history.entries[history.index];
    if (current && current.frameId === selectedFrameId && current.nodeId === selectedNodeId) return;
    history.entries = [...history.entries.slice(0, history.index + 1), { frameId: selectedFrameId, nodeId: selectedNodeId }].slice(-100);
    history.index = history.entries.length - 1;
  }, [selectedFrameId, selectedNodeId]);

  // "?comment=<id>" (from "Needs you" or a notification) opens that thread once comments load.
  const selectCommentRef = useRef(selectComment);
  useEffect(() => {
    selectCommentRef.current = selectComment;
  });
  const openedCommentFromUrl = useRef(false);
  useEffect(() => {
    if (openedCommentFromUrl.current || !comments.length) return;
    const target = new URLSearchParams(window.location.search).get("comment");
    openedCommentFromUrl.current = true;
    if (target && comments.some((comment) => comment.id === target)) selectCommentRef.current(target);
  }, [comments]);

  if (!overviewFrame || !visualFrame) {
    return <p className="p-6 text-sm text-foreground-muted">This snapshot has no frames to display.</p>;
  }

  const pendingRemovals = canRemoveScreens ? [...removalPicked].filter((id) => screens.some((frame) => frame.id === id)) : [];

  /** Marks screens for removal, or keeps them again when every one was already marked. */
  function markScreensForRemoval(frameIds: string[]) {
    const keep = frameIds.every((id) => removalPicked.has(id));
    const next = new Set(removalPicked);
    for (const id of frameIds) {
      if (keep) next.delete(id);
      else next.add(id);
    }
    updateDraft(next);
    const what = frameIds.length === 1 ? `“${screens.find((frame) => frame.id === frameIds[0])?.name ?? "Screen"}”` : `${frameIds.length} screens`;
    showToast(keep ? `Keeping ${what}` : `${what} will be removed when you publish`);
  }

  function toggleRemoval(frameId: string) {
    const next = new Set(removalPicked);
    if (next.has(frameId)) next.delete(frameId);
    else next.add(frameId);
    updateDraft(next);
  }

  // Publishing applies every pending change as ONE new version (versions never change), then
  // publishes it to reviewers. The comparison and changelog list the removed screens.
  async function publishChanges(input: { versionLabel: string; releaseNote: string }): Promise<string | null> {
    if (!canRemoveScreens || !sharingEndpoint || !latestVersion || !pendingRemovals.length) return "Nothing to publish.";
    if (pendingRemovals.length >= screens.length) return "A version needs at least one screen. Keep one and try again.";
    setRemovingScreen(true);
    try {
      const response = await fetch(`${sharingEndpoint}/versions/remove-screens`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          baseVersionId: latestVersion.id,
          frameIds: pendingRemovals,
          versionLabel: input.versionLabel || undefined,
          releaseNote: input.releaseNote || undefined,
        }),
      });
      // A crash or timeout can come back without a JSON body; say so plainly instead of a parse error.
      const payload = await response.json().catch(() => ({})) as { versionId?: string; error?: string };
      if (!response.ok || !payload.versionId) {
        throw new Error(payload.error ?? (response.ok ? "Could not publish this version." : `Could not publish this version (error ${response.status}). Try again in a moment.`));
      }
      await fetch(`${sharingEndpoint}/publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ versionId: payload.versionId }),
      }).catch(() => null);
      updateDraft(new Set());
      // The new version is the newest, which the handoff address opens by default.
      router.push(metadata.versionHrefPrefix);
      router.refresh();
      return null;
    } catch (cause) {
      setRemovingScreen(false);
      return cause instanceof Error ? cause.message : "Could not publish this version.";
    }
  }

  /** The Select tool's click, on the canvas or in the list: pick one screen, or add or remove it with Shift. */
  function pickScreen(frameId: string, additive: boolean) {
    setScreenSelection((current) => {
      if (!additive) return new Set([frameId]);
      // The first Shift-click keeps the screen that was already open in the selection.
      const next = new Set(current.size || !selectedFrame || selectedFrame.id === frameId ? current : [selectedFrame.id]);
      if (next.has(frameId)) next.delete(frameId);
      else next.add(frameId);
      return next;
    });
  }

  function selectFrame(frameId: string) {
    setSelectedFrameId(frameId);
    setSelectedNodeId(null);
    setCanvasModeOverride(canvasMode);
    setSelectedCommentId(null);
    setPendingPoint(null);
    setCommentMode(false);
    setAnnotationMode(false);
    setPendingAnnotationPoint(null);
    setSelectedAnnotationId(null);
    setPanelMode("inspect");
    if (isMobile) {
      setStatesOpen(false);
      setMobilePanelOpenOverride(true);
    }
    updateLinkState(frameId, null);
  }

  function selectNode(sourceNodeId: string) {
    const node = screens.flatMap((frame) => frame.nodes).find((entry) => entry.sourceNodeId === sourceNodeId);
    // Without element inspection, anything that would pick a layer (search, links, history) picks its screen.
    if (!features.elementInspection) {
      const frameId = node?.sourceFrameId ?? screens.find((frame) => frame.id === sourceNodeId)?.id;
      if (frameId) selectFrame(frameId);
      return;
    }
    if (node) setSelectedFrameId(node.sourceFrameId);
    setSelectedNodeId(sourceNodeId);
    setSelectedCommentId(null);
    setPanelMode("inspect");
    setCanvasModeOverride("inspect");
    if (isMobile) {
      setStatesOpen(false);
      setMobilePanelOpenOverride(true);
    }
    updateLinkState(node?.sourceFrameId ?? selectedFrameId, sourceNodeId);
  }

  function placeComment(point: PendingCommentPoint) {
    setPendingPoint(point);
    setCommentThreadOpen(false);
    setSelectedCommentId(null);
    setSelectedFrameId(point.frameId);
    setCommentMode(false);
    setAnnotationMode(false);
    setCommentError(null);
    if (isMobile) {
      setStatesOpen(false);
      setMobilePanelOpenOverride(false);
    }
    setCanvasModeOverride(canvasMode);
    updateLinkState(point.frameId, point.sourceNodeId);
  }

  async function createAnnotation(point: PendingCommentPoint, title: string, body: string) {
    const response = await fetch(annotationsEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...point, title, body }),
    });
    const payload = await response.json().catch(() => ({})) as { annotation?: CanvasAnnotationRecord; error?: string };
    if (!response.ok || !payload.annotation) throw new Error(payload.error ?? "Could not save the canvas note.");
    setAnnotations((current) => [...current, payload.annotation!]);
    setSelectedAnnotationId(payload.annotation.id);
    setAnnotationError(null);
    await refreshAnnotations();
  }

  async function updateAnnotation(annotationId: string, title: string, body: string) {
    const response = await fetch(`${annotationsEndpoint}/${encodeURIComponent(annotationId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, body }),
    });
    const payload = await response.json().catch(() => ({})) as { error?: string };
    if (!response.ok) throw new Error(payload.error ?? "Could not update the canvas note.");
    setAnnotations((current) => current.map((annotation) => annotation.id === annotationId ? { ...annotation, title, body } : annotation));
    setAnnotationError(null);
  }

  async function deleteAnnotation(annotationId: string) {
    const response = await fetch(`${annotationsEndpoint}/${encodeURIComponent(annotationId)}`, { method: "DELETE" });
    const payload = await response.json().catch(() => ({})) as { error?: string };
    if (!response.ok) throw new Error(payload.error ?? "Could not delete the canvas note.");
    setAnnotations((current) => current.filter((annotation) => annotation.id !== annotationId));
    setSelectedAnnotationId(null);
    setAnnotationError(null);
  }

  function placeAnnotation(point: PendingCommentPoint) {
    setPendingAnnotationPoint(point);
    setSelectedAnnotationId(null);
    setSelectedFrameId(point.frameId);
    setAnnotationMode(false);
    setCommentMode(false);
    setPanelMode("annotations");
    setAnnotationError(null);
    if (isMobile) {
      setStatesOpen(false);
      setMobilePanelOpenOverride(true);
    }
    setCanvasModeOverride(canvasMode);
    updateLinkState(point.frameId, point.sourceNodeId);
  }

  function selectAnnotation(annotationId: string) {
    const annotation = annotations.find((entry) => entry.id === annotationId);
    if (!annotation) return;
    setSelectedAnnotationId(annotation.id);
    setSelectedFrameId(annotation.frameId);
    setSelectedNodeId(annotation.sourceNodeId);
    setPendingAnnotationPoint(null);
    setPanelMode("annotations");
    setAnnotationMode(false);
    if (isMobile) {
      setStatesOpen(false);
      setMobilePanelOpenOverride(true);
    }
    setCanvasModeOverride(canvasMode);
    updateLinkState(annotation.frameId, annotation.sourceNodeId);
  }

  async function sendComment(input: Record<string, unknown>) {
    const response = await fetch(commentsEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    const payload = await response.json() as { error?: string; id?: string };
    if (!response.ok) throw new Error(payload.error ?? "Could not save comment.");
    await refreshComments();
    return payload;
  }

  async function createComment(body: string, point: PendingCommentPoint, attachmentIds: string[] = []) {
    const created = await sendComment({ body, ...point, attachmentIds });
    setPendingPoint(null);
    setCommentError(null);
    // Posting closes the popover; the new pin stays selected so a click reopens the thread.
    setCommentThreadOpen(false);
    if (created.id) setSelectedCommentId(created.id);
  }

  async function replyToComment(parentCommentId: string, body: string, attachmentIds: string[] = []) {
    await sendComment({ body, parentCommentId, attachmentIds });
    setCommentError(null);
  }

  // Optimistic: the thread flips right away and flips back if the server says no.
  async function resolveComment(commentId: string, resolved: boolean) {
    const previous = comments.find((comment) => comment.id === commentId)?.resolvedAt ?? null;
    const setResolvedAt = (resolvedAt: string | null) =>
      setComments((current) => current.map((comment) => comment.id === commentId ? { ...comment, resolvedAt } : comment));
    setResolvedAt(resolved ? new Date().toISOString() : null);
    try {
      const response = await fetch("" + commentsEndpoint + "/" + encodeURIComponent(commentId), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resolved }),
      });
      const payload = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? (resolved ? "Couldn't resolve this thread." : "Couldn't reopen this thread."));
    } catch (cause) {
      setResolvedAt(previous);
      throw cause instanceof Error && cause.message !== "Failed to fetch" ? cause : new Error("Couldn't reach the server. Check your connection.");
    }
    void refreshComments().catch(() => undefined);
  }

  function selectComment(commentId: string) {
    const comment = comments.find((entry) => entry.id === commentId);
    if (!comment) return;
    // A thread carried over from a screen this version doesn't have: show it in the list only.
    if (comment.screenGone) {
      setSelectedCommentId(comment.parentCommentId ?? comment.id);
      setPendingPoint(null);
      setPanelMode("comments");
      return;
    }
    setSelectedFrameId(comment.frameId);
    setSelectedCommentId(comment.parentCommentId ?? comment.id);
    setSelectedNodeId(comment.sourceNodeId);
    setPendingPoint(null);
    setCommentThreadOpen(true);
    setPanelMode("comments");
    if (isMobile) {
      setStatesOpen(false);
      setMobilePanelOpenOverride(false);
    }
    setCanvasModeOverride(canvasMode);
    updateLinkState(comment.frameId, comment.sourceNodeId, comment.id);
  }


  /** The right-click menu for one screen, on the canvas or in the screen list. */
  function screenMenuItems(frameId: string): ContextMenuItem[] {
    const screen = screens.find((frame) => frame.id === frameId);
    if (!screen) return [];
    // Right-clicking one of several picked screens acts on all of them, as in Figma.
    const group = screenSelection.size > 1 && screenSelection.has(frameId) ? screens.filter((frame) => screenSelection.has(frame.id)) : [screen];
    const several = group.length > 1;
    const items: ContextMenuItem[] = [
      { kind: "label", label: several ? `${group.length} screens` : screen.name },
      {
        label: "Open screen",
        icon: menuIcons.open,
        onSelect: () => {
          selectFrame(frameId);
          focusScreen(frameId);
        },
      },
      { kind: "separator" },
    ];
    if (features.copyImage) {
      items.push({ label: several ? `Copy ${group.length} screens as PNG` : "Copy as PNG", icon: menuIcons.image, shortcut: "⌘C", onSelect: () => void copyScreensImage(group, screens) });
    }
    items.push(
      {
        label: "Copy link",
        icon: menuIcons.link,
        shortcut: "⌘L",
        onSelect: () => {
          const url = new URL(window.location.href);
          url.hash = new URLSearchParams({ screen: frameId }).toString();
          navigator.clipboard?.writeText(url.toString()).then(() => showToast(`Link to “${screen.name}” copied`), () => showToast("Couldn’t copy the link"));
        },
      },
      {
        label: several ? "Copy names" : "Copy name",
        icon: menuIcons.text,
        onSelect: () => {
          navigator.clipboard?.writeText(group.map((frame) => frame.name).join("\n")).then(() => showToast(several ? `Copied ${group.length} names` : `Copied “${screen.name}”`), () => showToast("The browser blocked copying"));
        },
      },
    );
    if (features.assetExport && !several) {
      items.push({
        label: "Download PNG",
        icon: menuIcons.download,
        onSelect: () => {
          renderPageArea(screenRect(screen), screens)
            .then((blob) => download(blob, `${screen.name.replace(/[\\/:*?"<>|]+/g, "-").trim() || "screen"}.png`))
            .catch(() => showToast("Couldn’t export this screen"));
        },
      });
    }
    if (features.assetExport) {
      const point = screenMenu?.point ?? null;
      items.push({ label: several ? `Add ${group.length} screens to box` : "Add to asset box", icon: menuIcons.download, onSelect: () => assetBoxRef.current?.add(group.map(screenAsset), point) });
    }
    if (!several && (motion.clipCountFor(frameId) || motion.canAdd)) {
      items.push({ kind: "separator" });
      if (motion.clipCountFor(frameId)) items.push({ label: `Play motion (${motion.clipCountFor(frameId)})`, icon: menuIcons.motion, onSelect: () => motion.play(frameId) });
      if (motion.canAdd) items.push({ label: "Add motion", icon: menuIcons.motion, onSelect: () => motion.startAdd(frameId) });
    }
    if (canCompare && features.versionCompare && !several && frameStatuses[frameId] === "changed") {
      items.push({ kind: "separator" }, { label: "Compare before and after", icon: menuIcons.compare, onSelect: () => compareFrame(frameId) });
    }
    if (canRemoveScreens) {
      const ids = group.map((frame) => frame.id);
      const allRemoving = ids.every((id) => removalPicked.has(id));
      items.push(
        { kind: "separator" },
        allRemoving
          ? { label: several ? `Keep ${ids.length} screens` : "Keep screen", icon: menuIcons.restore, shortcut: "⌫", onSelect: () => markScreensForRemoval(ids) }
          : { label: several ? `Remove ${ids.length} screens` : "Remove in next version", icon: menuIcons.remove, danger: true, shortcut: "⌫", onSelect: () => markScreensForRemoval(ids) },
      );
    }
    return items;
  }

  /** The right-click menu for a Figma section: pick its screens, or remove the whole section. */
  function sectionMenuItems(sectionId: string): ContextMenuItem[] {
    const section = frames.find((frame) => frame.kind === "overview")?.sections?.find((entry) => entry.id === sectionId);
    if (!section) return [];
    const ids = section.frameIds.filter((id) => screens.some((frame) => frame.id === id));
    const count = `${ids.length} ${ids.length === 1 ? "screen" : "screens"}`;
    const items: ContextMenuItem[] = [
      { kind: "label", label: `${section.name} · ${count}` },
      {
        label: "Select screens in section",
        icon: menuIcons.select,
        disabled: !ids.length,
        onSelect: () => setScreenSelection(new Set(ids)),
      },
    ];
    if (features.copyImage && ids.length) {
      items.push({ label: "Copy section as PNG", icon: menuIcons.image, onSelect: () => void copyScreensImage(screens.filter((frame) => ids.includes(frame.id)), screens) });
    }
    if (canRemoveScreens && ids.length) {
      const allRemoving = ids.every((id) => removalPicked.has(id));
      items.push(
        { kind: "separator" },
        allRemoving
          ? { label: "Keep section", icon: menuIcons.restore, onSelect: () => markScreensForRemoval(ids) }
          : { label: `Remove section and its ${count}`, icon: menuIcons.remove, danger: true, onSelect: () => markScreensForRemoval(ids) },
      );
    }
    return items;
  }

  function compareFrame(frameId: string) {
    onCompareScreen(frameId);
    setCommentMode(false);
    if (isMobile) setStatesOpen(false);
    onOpenComparison(frameId);
  }

  function compareSelectedFrame() {
    if (!selectedFrame) return;
    compareFrame(selectedFrame.id);
  }

  function commentOnSelectedElement(draft?: string) {
    if (!selectedNode || !selectedFrame) return;
    const x = selectedNode.bounds.x.value;
    const y = selectedNode.bounds.y.value;
    const width = selectedNode.bounds.width.value;
    const height = selectedNode.bounds.height.value;
    if (x === null || y === null || width === null || height === null) return;
    setPendingPoint({
      frameId: selectedFrame.id,
      sourceNodeId: selectedNode.sourceNodeId,
      x: x - selectedFrame.sourceX + width / 2,
      y: y - selectedFrame.sourceY + height / 2,
      draft,
    });
    setPanelMode("comments");
    setCommentMode(false);
    // The new-comment box opens on the canvas; on phones the full-screen panel would cover it.
    if (isMobile) {
      setStatesOpen(false);
      setMobilePanelOpenOverride(false);
    }
    setCanvasModeOverride(canvasMode);
    updateLinkState(selectedFrame.id, selectedNode.sourceNodeId);
  }

  function commentOnScreen(frameId: string) {
    const frame = screens.find((candidate) => candidate.id === frameId);
    if (!frame) return;
    setSelectedFrameId(frame.id);
    setSelectedNodeId(null);
    setPendingPoint({ frameId: frame.id, sourceNodeId: null, x: frame.sourceWidth / 2, y: frame.sourceHeight / 2 });
    setPanelMode("comments");
    setCommentMode(false);
    // The new-comment box opens on the canvas; on phones the full-screen panel would cover it.
    if (isMobile) {
      setStatesOpen(false);
      setMobilePanelOpenOverride(false);
    }
    setCanvasModeOverride(canvasMode);
    updateLinkState(frame.id, null);
  }

  function commentOnSelectedScreen() {
    if (selectedFrame) commentOnScreen(selectedFrame.id);
  }

  function annotateSelectedScreen() {
    if (!selectedFrame) return;
    placeAnnotation({
      frameId: selectedFrame.id,
      sourceNodeId: null,
      x: selectedFrame.sourceWidth / 2,
      y: selectedFrame.sourceHeight / 2,
    });
  }

  // Screens with no match in a selection-only before capture still show as New on the canvas.
  const changedScreenCount = Object.values(frameStatuses)
    .filter((status) => status === "changed" || status === "added" || status === "only-in-after-capture").length;
  const hasChangeHighlights = changedNodeIds.length > 0 || changedScreenCount > 0;
  // Screens that are new or changed. Layers still highlight on the canvas, but a layer count runs
  // into the thousands on a big capture and says little about how much of the design moved.
  const changeCount = changedScreenCount;
  const detailsPanelVisible = isMobile ? mobilePanelOpen : detailsOpen;

  const metaParts = [
    metadata.projectName + " · " + metadata.handoffName,
    formatCapturedAt(metadata.capturedAt),
    metadata.source + (metadata.sourceRevisionId ? " @ " + metadata.sourceRevisionId : ""),
    metadata.captureScope ? "Capture scope: " + metadata.captureScope : "",
    summaryText(comparisonSummary) || screens.length + " screens",
    metadata.releaseNote ?? "",
  ].filter(Boolean);

  return (
    <AssetBoxProvider apiRef={assetBoxRef} screens={screens} storageKey={`asbir-asset-box:${handoffId}:${metadata.selectedVersionId}`} zipName={metadata.handoffName}>
    <CommentMediaProvider endpoint={commentsEndpoint}>
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface text-foreground">
      <header className="canvas-topbar relative z-20 flex min-h-12 min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-border bg-surface px-2.5 py-1.5 text-foreground-muted lg:flex-nowrap lg:py-0">
        <div className="flex min-w-0 flex-1 items-center gap-2 lg:flex-initial lg:shrink">
          <Link aria-label="Asbir Handoff home" className="flex min-h-9 shrink-0 items-center max-sm:hidden rounded-lg px-1 transition-opacity hover:opacity-80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary" href={metadata.projectHref.startsWith("/projects") ? "/workspace" : metadata.projectHref}>
            <BrandMark compact />
          </Link>
          <span aria-hidden="true" className="h-5 w-px shrink-0 bg-white/[0.08] max-sm:hidden" />
          <button
            aria-label={(statesOpen ? "Hide" : "Show") + " screens panel"}
            aria-pressed={statesOpen}
            className="canvas-tool hidden shrink-0 lg:inline-flex"
            onClick={toggleScreensPanel}
            title={(statesOpen ? "Hide" : "Show") + " the screens panel (⌘\\ hides both panels)"}
            type="button"
          >
            <PanelLeftIcon />
          </button>
          <div className="flex min-w-0 items-center gap-1.5" title={metaParts.join(" · ")}>
            <span className="min-w-0 truncate text-[13px] font-semibold tracking-[-0.01em] text-foreground max-sm:sr-only lg:max-w-[150px] xl:max-w-[220px]">{metadata.handoffName}</span>
            <label className="sr-only" htmlFor="review-version-select">Version</label>
            <span className="relative inline-flex min-w-[5.5rem] shrink items-center max-lg:min-w-[8rem]">
              <select
                className="h-7 w-full min-w-0 max-w-[260px] appearance-none truncate aria-busy:animate-pulse aria-busy:opacity-60 xl:max-w-[340px] 2xl:max-w-[420px] rounded-[7px] border border-white/[0.08] bg-white/[0.03] bg-[length:12px] bg-[position:right_7px_center] py-0 pl-2 !pr-7 font-mono text-[11px] text-foreground-muted transition-colors hover:border-white/[0.16] hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                id="review-version-select"
                title={metadata.versions.find((version) => version.id === metadata.selectedVersionId)?.versionLabel}
                // In-app (not a full reload) so the other open tabs stay alive; the canvas remounts per version.
                aria-busy={versionSwitching || undefined}
                onChange={(event) => {
                  const href = versionHref(event.target.value);
                  startVersionSwitch(() => router.push(href));
                }}
                value={metadata.selectedVersionId}
              >
                {versionPickerEntries.map(({ version, fixedIn, index }) => (
                  <option key={version.id} value={version.id}>
                    {fixedIn
                      ? `\u00a0\u00a0↳ ${version.versionLabel}  (fixed in ${fixedIn.versionLabel.split(" · ")[0]})`
                      : `${version.versionLabel}${index === 0 ? "  (latest)" : ""}`}
                  </option>
                ))}
              </select>
            </span>
            {canCompare ? (
              <button
                className="canvas-tool hidden h-7 shrink-0 border border-white/[0.08] lg:inline-flex"
                data-tour="compare"
                onClick={() => {
                  setCommentMode(false);
                  if (isMobile) setStatesOpen(false);
                  setSearchOpen(false);
                  onOpenComparison();
                }}
                title={`Compare with ${compareTargetLabel}`}
                type="button"
              >
                <CompareIcon className="size-3.5" />
                <span>Compare</span>
              </button>
            ) : null}
            {metadata.canUseLocalPreview ? (
              <button
                className="canvas-tool hidden h-7 shrink-0 border border-white/[0.08] lg:inline-flex"
                onClick={() => {
                  setCommentMode(false);
                  setSearchOpen(false);
                  setLocalPreviewOpen(true);
                }}
                title="Compare a screen with your local or test build"
                type="button"
              >
                <svg aria-hidden="true" className="size-3.5" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.4" viewBox="0 0 16 16"><rect height="9" rx="1.5" width="12" x="2" y="2.5" /><path d="M6 14h4M8 11.5V14" /></svg>
                <span>Local preview</span>
              </button>
            ) : null}
          </div>
        </div>

        <div aria-hidden="true" className="hidden flex-1 lg:block" />

        <div className="flex shrink-0 items-center gap-1">
          <div className="mr-1 hidden sm:block">
            <PresenceAvatars
              followers={presence.followers}
              following={followingUserId}
              onFollow={followViewer}
              screenNames={presenceScreenNames}
              versionId={metadata.selectedVersionId}
              versionLabels={presenceVersionLabels}
              viewers={presence.viewers}
            />
          </div>
          {/* Add version, Publish and Share sit together as one group: the things that change what others see. */}
          <div className="canvas-actiongroup">
          {dockPanels.addVersion ? (
            <>
              <AddVersionButton form={dockPanels.addVersion} handoffName={metadata.handoffName} />
              <span aria-hidden="true" className="canvas-actiongroup-divider hidden sm:block" />
            </>
          ) : null}
          {/* Rendered before the viewport is ready too, so the toolbar doesn't jump when it mounts. */}
          <CanvasToolbar
            scale={viewportControls?.scale ?? null}
            shareUrl={metadata.reviewHref}
            shareTitle={metadata.projectName + " · " + metadata.handoffName}
            sharingEndpoint={sharingEndpoint}
            publishEndpoint={sharingEndpoint ? `${sharingEndpoint}/publish` : null}
            publishVersionId={metadata.selectedVersionId}
            publishVersionLabel={metadata.versionLabel}
            latestVersionId={metadata.versions[0]?.id ?? metadata.selectedVersionId}
            publishedVersionId={metadata.publishedVersionId}
            pendingChanges={pendingRemovals.length}
            onReviewChanges={() => setPublishDialogOpen(true)}
            onZoomOut={() => viewportControls?.zoomOut()}
            onFit={() => viewportControls?.fitToFrame()}
            onZoomIn={() => viewportControls?.zoomIn()}
          />
          </div>
          <button
            aria-label={(detailsPanelVisible ? "Hide" : "Show") + " the details panel"}
            aria-pressed={detailsPanelVisible}
            className="canvas-tool"
            data-tour="details"
            onClick={toggleDetailsPanel}
            title={(detailsPanelVisible ? "Hide" : "Show") + " the details panel (⌘\\ hides both panels)"}
            type="button"
          >
            <PanelRightIcon />
          </button>
          <div
            className="relative"
            onKeyDown={(event) => {
              if (event.key !== "Escape" || !moreOpen) return;
              event.stopPropagation();
              setMoreOpen(false);
            }}
          >
            <button aria-expanded={moreOpen} aria-label="More" className="canvas-tool" data-tour={canCompare ? "compare-more" : undefined} onClick={() => setMoreOpen((current) => !current)} title="More" type="button">
              <MoreIcon />
            </button>
            {moreOpen ? (
              <>
                <button aria-label="Close menu" className="fixed inset-0 z-40 cursor-default" onClick={() => setMoreOpen(false)} tabIndex={-1} type="button" />
                <div className="dial-popover absolute right-0 top-10 z-50 w-56 p-1.5" role="menu">
                  {document.querySelector("[data-screen-view-host]") ? (
                    <button className="flex w-full items-center gap-2.5 rounded-[7px] px-2 py-2 text-left text-[12px] text-foreground hover:bg-white/[0.06] md:hidden" onClick={() => { setMoreOpen(false); window.dispatchEvent(new Event(showScreenViewEvent)); }} role="menuitem" type="button">
                      <svg aria-hidden="true" className="size-4 text-foreground-subtle" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.4" viewBox="0 0 16 16"><rect height="11" rx="1.5" width="7" x="4.5" y="2.5" /><path d="M2 6v4M14 6v4" /></svg>
                      <span className="flex-1">Screen by screen</span>
                    </button>
                  ) : null}
                  {/* Below desktop width the header has no room for these, so they live here. */}
                  {canCompare ? (
                    <button className="flex w-full items-center gap-2.5 rounded-[7px] px-2 py-2 text-left text-[12px] text-foreground hover:bg-white/[0.06] lg:hidden" onClick={() => { setMoreOpen(false); setCommentMode(false); if (isMobile) setStatesOpen(false); setSearchOpen(false); onOpenComparison(); }} role="menuitem" type="button">
                      <CompareIcon className="size-4 text-foreground-subtle" />
                      <span className="flex-1">Compare with {compareTargetLabel}</span>
                    </button>
                  ) : null}
                  {metadata.canUseLocalPreview ? (
                    <button className="flex w-full items-center gap-2.5 rounded-[7px] px-2 py-2 text-left text-[12px] text-foreground hover:bg-white/[0.06] phone-hidden lg:hidden" onClick={() => { setMoreOpen(false); setCommentMode(false); setSearchOpen(false); setLocalPreviewOpen(true); }} role="menuitem" type="button">
                      <svg aria-hidden="true" className="size-4 text-foreground-subtle" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.4" viewBox="0 0 16 16"><rect height="9" rx="1.5" width="12" x="2" y="2.5" /><path d="M6 14h4M8 11.5V14" /></svg>
                      <span className="flex-1">Local preview</span>
                    </button>
                  ) : null}
                  {canCompare || metadata.canUseLocalPreview ? <div aria-hidden="true" className={"mx-1 my-1 h-px bg-white/[0.06] lg:hidden" + (canCompare ? "" : " phone-hidden")} /> : null}
                  <button className="flex w-full items-center gap-2.5 rounded-[7px] px-2 py-2 text-left text-[12px] text-foreground hover:bg-white/[0.06]" onClick={() => { setMoreOpen(false); window.dispatchEvent(new Event(canvasTourEvent)); }} role="menuitem" type="button">
                    <svg aria-hidden="true" className="size-4 text-foreground-subtle" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.4" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.75" /><path d="m10.2 5.8-1.3 3.1-3.1 1.3 1.3-3.1Z" /></svg>
                    <span className="flex-1">Take the tour</span>
                  </button>
                  <button className="touch-hidden flex w-full items-center gap-2.5 rounded-[7px] px-2 py-2 text-left text-[12px] text-foreground hover:bg-white/[0.06]" onClick={() => { setMoreOpen(false); setShortcutsOpen(true); }} role="menuitem" type="button">
                    <KeyboardIcon className="size-4 text-foreground-subtle" />
                    <span className="flex-1">Keyboard shortcuts</span>
                    <kbd className="canvas-kbd">?</kbd>
                  </button>
                  {metadata.canManageIntegrations ? (
                    <button className="phone-hidden flex w-full items-center gap-2.5 rounded-[7px] px-2 py-2 text-left text-[12px] text-foreground hover:bg-white/[0.06]" onClick={() => { setMoreOpen(false); setPanelMode("mcp"); setCommentMode(false); setAnnotationMode(false); if (isMobile) { setStatesOpen(false); setMobilePanelOpenOverride(true); } }} role="menuitem" type="button">
                      <span aria-hidden="true" className="grid size-4 place-items-center font-mono text-[9px] text-foreground-subtle">AI</span>
                      <span className="flex-1">Connect an AI coding tool</span>
                    </button>
                  ) : null}
                  <div className="px-1 pt-1 [&>button]:w-full [&>button]:justify-start"><InstallAppButton /></div>
                </div>
              </>
            ) : null}
          </div>
        </div>
      </header>
      {shortcutsOpen ? <CanvasShortcuts onClose={() => setShortcutsOpen(false)} /> : null}
      {localPreviewOpen && metadata.canUseLocalPreview ? (
        <LocalPreviewOverlay
          workspaceId={workspaceId}
          handoffId={handoffId}
          frames={frames}
          selectedFrameId={selectedFrameId}
          onSelectFrame={selectFrame}
          onCommentOnScreen={commentOnScreen}
          onClose={closeLocalPreview}
        />
      ) : null}
      {publishDialogOpen && pendingRemovals.length ? (
        <PublishChangesDialog
          defaultVersionLabel={metadata.versions[0]?.versionLabel ?? metadata.versionLabel}
          takenVersionLabels={metadata.versions.map((version) => version.versionLabel)}
          onClose={() => setPublishDialogOpen(false)}
          onKeep={toggleRemoval}
          onPublish={publishChanges}
          removedScreens={pendingRemovals.map((id) => ({ id, name: screens.find((frame) => frame.id === id)?.name ?? id }))}
        />
      ) : null}
      {newerPublished ? (
        <div className="flex min-h-10 items-center justify-between gap-3 border-b border-border bg-surface px-4 py-2 text-[12px] text-foreground-muted">
          <p className="flex min-w-0 items-center gap-2"><span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warning" /><span className="truncate">You&apos;re viewing an older version. {newerPublished.versionId !== metadata.publishedVersionId ? "A newer version was just published" : "The published version is newer"}: <span className="font-medium text-foreground">{newerPublished.versionLabel}</span></span></p>
          <Link className="dial-button shrink-0 px-3 py-1.5 text-[12px]" href={versionHref(newerPublished.versionId)}>Open it</Link>
        </div>
      ) : null}
      {/* The change summary always shows when this version changed anything: it is the way into
          Review changes and List view, so it has no close button. */}
      {comparisonSummary && (
        comparisonSummary.changed > 0 || comparisonSummary.added > 0 || comparisonSummary.removed > 0 ||
        comparisonSummary.onlyInAfterCapture > 0 || comparisonSummary.onlyInBeforeCapture > 0 || comparisonSummary.changeCount > 0
      ) ? (
        <div aria-live="polite" className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border bg-surface px-4 py-2 text-[12px] text-foreground-muted">
          {(() => {
            const added = comparisonSummary.added + comparisonSummary.onlyInAfterCapture;
            const removed = comparisonSummary.removed + comparisonSummary.onlyInBeforeCapture;
            const stats = [
              { count: comparisonSummary.changed, label: "changed", tone: "text-warning" },
              { count: added, label: "new", tone: "text-success" },
              { count: removed, label: "removed", tone: "text-danger" },
            ].filter((stat) => stat.count > 0);
            const edits = comparisonSummary.changeCount;
            return (
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
                {/* The version being viewed is already in the picker above, so only the baseline is named here. */}
                <span className="inline-flex h-6 min-w-0 shrink items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.03] px-2.5 text-[11px] text-foreground-subtle" title={`Compared with v${comparisonSummary.earlierVersionLabel}`}>
                  <span className="shrink-0">Since</span>
                  <span className="truncate font-mono tabular-nums text-foreground-muted">v{comparisonSummary.earlierVersionLabel}</span>
                </span>
                {baselineChoice ? (
                  <button
                    className="inline-flex h-6 shrink-0 items-center rounded-full border border-white/[0.08] px-2.5 text-[11px] text-foreground-muted transition-colors hover:border-white/[0.16] hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                    onClick={baselineChoice.onToggle}
                    title={baselineChoice.sinceLastVisit ? `Show only what changed since v${baselineChoice.previousLabel}` : `Show everything that changed since you last looked (v${baselineChoice.lastVisitLabel})`}
                    type="button"
                  >
                    {baselineChoice.sinceLastVisit ? <>Since your last visit · <span className="ml-1 underline-offset-2 hover:underline">only v{baselineChoice.previousLabel}</span></> : <>Since your last visit (v{baselineChoice.lastVisitLabel})</>}
                  </button>
                ) : null}
                {stats.length ? (
                  <p aria-label="Changes in this version" className="flex items-center gap-2 whitespace-nowrap">
                    {stats.map((stat, index) => (
                      <span className="inline-flex items-center gap-2" key={stat.label}>
                        {index ? <span aria-hidden="true" className="text-foreground-subtle">·</span> : null}
                        <span>
                          <span className={"font-semibold tabular-nums " + stat.tone}>{stat.count}</span>
                          <span className="text-foreground-muted"> {stat.label}</span>
                        </span>
                      </span>
                    ))}
                  </p>
                ) : (
                  <span className="font-medium text-foreground">Screens changed</span>
                )}
                {edits ? (
                  <span className="hidden items-center gap-3 text-foreground-subtle sm:flex" title={formatComparisonChangeCount(edits, comparisonSummary.visualChangeCount)}>
                    <span aria-hidden="true" className="h-3.5 w-px bg-white/[0.1]" />
                    <span className="tabular-nums">{edits} {edits === 1 ? "edit" : "edits"}</span>
                  </span>
                ) : null}
              </div>
            );
          })()}
          <span className="flex shrink-0 items-center gap-1.5">
          {onOpenChangesList ? (
            <button className="dial-button shrink-0 px-3 py-1.5 text-[12px]" onClick={() => { setCommentMode(false); setSearchOpen(false); onOpenChangesList(); }} type="button">
              List view
            </button>
          ) : null}
          {features.versionCompare ? <span className="glow-ring shrink-0" data-tour="changes">
          <span aria-hidden="true" className="glow-ring-halo" />
          <span aria-hidden="true" className="glow-ring-spin" />
          <button
            className="capture-primary-action shrink-0 px-3 py-1.5 text-[12px]"
            onClick={() => {
              setCommentMode(false);
              if (isMobile) setStatesOpen(false);
              setSearchOpen(false);
              onOpenComparison();
            }}
            type="button"
          >
            Review changes
          </button>
          </span> : null}
          </span>
        </div>
      ) : null}

      <div className={"relative grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] overflow-hidden " + (statesOpen && detailsOpen ? "lg:grid-cols-[240px_minmax(0,1fr)_320px]" : statesOpen ? "lg:grid-cols-[240px_minmax(0,1fr)]" : detailsOpen ? "lg:grid-cols-[minmax(0,1fr)_320px]" : "lg:grid-cols-[minmax(0,1fr)]")}>
        {isMobile && statesOpen ? (
          <button
            aria-label="Close canvas side panel"
            className="absolute inset-0 z-20 cursor-default bg-black/35 lg:hidden"
            onClick={() => {
              setStatesOpen(false);
              setSearchOpen(false);
              setMobilePanelOpenOverride(false);
            }}
            type="button"
          />
        ) : null}
        {statesOpen ? (
          <div
            aria-label={searchOpen ? "Search screens" : "Snapshot screens"}
            aria-modal={isMobile && statesOpen ? true : undefined}
            className={"absolute inset-y-0 left-0 z-30 w-[min(260px,86vw)] shadow-2xl lg:static lg:z-auto lg:w-auto lg:shadow-none" + (layoutReady ? "" : " max-lg:hidden")}
            data-tour="screens"
            ref={screenPanelRef}
            role={isMobile && statesOpen ? "dialog" : undefined}
            tabIndex={isMobile ? -1 : undefined}
          >
            {isMobile ? (
              <div className="flex justify-end border-b border-border bg-surface px-2 py-1.5 lg:hidden">
                <button
                  aria-label="Close screens panel"
                  className="dial-button min-h-8 px-2.5 text-[11px]"
                  onClick={() => {
                    setStatesOpen(false);
                    setSearchOpen(false);
                    setMobilePanelOpenOverride(false);
                  }}
                  type="button"
                >
                  Close
                </button>
              </div>
            ) : null}
            {searchOpen ? (
              <nav aria-label="Search screens" className="flex h-full min-h-0 min-w-0 flex-col border-r border-border bg-surface text-foreground-muted">
                <div className="shrink-0 space-y-3 border-b border-border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      className="rounded-control px-2 py-1 text-[11px] text-foreground-muted hover:bg-surface-raised hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                      onClick={closeSearchPanel}
                      type="button"
                    >
                      ← Screens
                    </button>
                    <span className="font-mono text-[10px] text-foreground-subtle">{searchQuery.trim() ? `${searchResults.length === searchResultLimit ? searchResultLimit + "+" : searchResults.length} found` : "Search"}</span>
                  </div>
                  <input
                    autoFocus
                    ref={searchInputRef}
                    aria-activedescendant={activeSearchIndex >= 0 ? `handoff-search-result-${activeSearchIndex}` : undefined}
                    aria-autocomplete="list"
                    aria-controls={searchResults.length ? "handoff-search-results" : undefined}
                    aria-expanded={Boolean(searchResults.length)}
                    aria-label="Search screens, layers, text and colors"
                    className="h-9 w-full rounded-control border border-border bg-surface-muted px-2.5 text-[12px] text-foreground outline-none placeholder:text-foreground-muted focus:border-border-strong focus:bg-surface-raised focus:ring-2 focus:ring-foreground-subtle/40"
                    id="handoff-search-input"
                    onChange={(event) => {
                      setSearchQuery(event.target.value);
                      setActiveSearchIndex(-1);
                    }}
                    placeholder="Screens, layers, text, colors"
                    role="combobox"
                    type="search"
                    value={searchQuery}
                  />
                  <div aria-label="Search categories" className="flex gap-1 overflow-x-auto" role="group">
                    {(["All", "Screens", "Text", "Colors", "Elements"] as SearchCategory[]).map((category) => (
                      <button
                        aria-pressed={searchCategory === category}
                        className={"shrink-0 rounded-control px-2.5 py-1 text-[11px] " + (searchCategory === category ? "bg-surface-strong text-white" : "text-foreground-muted hover:bg-surface-raised hover:text-white")}
                        key={category}
                        onClick={() => {
                          setSearchCategory(category);
                          setActiveSearchIndex(-1);
                        }}
                        type="button"
                      >
                        {category}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto p-2">
                  {searchQuery.trim() ? (
                    searchResults.length ? (
                      <ul aria-label="Search results" className="space-y-0.5" id="handoff-search-results" role="listbox">
                        {searchResults.map((result, index) => (
                          <li
                            aria-selected={index === activeSearchIndex}
                            className={"cursor-pointer rounded-control px-3 py-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary " + (index === activeSearchIndex ? "bg-surface-strong text-white ring-1 ring-foreground-subtle" : "text-foreground hover:bg-surface-raised")}
                            id={`handoff-search-result-${index}`}
                            key={result.frame.id + (result.node?.sourceNodeId ?? "") + result.category + index}
                            onClick={() => {
                              setActiveSearchIndex(index);
                              // On phones the panel covers the canvas, so a pick closes it; elsewhere the search stays.
                              if (isMobile) selectSearchResult(result);
                              else previewSearchResult(result);
                            }}
                            onMouseDown={(event) => event.preventDefault()}
                            role="option"
                          >
                            <span className="block truncate text-[12px]">{result.node ? result.node.name || result.node.type : result.frame.name}</span>
                            <span className="mt-0.5 block truncate text-[11px] text-foreground-subtle">{result.node ? `${result.frame.name} · ${result.detail}` : result.detail}</span>
                            <span className="mt-1 block text-[10px] text-foreground-subtle">{result.category}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p aria-live="polite" className="px-2 py-3 text-[11px] text-foreground-subtle">No matching text, colors, or elements.</p>
                    )
                  ) : (
                    <p className="px-2 py-3 text-[11px] leading-5 text-foreground-subtle">Search captured text, colors, element names, and types.</p>
                  )}
                  {searchResults.length ? (
                    <button className="dial-button mt-2 min-h-8 w-full text-[11px]" onClick={copySearchHighlights} type="button">
                      Keep highlighted after closing
                    </button>
                  ) : null}
                </div>
                <footer aria-live="polite" className="shrink-0 border-t border-border px-3 py-2.5 text-[10px] text-foreground-subtle">
                  {activeSearchIndex >= 0 ? `${activeSearchIndex + 1} of ${searchResults.length} · ` : ""}Enter / ↓ next · ⇧Enter / ↑ previous · Esc close
                </footer>
              </nav>
            ) : (
              <FrameNavigator
                onScreenContextMenu={(frameId, point) => setScreenMenu({ kind: "screen", id: frameId, point })}
                onSectionContextMenu={(sectionId, point) => setScreenMenu({ kind: "section", id: sectionId, point })}
                frames={frames}
                activeFrameId={selectedFrameId}
                selectedScreenIds={screenSelection}
                onPickScreen={pickScreen}
                picking={canvasMode === "select"}
                onSelect={(frameId) => {
                  setScreenSelection(new Set());
                  selectFrame(frameId);
                  focusScreen(frameId);
                }}
                selectedNodeId={selectedNodeId}
                onSelectNode={selectNode}
                onOpenSearch={() => {
                  setSearchQuery("");
                  setSearchCategory("All");
                  setActiveSearchIndex(-1);
                  setSearchOpen(true);
                  setStatesOpen(true);
                  setMobilePanelOpenOverride(false);
                }}
                frameStatuses={frameStatuses}
                comparisonSummary={comparisonSummary}
                changedOnly={changedOnlyActive}
                onChangedOnlyChange={setChangedOnly}
                removal={canRemoveScreens ? {
                  onReview: () => setPublishDialogOpen(true),
                  removing: removingScreen,
                  selecting: removalSelecting,
                  picked: removalPicked,
                  onSelectingChange: (value) => {
                    setRemovalSelecting(value);
                    if (value) {
                      setCommentMode(false);
                      setAnnotationMode(false);
                    }
                  },
                  onPickedChange: updateDraft,
                } : undefined}
              />
            )}
          </div>
        ) : null}
        <div className="relative col-start-1 row-start-1 flex h-full min-h-0 min-w-0 lg:col-auto lg:row-auto" data-details-sheet={isMobile && mobilePanelOpen ? "" : undefined}>
        {/* Figma-style floating bar: canvas tools, overlays and zoom, kept off the top nav. */}
        <div aria-label="Canvas tools" className="canvas-floatbar" role="toolbar">
          <button
            aria-pressed={statesOpen}
            className="canvas-tool shrink-0 lg:hidden"
            data-tour="screens"
            id="canvas-mobile-screens-toggle"
            onClick={toggleScreensPanel}
            title={(statesOpen ? "Hide" : "Show") + " the screens panel (⌘\\ hides both panels)"}
            type="button"
          >
            <PanelLeftIcon />
            <span className="sr-only">Screens</span><span className="font-mono text-[10px] text-foreground-subtle">{screens.length}</span>
          </button>
          <span aria-hidden="true" className="canvas-floatbar-divider lg:hidden" />
          <div aria-label="Canvas mode" className="canvas-toolgroup shrink-0" data-tour="modes" role="group">
            <button aria-pressed={canvasMode === "view" && !commentMode && !canvasTool} className="canvas-tool" onClick={() => { setCanvasTool(null); setCommentMode(false); setCanvasModeOverride("view"); }} title="View: pan without selecting (V). Hold Alt to inspect" type="button">
              <HandIcon /><span className="sr-only">View</span>
            </button>
            {features.elementInspection ? (
              <button aria-pressed={canvasMode === "inspect" && !commentMode && !canvasTool} className="canvas-tool" onClick={() => { setCanvasTool(null); setCommentMode(false); setCanvasModeOverride("inspect"); setPanelMode("inspect"); }} title="Inspect: select elements (I)" type="button">
                <InspectIcon /><span className="sr-only">Inspect</span>
              </button>
            ) : null}
            <button aria-pressed={canvasMode === "select" && !commentMode && !canvasTool} className="canvas-tool" onClick={() => { setCanvasTool(null); setCommentMode(false); setAnnotationMode(false); setCanvasModeOverride("select"); }} title="Select screens: drag a box over them, Shift to add more (S)" type="button">
              <CursorIcon /><span className="sr-only">Select screens</span>
            </button>
            {metadata.canComment ? (
              <button
                aria-pressed={commentMode}
                className="canvas-tool"
                onClick={() => {
                  setCanvasTool(null);
                  setAnnotationMode(false);
                  setPendingPoint(null);
                  setCommentThreadOpen(false);
                  setPanelMode("comments");
                  setDetailsOpen(true);
                  setCommentMode((current) => !current);
                }}
                title="Comment: click the canvas to place one (C)"
                type="button"
              >
                <CommentIcon /><span className="sr-only">Comment</span>
              </button>
            ) : null}
            <button aria-pressed={canvasTool === "eyedropper"} className="canvas-tool" onClick={() => chooseCanvasTool("eyedropper")} title="Eyedropper: click a pixel to copy its colour and see the nearest token (E)" type="button">
              <EyedropperIcon /><span className="sr-only">Eyedropper</span>
            </button>
            <button aria-pressed={canvasTool === "draw"} className="canvas-tool" onClick={() => chooseCanvasTool("draw")} title="Draw: private pen, highlighter and notes only you see, then snapshot to the clipboard (P)" type="button">
              <AnnotateIcon /><span className="sr-only">Draw</span>
            </button>
            <button aria-pressed={canvasTool === "measure"} className="canvas-tool" onClick={() => chooseCanvasTool("measure")} title="Measure: drag between two points for the distance; snaps to screen edges, Shift keeps it straight (R)" type="button">
              <MeasureIcon /><span className="sr-only">Measure</span>
            </button>
            {metadata.canAnnotate ? (
              <button aria-pressed={canvasTool === "flow"} className="canvas-tool" onClick={() => { setFlowsVisible(true); chooseCanvasTool("flow"); }} title="Flow: click a screen, then the screen it leads to, to draw an arrow everyone sees (F)" type="button">
                <FlowIcon /><span className="sr-only">Flow</span>
              </button>
            ) : null}
          </div>
          <span aria-hidden="true" className="canvas-floatbar-divider" />
          <div aria-label="Overlays" className="canvas-toolgroup shrink-0" role="group">
            <button
              aria-pressed={outlinesVisible}
              className="canvas-tool"
              onClick={() => {
                setCanvasModeOverride("inspect");
                setPanelMode("inspect");
                setOutlinesVisible((current) => !current);
              }}
              title="Outline every element (O)"
              type="button"
            >
              <OutlineIcon /><span className="max-xl:sr-only">Outlines</span>
            </button>
            <button
              aria-label="Toggle Figma layout grids"
              aria-pressed={layoutGridsVisible && hasLayoutGrids}
              className="canvas-tool"
              disabled={!hasLayoutGrids}
              onClick={() => setLayoutGridsVisible((current) => !current)}
              title={hasLayoutGrids ? "Layout grids (G)" : "No layout grids in this capture"}
              type="button"
            >
              <GridIcon /><span className="max-xl:sr-only">Grids</span>
            </button>
            <button aria-pressed={rulersVisible} className="canvas-tool" onClick={() => setRulersVisible((current) => !current)} title="Rulers: drag a guide out of a ruler; guides are private to you (⇧R)" type="button">
              <RulerIcon /><span className="sr-only">Rulers</span>
            </button>
            {flows.flowCount ? (
              <button aria-pressed={flowsVisible} className="canvas-tool" onClick={() => { if (canvasTool === "flow") setCanvasTool(null); setFlowsVisible((current) => !current); }} title={`${flowsVisible ? "Hide" : "Show"} the flow arrows between screens`} type="button">
                <FlowIcon /><span className="sr-only">Flow arrows</span><span className="canvas-tool-count">{flows.flowCount}</span>
              </button>
            ) : null}
            {hasChangeHighlights ? (
              <button
                aria-pressed={showChanges}
                className="canvas-tool"
                data-tour="changes"
                onClick={() => setShowChanges((current) => !current)}
                title={`${showChanges ? "Hide" : "Show"} the highlights on what changed since ${comparisonSummary?.earlierVersionLabel ?? "the previous version"} (D)`}
                type="button"
              >
                <ChangesIcon /><span className="max-xl:sr-only">Changes</span>
                {changeCount ? <span className="canvas-tool-count">{changeCount}</span> : null}
              </button>
            ) : null}
            {showChanges && changedNodeIds.length ? (
              <span className="flex items-center">
                <button aria-label="Previous change" className="canvas-tool canvas-tool-icon" onClick={() => stepChangeRef.current(-1)} title="Previous change (⇧[)" type="button">
                  <svg aria-hidden="true" className="size-3.5" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 16 16"><path d="M10 3.5 5.5 8l4.5 4.5" /></svg>
                </button>
                <button aria-label="Next change" className="canvas-tool canvas-tool-icon" onClick={() => stepChangeRef.current(1)} title="Next change (⇧])" type="button">
                  <svg aria-hidden="true" className="size-3.5" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 16 16"><path d="M6 3.5 10.5 8 6 12.5" /></svg>
                </button>
              </span>
            ) : null}
          </div>
          <span aria-hidden="true" className="canvas-floatbar-divider" />
          <ZoomControls
            scale={viewportControls?.scale ?? null}
            onZoomOut={() => viewportControls?.zoomOut()}
            onFit={() => viewportControls?.fitToFrame()}
            onZoomIn={() => viewportControls?.zoomIn()}
            tourId="navigate"
          />
          <span aria-hidden="true" className="canvas-floatbar-divider touch-hidden" />
          <button
            aria-haspopup="dialog"
            aria-label="Keyboard shortcuts"
            className="canvas-tool canvas-tool-icon touch-hidden"
            onClick={() => setShortcutsOpen(true)}
            title="Keyboard shortcuts (?)"
            type="button"
          >
            <svg aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.4" viewBox="0 0 16 16">
              <rect height="9" rx="1.75" width="13" x="1.5" y="3.5" />
              <path d="M4.25 6.25h.01M6.75 6.25h.01M9.25 6.25h.01M11.75 6.25h.01M4.25 8.25h.01M11.75 8.25h.01M5.75 10.25h4.5" />
            </svg>
          </button>
        </div>
        <CopyNotice />
        {motion.panel}
        {followedViewer ? (
          <>
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-20 border-2" style={{ borderColor: presenceColor(followedViewer.userId) }} />
            <div className="absolute left-1/2 top-3 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full py-1 pl-3 pr-1 text-xs font-medium text-white shadow-lg" role="status" style={{ backgroundColor: presenceColor(followedViewer.userId) }}>
              <span>Following {firstName(followedViewer.name) || "them"}</span>
              <button className="rounded-full bg-black/20 px-2 py-0.5 hover:bg-black/30 focus-visible:outline-2 focus-visible:outline-white" onClick={stopFollowing} title="Stop following (Esc)" type="button">Stop</button>
            </div>
          </>
        ) : null}
        {screenMenu ? (
          <CanvasContextMenu
            items={screenMenu.kind === "section" ? sectionMenuItems(screenMenu.id) : screenMenuItems(screenMenu.id)}
            label={screenMenu.kind === "section" ? "Section actions" : "Screen actions"}
            onClose={closeScreenMenu}
            point={screenMenu.point}
          />
        ) : null}
        <CanvasViewport
          onScreenContextMenu={(frameId, point) => setScreenMenu({ kind: "screen", id: frameId, point })}
          onSectionContextMenu={(sectionId, point) => setScreenMenu({ kind: "section", id: sectionId, point })}
          frame={visualFrame}
          overviewOrigin={overviewOrigin}
          onUserMove={followingUserId ? stopFollowing : undefined}
          interactionMode={removalSelecting ? "select" : canvasTool ? "view" : canvasMode}
          pointerTool={canvasTool === "draw" ? markup.pointerTool : canvasTool === "eyedropper" ? eyedropper.pointerTool : canvasTool === "measure" ? measure.pointerTool : canvasTool === "flow" ? flows.pointerTool : null}
          layerOverlay={layerOverlay}
          viewOverlay={guides.overlay}
          onPointerPageMove={presence.onPointerPageMove}
          screens={canvasScreens}
          selectedScreenIds={removalSelecting ? undefined : screenSelection}
          onMarqueeSelect={(frameIds, additive) => {
            // In the list's removal Select mode the box marks screens for removal, and only ever adds,
            // so a stray drag can't drop marks already made.
            if (canRemoveScreens && removalSelecting) {
              if (frameIds.length) updateDraft(mergeMarqueeSelection(removalPicked, frameIds, true));
              return;
            }
            setScreenSelection((current) => mergeMarqueeSelection(current, frameIds, additive));
          }}
          changedOnly={changedOnlyActive}
          selectedFrameId={selectedFrameId}
          frameStatuses={frameStatuses}
          canCompare={canCompare}
          onCompareScreen={compareFrame}
          outlinesVisible={outlinesVisible}
          layoutGridsVisible={layoutGridsVisible && hasLayoutGrids}
          highlightedNodeIds={highlightedNodeIds}
          searchHighlight={searchHighlight}
          changedNodeIds={showChanges ? changedNodeIds : []}
          changesVisible={showChanges}
          viewMemoryKey={`${handoffId}:${metadata.selectedVersionId}:${visualFrame.id}`}
          focusRequest={focusRequest}
          compareNodeId={compareNodeSummary && compareNodeSummary.sourceNodeId !== selectedNodeId ? compareNodeSummary.sourceNodeId : null}
          detailsDrawerOpen={isMobile && mobilePanelOpen}
          onCompareNode={(nodeId) => {
            if (!selectedNodeId) {
              selectNode(nodeId);
              return;
            }
            setCompareNodeId(nodeId === selectedNodeId ? null : nodeId);
          }}
          showResolvedPins={showResolvedPins}
          visibleCommentIds={threadFilter}
          selectedNodeId={selectedNodeId}
          onSelectNode={selectNode}
          onSelectFrame={(frameId, event) => {
            // The list's removal Select mode marks screens instead of opening them.
            if (canRemoveScreens && removalSelecting) {
              toggleRemoval(frameId);
              return;
            }
            // Shift-click adds a screen to the selection (or takes it out) in any tool, as in Figma.
            // The Select tool picks with a plain click too.
            if (event?.shiftKey || canvasMode === "select") {
              pickScreen(frameId, Boolean(event?.shiftKey));
              return;
            }
            setScreenSelection(new Set());
            selectFrame(frameId);
          }}
          pickedFrameIds={canRemoveScreens ? new Set(pendingRemovals) : undefined}
          pickingFrames={removalSelecting}
          annotations={annotations}
          selectedAnnotationId={selectedAnnotationId}
          annotationMode={annotationMode}
          onSelectAnnotation={selectAnnotation}
          onPlaceAnnotation={placeAnnotation}
          comments={comments}
          selectedCommentId={selectedCommentId}
          commentMode={commentMode}
          onSelectComment={selectComment}
          onPlaceComment={placeComment}
          commentPopover={{
            pendingPoint: metadata.canComment ? pendingPoint : null,
            threadOpen: commentThreadOpen,
            canWrite: metadata.canComment,
            canResolve: metadata.canComment,
            onCreate: createComment,
            onReply: replyToComment,
            onResolve: resolveComment,
            onClose: () => {
              setPendingPoint(null);
              setCommentThreadOpen(false);
            },
          }}
          onViewportChange={setViewportControls}
        />
        {canvasTool === "draw" ? (
          <MarkupBar
            color={markup.color}
            count={markup.count}
            onClear={markup.clear}
            onColor={markup.setColor}
            onDone={() => setCanvasTool(null)}
            onSnapshot={() => void markup.snapshot(selectedFrame)}
            noteKind={markup.noteKind}
            onNoteKind={markup.setNoteKind}
            onTip={markup.setTip}
            onUndo={() => markup.undo()}
            tip={markup.tip}
          />
        ) : selectedScreens.length && !removalSelecting ? (
          <ScreenSelectionBar
            allScreens={screens}
            canCopyImage={features.copyImage}
            canExport={features.assetExport}
            onAddMotion={motion.canAdd && selectedScreens.length === 1 ? () => motion.startAdd(selectedScreens[0].id) : undefined}
            onClear={() => setScreenSelection(new Set())}
            screens={selectedScreens}
            zipName={metadata.handoffName + " screens"}
          />
        ) : null}
        {features.assetExport ? <AssetBoxDock /> : null}
        </div>
        <aside
          aria-label="Handoff details"
          
          className={"min-h-0 min-w-0 flex-col overflow-hidden border-l border-border bg-surface " + (mobilePanelOpen ? "absolute inset-x-0 bottom-0 z-30 flex h-[58%] w-full rounded-t-[14px] border-l-0 border-t shadow-[0_-12px_32px_rgb(0_0_0/0.45)] sm:inset-y-0 sm:left-auto sm:right-0 sm:h-auto sm:w-[min(400px,62vw)] sm:rounded-none sm:border-l sm:border-t-0 sm:shadow-2xl lg:static lg:h-auto lg:rounded-none lg:z-auto lg:w-auto lg:border-l lg:shadow-none" : "hidden lg:static") + (detailsOpen ? " lg:flex" : " lg:hidden")}
          ref={detailsPanelRef}
          role={isMobile && mobilePanelOpen ? "dialog" : undefined}
          tabIndex={isMobile && mobilePanelOpen ? -1 : undefined}
        >
          {/* On phones and tablets Close shares the tab row instead of taking a row of its own. */}
          <div className="flex shrink-0 items-center">
          <div className="canvas-tabs min-w-0 flex-1" role="tablist" aria-label="Details panels">
            {([
              ["inspect", "Inspect", InspectIcon, null],
              ["comments", "Comments", CommentIcon, openCommentCount || null],
              ["annotations", "Notes", NoteIcon, annotations.length || null],
              ...(dockPanels.version ? [["version", "Versions", VersionIcon, null] as const] : []),
              ...(metadata.team ? [["info", "Info", InfoIcon, null] as const] : []),
            ] as const).map(([mode, label, TabIcon, count]) => (
              <button
                aria-label={count ? `${label} (${count})` : label}
                aria-selected={panelMode === mode}
                className="canvas-tab"
                key={mode}
                onClick={() => {
                  setPanelMode(mode);
                  setPanelMoreOpen(false);
                  setCommentMode(false);
                  setAnnotationMode(false);
                  if (mode === "inspect") setCanvasModeOverride("inspect");
                  if (isMobile) setMobilePanelOpenOverride(true);
                }}
                role="tab"
                title={label}
                type="button"
              >
                <TabIcon aria-hidden="true" className="size-3.5 shrink-0" />
                <span className="canvas-tab-label">{label}</span>
                {count ? <span className="canvas-tab-count">{count}</span> : null}
              </button>
            ))}
            {(() => {
              const extras = ([
                ["agent", "Agent handoff", Boolean(metadata.canManageIntegrations && metadata.reviewHref && metadata.versionIsPublished)],
                ["local", "Local preview", metadata.canUseLocalPreview && isMobile && !isPhone],
                ["mcp", "AI coding tool (MCP)", metadata.canManageIntegrations && !isPhone],
              ] as const).filter(([, , visible]) => visible);
              if (!extras.length) return null;
              const activeExtra = extras.find(([mode]) => mode !== "local" && mode === panelMode);
              return (
                <div className="relative flex shrink-0">
                  <button aria-expanded={panelMoreOpen} aria-label={activeExtra ? `${activeExtra[1]} (more panels)` : "More panels"} aria-selected={Boolean(activeExtra)} className="canvas-tab canvas-tab-more" onClick={() => setPanelMoreOpen((current) => !current)} role="tab" title={activeExtra ? activeExtra[1] : "More panels"} type="button">
                    <svg aria-hidden="true" className="size-4" fill="currentColor" viewBox="0 0 16 16"><circle cx="3.5" cy="8" r="1.25" /><circle cx="8" cy="8" r="1.25" /><circle cx="12.5" cy="8" r="1.25" /></svg>
                  </button>
                  {panelMoreOpen ? (
                    <>
                      <button aria-label="Close menu" className="fixed inset-0 z-40 cursor-default" onClick={() => setPanelMoreOpen(false)} tabIndex={-1} type="button" />
                      <div className="dial-popover absolute right-0 top-11 z-50 w-52 p-1.5" role="menu">
                        {extras.map(([mode, label]) => (
                          <button
                            className="flex w-full items-center rounded-[7px] px-2 py-2 text-left text-[12px] text-foreground hover:bg-white/[0.06]"
                            key={mode}
                            onClick={() => {
                              setPanelMoreOpen(false);
                              if (mode === "local") {
                                setLocalPreviewOpen(true);
                                return;
                              }
                              setPanelMode(mode);
                              setCommentMode(false);
                              setAnnotationMode(false);
                              if (isMobile) setMobilePanelOpenOverride(true);
                            }}
                            role="menuitem"
                            type="button"
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </>
                  ) : null}
                </div>
              );
            })()}
          </div>
          {isMobile && mobilePanelOpen ? (
            <button
              aria-label="Close details panel"
              className="mr-2.5 mt-1.5 grid size-9 shrink-0 place-items-center rounded-control text-foreground-subtle hover:bg-surface-raised hover:text-foreground lg:hidden"
              onClick={() => setMobilePanelOpenOverride(false)}
              title="Close"
              type="button"
            >
              <svg aria-hidden="true" className="size-4" fill="none" viewBox="0 0 16 16"><path d="m4 4 8 8m0-8-8 8" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" /></svg>
            </button>
          ) : null}
          </div>
          {panelMode === "annotations" ? (
            <CanvasAnnotationsPanel key={`${selectedAnnotationId ?? "new"}:${pendingAnnotationPoint?.frameId ?? ""}:${pendingAnnotationPoint?.x ?? ""}:${pendingAnnotationPoint?.y ?? ""}`} annotations={annotations} screenNames={{ [overviewCanvasFrameId]: "Canvas", ...Object.fromEntries(screens.map((screen) => [screen.id, screen.name])) }} selectedAnnotationId={selectedAnnotationId} pendingPoint={pendingAnnotationPoint} placing={annotationMode} canEdit={metadata.canAnnotate} hasSelectedScreen={Boolean(selectedFrame)} error={annotationError} onSelect={selectAnnotation} onStartPlacement={() => { setCommentMode(false); setSelectedAnnotationId(null); setPendingAnnotationPoint(null); setAnnotationMode(true); }} onPlaceAtSelectedScreen={annotateSelectedScreen} onCancel={() => { setAnnotationMode(false); setPendingAnnotationPoint(null); setSelectedAnnotationId(null); }} onCreate={createAnnotation} onUpdate={updateAnnotation} onDelete={deleteAnnotation} />
          ) : panelMode === "comments" ? (
          <div className="min-h-0 flex-1 overflow-y-auto p-3" data-comment-list>
            <CommentThread
              comments={comments}
              frames={frames}
              pendingPoint={null}
              selectedCommentId={selectedCommentId}
              error={commentError}
              openCount={openCommentCount}
              canWrite={metadata.canComment}
              canResolve={metadata.canComment}
              commentIdentity={metadata.commentIdentity}
              hasSelectedScreen={Boolean(selectedFrame)}
              showResolvedPins={showResolvedPins}
              commentMode={commentMode}
              onCreate={createComment}
              onReply={replyToComment}
              onResolve={resolveComment}
              onSelect={selectComment}
              onPlaceAtSelectedScreen={commentOnSelectedScreen}
              onStartComment={() => {
                if (!screens.length) return;
                if (commentMode) {
                  setCommentMode(false);
                  setPendingPoint(null);
                } else {
                  setPendingPoint(null);
                  setCommentMode(true);
                }
              }}
              onToggleResolvedPins={setShowResolvedPins}
              filter={commentFilter}
              onFilterChange={viewerId ? setCommentFilter : undefined}
              visibleThreadIds={threadFilter}
            />
          </div>
          ) : panelMode === "version" && dockPanels.version ? (
            <div className="min-h-0 flex-1 overflow-y-auto p-3">{dockPanels.version}</div>
        ) : panelMode === "info" && metadata.team ? (
          <ProjectInfoPanel projectName={metadata.projectName} handoffName={metadata.handoffName} team={metadata.team} />
        ) : panelMode === "mcp" ? (
          <McpConnectionPanel workspaceId={workspaceId} canManageIntegrations={metadata.canManageIntegrations} />
        ) : panelMode === "agent" && metadata.reviewHref && metadata.versionIsPublished ? (
          <AgentHandoffPanel input={{
            workspaceId,
            projectId,
            handoffId,
            versionId: metadata.selectedVersionId,
            versionLabel: metadata.versionLabel,
            contentHash: metadata.contentHash,
            source: metadata.source,
            sourceRevisionId: metadata.sourceRevisionId,
            releaseNote: metadata.releaseNote,
            reviewHref: metadata.reviewHref,
            integrationHref: `/integrations`,
            canManageIntegrations: metadata.canManageIntegrations,
            versions: metadata.versions,
            frames,
            initialFrameId: selectedFrameId,
            initialNodeId: selectedNodeId,
            frameNodes: frameDetails.nodesFor,
            ensureFrameNodes,
          }} />
        ) : panelMode === "inspect" ? (
          <ElementInspector
            frame={selectedFrame ?? overviewFrame}
            selectedNode={detailedSelectedNode}
            frameNodes={selectedFrameNodes}
            pendingNode={selectedNode && !detailedSelectedNode ? { name: selectedNode.name, type: selectedNode.type, detailStatus: frameDetails.statusFor(selectedNode.sourceFrameId) } : null}
            frameCount={screens.length}
            totalNodeCount={screens.reduce((count, frame) => count + frame.nodes.length, 0)}
            comments={selectedNode ? comments.filter((comment) => comment.sourceNodeId === selectedNode.sourceNodeId) : []}
            canComment={metadata.canComment}
            canCompare={canCompare}
            onCompare={compareSelectedFrame}
            onAddComment={() => commentOnSelectedElement()}
            compareNode={detailedCompareNode}
            onClearCompare={() => setCompareNodeId(null)}
            onFindColor={findColor}
            nodeChanges={selectedNodeChanges}
            earlierVersionLabel={comparisonSummary?.earlierVersionLabel ?? null}
            onCommentWithDraft={(draft) => commentOnSelectedElement(draft)}
            onSelectNode={selectNode}
            onCopyLink={() => navigator.clipboard?.writeText(window.location.href)}
            inspecting={canvasMode === "inspect"}
            canInspect={features.elementInspection}
            canExport={features.assetExport}
            onRemoveScreen={canRemoveScreens && selectedFrame?.kind === "frame" ? () => toggleRemoval(selectedFrame.id) : undefined}
            screenMarkedForRemoval={Boolean(selectedFrame && removalPicked.has(selectedFrame.id))}
            removingScreen={removingScreen}
            motion={(() => {
              const screenId = selectedFrame?.kind === "frame" ? selectedFrame.id : null;
              if (!screenId) return null;
              const nodeId = detailedSelectedNode?.sourceNodeId ?? null;
              const count = nodeId ? motion.clipsForNode(nodeId).length : motion.clipCountFor(screenId);
              const firstForNode = nodeId ? motion.clipsForNode(nodeId)[0]?.id ?? null : null;
              return { count, onPlay: () => motion.play(screenId, firstForNode), onAdd: motion.canAdd ? () => motion.startAdd(screenId, nodeId) : undefined };
            })()}
          />
          ) : null}
        </aside>
      </div>
      {removalDialog}
      <CanvasTour canComment={metadata.canComment} canShare={Boolean(sharingEndpoint)} />
    </div>
    </CommentMediaProvider>
    </AssetBoxProvider>
  );
}
