"use client";

import { useSyncExternalStore } from "react";
import {
  compactPreferences,
  defaultPreferences,
  isValidPreference,
  resolvePreferences,
  preferencesCacheKey as cacheKey,
  sanitizePreferences,
  type PreferenceKey,
  type UserPreferences,
} from "../lib/user-preferences";

/**
 * This person's preferences in the browser. The account is the source of truth; localStorage is a
 * cache so the first paint already uses their choices. Signed-in pages seed the store from the
 * account (WorkspaceShell passes it in, other pages fetch it); changes save to the account in the
 * background. Signed-out viewers (review links) only have this browser's cache.
 */

const changeEvent = "asbir:preferences";
const saveDelayMs = 600;

/** Where these choices lived before they moved to the account. Read once, when there's no cache yet. */
const legacyKeys = {
  measureUnit: "asbir-measure-unit",
  screensPanel: "asbir.canvas.screensPanel",
  detailsPanel: "asbir.canvas.detailsPanel",
  showChanges: "asbir.canvas.showChanges",
  projectsView: "asbir-projects-view",
  homeView: "asbir-home-view",
} as const;

function storageGet(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** The choices this browser made before preferences were saved on the account. */
export function readLegacyPreferences(get: (key: string) => string | null = storageGet): Partial<UserPreferences> {
  const flag = (key: string) => {
    const value = get(key);
    return value === null ? undefined : value === "1";
  };
  // The reviewer home stored JSON ("\"list\""), the projects page a bare word.
  const view = (key: string) => get(key)?.replace(/"/g, "");
  const homeView = view(legacyKeys.projectsView) ?? view(legacyKeys.homeView);
  return sanitizePreferences({
    measureUnit: get(legacyKeys.measureUnit) ?? undefined,
    "canvas.screensPanel": flag(legacyKeys.screensPanel),
    "canvas.detailsPanel": flag(legacyKeys.detailsPanel),
    "canvas.showChanges": flag(legacyKeys.showChanges),
    homeView: homeView === "list" ? "list" : homeView === undefined ? undefined : "folders",
  });
}

function readCache(): UserPreferences {
  const raw = storageGet(cacheKey);
  if (raw === null) return resolvePreferences(readLegacyPreferences());
  try {
    return resolvePreferences(JSON.parse(raw));
  } catch {
    return { ...defaultPreferences };
  }
}

function writeCache(preferences: UserPreferences) {
  try {
    localStorage.setItem(cacheKey, JSON.stringify(compactPreferences(preferences)));
  } catch {
    // Storage blocked (private window): the choice lasts until the page reloads.
  }
}

let current: UserPreferences | null = null;
/** What the account has, as far as we know; a failed save goes back to it. */
let confirmed: UserPreferences | null = null;
let signedIn = false;
let pending: Partial<UserPreferences> = {};
let pendingWaiters: Array<(saved: boolean) => void> = [];
let saveTimer: number | undefined;

/** Every preference, right now. */
export function getPreferences(): UserPreferences {
  if (!current) {
    current = typeof window === "undefined" ? { ...defaultPreferences } : readCache();
  }
  return current;
}

/** `data-motion="reduce"` on <html> turns animations down (see globals.css). */
function applyToDocument(preferences: UserPreferences) {
  if (typeof document === "undefined") return;
  if (preferences.motion === "reduce") document.documentElement.dataset.motion = "reduce";
  else delete document.documentElement.dataset.motion;
}

function replace(next: UserPreferences, { cache = true } = {}) {
  current = next;
  if (cache) writeCache(next);
  applyToDocument(next);
  window.dispatchEvent(new Event(changeEvent));
}

function subscribe(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    // Another tab changed something: take it from the cache.
    if (event.key !== cacheKey) return;
    current = readCache();
    applyToDocument(current);
    onChange();
  };
  window.addEventListener(changeEvent, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(changeEvent, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** One preference; re-renders when it changes (here, in another tab, or from the account). */
export function usePreference<K extends PreferenceKey>(key: K): UserPreferences[K] {
  return useSyncExternalStore(subscribe, () => getPreferences()[key], () => defaultPreferences[key]);
}

async function sendPatch(patch: Partial<UserPreferences>) {
  const response = await fetch("/api/me/preferences", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!response.ok) throw new Error(`Saving preferences failed (${response.status})`);
  return (await response.json()) as { preferences: UserPreferences; saved: boolean };
}

async function flush() {
  saveTimer = undefined;
  const patch = pending;
  const waiters = pendingWaiters;
  pending = {};
  pendingWaiters = [];
  if (!Object.keys(patch).length) return waiters.forEach((resolve) => resolve(true));
  try {
    const result = await sendPatch(patch);
    confirmed = resolvePreferences(result.preferences);
    waiters.forEach((resolve) => resolve(true));
  } catch {
    // Put back what the account still has, unless the person has changed it again since.
    const now = getPreferences();
    const reverted = { ...now };
    for (const key of Object.keys(patch) as PreferenceKey[]) {
      if (now[key] === patch[key] && !(key in pending)) (reverted as Record<PreferenceKey, unknown>)[key] = (confirmed ?? defaultPreferences)[key];
    }
    replace(reverted);
    waiters.forEach((resolve) => resolve(false));
    void import("../components/shell/Toaster")
      .then(({ showErrorToast }) => showErrorToast("Couldn't save your preferences. Try again."))
      .catch(() => undefined);
  }
}

/**
 * Changes one preference here at once and saves it to the account shortly after (several quick
 * changes, like toggling panels, go in one request). Resolves true once saved (or straight away
 * when signed out, where only this browser keeps it), false if saving failed and it was put back.
 */
export function setPreference<K extends PreferenceKey>(key: K, value: UserPreferences[K]): Promise<boolean> {
  if (!isValidPreference(key, value)) return Promise.resolve(false);
  const now = getPreferences();
  if (now[key] === value && !(key in pending)) return Promise.resolve(true);
  replace({ ...now, [key]: value });
  pending = { ...pending, [key]: value };
  // Not seeded yet (or signed out): kept here, sent once the account is known.
  if (!signedIn) return Promise.resolve(true);
  scheduleSave();
  return new Promise((resolve) => pendingWaiters.push(resolve));
}

function scheduleSave() {
  if (saveTimer !== undefined) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void flush(), saveDelayMs);
}

/**
 * Takes the account's preferences (from the server-rendered page or a fetch). When the account has
 * saved some, they win over this browser. When it hasn't yet, this browser's choices (including the
 * ones from before preferences moved to the account) are pushed up once, so nobody loses their setup.
 */
export function seedPreferences(account: { preferences: unknown; saved: boolean }) {
  signedIn = true;
  const fromAccount = resolvePreferences(account.preferences);
  if (account.saved) {
    confirmed = fromAccount;
    // Changes made in the last moment and not yet sent stay on top.
    replace({ ...fromAccount, ...pending });
    if (Object.keys(pending).length) scheduleSave();
    return;
  }

  const local = getPreferences();
  const localChoices = compactPreferences(local);
  delete localChoices["notifications.slack"];
  pending = {};
  confirmed = fromAccount;
  // Slack always comes from the account; the rest of this browser's setup stays.
  replace({ ...local, "notifications.slack": fromAccount["notifications.slack"] });
  if (!Object.keys(localChoices).length) return;
  void sendPatch(localChoices)
    .then((result) => {
      confirmed = resolvePreferences(result.preferences);
    })
    .catch(() => {
      // Try again on the next page load; the choices stay in this browser meanwhile.
    });
}

/** For pages outside the workspace shell (the handoff canvas): fetch the account's preferences once. */
let loading: Promise<void> | null = null;
export function loadAccountPreferences() {
  if (signedIn) return Promise.resolve();
  loading ??= fetch("/api/me/preferences", { cache: "no-store" })
    .then(async (response) => {
      // Signed out (a review link): this browser's cache is all there is.
      if (!response.ok) return;
      seedPreferences((await response.json()) as { preferences: unknown; saved: boolean });
    })
    .catch(() => undefined);
  return loading;
}

/** True when animations should be turned down: the person chose it, or their system asks for it. */
export function prefersReducedMotion() {
  if (typeof window === "undefined") return false;
  return getPreferences().motion === "reduce" || Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}
