import { captureFigmaCanvas } from "./capture";
import { pluginUpdatePageUrl } from "./plugin-version";
import { isAccount, isConnectPageUrl } from "./plugin-account";
import type { CaptureErrorMessage, CaptureProgressMessage, CaptureReadyMessage } from "./types";

declare const __ASBIR_HANDOFF_ORIGIN__: string;

figma.showUI(__html__, { width: 430, height: 720, themeColors: true });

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

async function handleAccountMessage(data: Record<string, unknown>) {
  if (data.type === "open-sign-in") {
    if (isConnectPageUrl(data.url, __ASBIR_HANDOFF_ORIGIN__)) figma.openExternal(data.url as string);
    return true;
  }
  if (data.type === "account-load") {
    const [account, destination] = await Promise.all([
      figma.clientStorage.getAsync(accountKey).catch(() => null),
      figma.clientStorage.getAsync(destinationKey()).catch(() => null),
    ]);
    figma.ui.postMessage({ type: "account-loaded", account: isAccount(account) ? account : null, destination: destination ?? null });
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
