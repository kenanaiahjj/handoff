import { captureFigmaCanvas } from "./capture";
import { pluginUpdatePageUrl } from "./plugin-version";
import { isAccount, isConnectPageUrl } from "./plugin-account";
import type { CaptureErrorMessage, CaptureProgressMessage, CaptureReadyMessage } from "./types";

declare const __ASBIR_HANDOFF_ORIGIN__: string;

figma.showUI(__html__, { width: 430, height: 720, themeColors: true });

/** Opened from the "Capture to Handoff" button in the properties panel: capture right away. */
let relaunchPending = figma.command === "capture";

/** What's selected (or on the page), so the panel can say what a capture will include. */
function postSelection() {
  let frames = 0;
  let sections = 0;
  let layers = 0;
  for (const node of figma.currentPage.selection) {
    if (node.type === "SECTION") sections += 1;
    else if (node.type === "FRAME" || node.type === "COMPONENT" || node.type === "COMPONENT_SET" || node.type === "INSTANCE") frames += 1;
    else layers += 1;
  }
  let pageFrames = 0;
  let pageSections = 0;
  for (const node of figma.currentPage.children) {
    if (node.type === "SECTION") pageSections += 1;
    else if (node.type === "FRAME" || node.type === "COMPONENT" || node.type === "COMPONENT_SET") pageFrames += 1;
  }
  figma.ui.postMessage({
    type: "selection",
    frames,
    sections,
    layers,
    pageName: figma.currentPage.name,
    pageFrames,
    pageSections,
    pageCount: figma.root.children.length,
  });
}
figma.on("selectionchange", postSelection);
figma.on("currentpagechange", postSelection);

figma.ui.onmessage = async (message: unknown) => {
  if (!message || typeof message !== "object") return;
  const data = message as { type?: unknown; scope?: unknown; captureAllTopLevel?: unknown; excludedTopLevelSections?: unknown; layerAssetMode?: unknown };
  if (data.type === "open-update") {
    figma.openExternal(pluginUpdatePageUrl(__ASBIR_HANDOFF_ORIGIN__));
    return;
  }
  if (await handleAccountMessage(message as Record<string, unknown>)) return;
  if (data.type !== "capture" || (data.scope !== "selected" && data.scope !== "page" && data.scope !== "file")) return;
  const scope = data.scope;
  const captureAllTopLevel = data.captureAllTopLevel === true;
  const layerAssetMode = data.layerAssetMode === "raster" || data.layerAssetMode === "none" ? data.layerAssetMode : "recommended";
  const excludedTopLevelSections = scope === "page" && Array.isArray(data.excludedTopLevelSections)
    ? [...new Set(data.excludedTopLevelSections.filter((name): name is string => typeof name === "string").map((name) => name.trim()).filter(Boolean))]
    : scope === "selected" && captureAllTopLevel && Array.isArray(data.excludedTopLevelSections)
      ? [...new Set(data.excludedTopLevelSections.filter((name): name is string => typeof name === "string").map((name) => name.trim()).filter(Boolean))]
    : [];
  try {
    const result = await captureFigmaCanvas(scope, (status) => {
      const progress: CaptureProgressMessage = { type: "capture-progress", message: status };
      figma.ui.postMessage(progress);
    }, excludedTopLevelSections, captureAllTopLevel, layerAssetMode);
    const ready: CaptureReadyMessage = { type: "capture-ready", ...result, scope, captureAllTopLevel, excludedTopLevelSections };
    figma.ui.postMessage(ready);
  } catch (error) {
    const failure: CaptureErrorMessage = {
      type: "capture-error",
      message: error instanceof Error ? error.message : "Figma could not capture this canvas.",
    };
    figma.ui.postMessage(failure);
  }
};

/** Sign-in lives in Figma's client storage (this computer only); the last destination is kept per file. */
const accountKey = "asbir-account";
function destinationKey() {
  return `asbir-destination:${figma.fileKey ?? figma.root.name}`;
}
function scopeKey() {
  return `asbir-capture-scope:${figma.fileKey ?? figma.root.name}`;
}
const captureScopes = ["selected", "page-merge", "page", "file"];

async function handleAccountMessage(data: Record<string, unknown>) {
  if (data.type === "open-sign-in") {
    if (isConnectPageUrl(data.url, __ASBIR_HANDOFF_ORIGIN__)) figma.openExternal(data.url as string);
    return true;
  }
  if (data.type === "account-load") {
    const [account, destination, scope] = await Promise.all([
      figma.clientStorage.getAsync(accountKey).catch(() => null),
      figma.clientStorage.getAsync(destinationKey()).catch(() => null),
      figma.clientStorage.getAsync(scopeKey()).catch(() => null),
    ]);
    figma.ui.postMessage({
      type: "account-loaded",
      account: isAccount(account) ? account : null,
      destination: destination ?? null,
      scope: captureScopes.includes(scope) ? scope : null,
      relaunch: relaunchPending,
    });
    relaunchPending = false;
    postSelection();
    return true;
  }
  if (data.type === "scope-save") {
    if (typeof data.scope === "string" && captureScopes.includes(data.scope)) await figma.clientStorage.setAsync(scopeKey(), data.scope).catch(() => undefined);
    return true;
  }
  if (data.type === "uploaded") {
    // Adds "Capture to Handoff" to the properties panel (shown when nothing is selected), so the next
    // capture is one click with the same project and scope. Needs edit access; viewers just skip it.
    try {
      figma.root.setRelaunchData({ capture: "Capture again with the last project and scope" });
    } catch {
      // Read-only file.
    }
    return true;
  }
  if (data.type === "account-save") {
    if (data.account === null) await figma.clientStorage.deleteAsync(accountKey).catch(() => undefined);
    else if (isAccount(data.account)) await figma.clientStorage.setAsync(accountKey, data.account).catch(() => undefined);
    return true;
  }
  if (data.type === "destination-save") {
    if (data.destination && typeof data.destination === "object") await figma.clientStorage.setAsync(destinationKey(), data.destination).catch(() => undefined);
    return true;
  }
  return false;
}
