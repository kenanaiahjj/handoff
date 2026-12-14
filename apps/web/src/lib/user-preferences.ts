/**
 * One person's preferences: how Asbir behaves for them, saved on their account (table
 * `user_preference`, plus Slack in `notification_preference`) and cached in localStorage.
 * Shared by the server and the browser: the keys, the values each one allows and its default.
 *
 * Keys are flat ("canvas.screensPanel"), so saving one is a shallow merge. Unknown keys are dropped
 * and a value that isn't allowed falls back to the default, so an old or tampered cache can't break
 * anything. Only values that differ from the default are stored.
 */

export const measureUnits = ["px", "pt", "dp", "rem"] as const;
export type MeasureUnit = (typeof measureUnits)[number];

export const slackPreferences = ["all", "mentions", "off"] as const;
export type SlackPreference = (typeof slackPreferences)[number];

/** How the Slack choice reads wherever it's offered (Preferences, the notifications menu). */
export const slackOptions: Array<{ value: SlackPreference; label: string; detail: string }> = [
  { value: "all", label: "All updates", detail: "New versions and mentions" },
  { value: "mentions", label: "Mentions only", detail: "When someone @mentions you" },
  { value: "off", label: "Off", detail: "No notifications" },
];

export const remBaseRange = { min: 8, max: 32 } as const;

export type UserPreferences = {
  /** How lengths show in the inspector. */
  measureUnit: MeasureUnit;
  /** Root font size used to turn px into rem. */
  remBase: number;
  /** Side panels and change highlights a handoff opens with (desktop). */
  "canvas.screensPanel": boolean;
  "canvas.detailsPanel": boolean;
  "canvas.showChanges": boolean;
  /** Projects as cards (folders) or a dense list on the home pages. */
  homeView: "folders" | "list";
  /** "reduce" turns animations down even when the system doesn't ask for it. */
  motion: "system" | "reduce";
  /** "2h ago" or the exact date and time. */
  dateFormat: "relative" | "absolute";
  /** Slack messages: everything, only @mentions, or none. Stored in notification_preference. */
  "notifications.slack": SlackPreference;
};

export type PreferenceKey = keyof UserPreferences;

export const defaultPreferences: UserPreferences = {
  measureUnit: "px",
  remBase: 16,
  "canvas.screensPanel": true,
  "canvas.detailsPanel": true,
  "canvas.showChanges": true,
  homeView: "folders",
  motion: "system",
  dateFormat: "relative",
  "notifications.slack": "all",
};

const oneOf = <T extends string>(values: readonly T[]) => (value: unknown): value is T => typeof value === "string" && (values as readonly string[]).includes(value);
const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";

const validators: { [K in PreferenceKey]: (value: unknown) => value is UserPreferences[K] } = {
  measureUnit: oneOf(measureUnits),
  remBase: (value): value is number => typeof value === "number" && Number.isInteger(value) && value >= remBaseRange.min && value <= remBaseRange.max,
  "canvas.screensPanel": isBoolean,
  "canvas.detailsPanel": isBoolean,
  "canvas.showChanges": isBoolean,
  homeView: oneOf(["folders", "list"] as const),
  motion: oneOf(["system", "reduce"] as const),
  dateFormat: oneOf(["relative", "absolute"] as const),
  "notifications.slack": oneOf(slackPreferences),
};

export const preferenceKeys = Object.keys(defaultPreferences) as PreferenceKey[];

export function isPreferenceKey(key: string): key is PreferenceKey {
  return Object.hasOwn(validators, key);
}

export function isValidPreference<K extends PreferenceKey>(key: K, value: unknown): value is UserPreferences[K] {
  return validators[key](value);
}

/** The known keys with allowed values from anything (a request body, a stored row, a cache). */
export function sanitizePreferences(input: unknown): Partial<UserPreferences> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const clean: Partial<Record<PreferenceKey, unknown>> = {};
  for (const [key, value] of Object.entries(input)) {
    if (isPreferenceKey(key) && isValidPreference(key, value)) clean[key] = value;
  }
  return clean as Partial<UserPreferences>;
}

/** Every preference: the stored ones that are valid, the default for the rest. */
export function resolvePreferences(stored: unknown): UserPreferences {
  return { ...defaultPreferences, ...sanitizePreferences(stored) };
}

/** Only the values that differ from the default (what gets stored). */
export function compactPreferences(preferences: Partial<UserPreferences>): Partial<UserPreferences> {
  const compact: Partial<Record<PreferenceKey, unknown>> = {};
  for (const [key, value] of Object.entries(sanitizePreferences(preferences))) {
    if (value !== defaultPreferences[key as PreferenceKey]) compact[key as PreferenceKey] = value;
  }
  return compact as Partial<UserPreferences>;
}

/** The browser's copy of the account's choices (only the non-default ones). */
export const preferencesCacheKey = "asbir.preferences";

/** Inline script for <head>: marks <html> before the first paint so nothing animates when it shouldn't. */
export const motionBootScript = `try{var p=JSON.parse(localStorage.getItem(${JSON.stringify(preferencesCacheKey)})||"{}");if(p&&p.motion==="reduce")document.documentElement.dataset.motion="reduce"}catch(e){}`;
