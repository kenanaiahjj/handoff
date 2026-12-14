"use client";

import { getPreferences, setPreference, usePreference } from "../../client/preferences";
import { formatPixelValue } from "../../lib/format-pixel-value";
import { measureUnits, type MeasureUnit } from "../../lib/user-preferences";

/**
 * How lengths are shown in the inspector. Figma works in points at 1x, so pt (iOS) and dp (Android)
 * are the same numbers as px with a different unit; rem divides by the root size (Preferences, 16 px
 * by default). Both are saved with the person's preferences.
 */
export { measureUnits, type MeasureUnit };

export function getMeasureUnit(): MeasureUnit {
  return getPreferences().measureUnit;
}

export function setMeasureUnit(unit: MeasureUnit) {
  void setPreference("measureUnit", unit);
}

const read = () => getMeasureUnit();
const readRemBase = () => getPreferences().remBase;

/** The chosen unit; re-renders when it or the rem base changes (here, in another tab or from the account). */
export function useMeasureUnit() {
  usePreference("remBase");
  return usePreference("measureUnit");
}

/** A captured px length shown in the chosen unit, for example "16 pt" or "1 rem". */
export function formatLength(value: number, unit: MeasureUnit = read(), remBase = readRemBase()) {
  if (!Number.isFinite(value)) return "—";
  if (unit === "rem") {
    const rem = Math.round((value / remBase) * 1000) / 1000;
    return `${Object.is(rem, -0) ? 0 : rem} rem`;
  }
  return `${formatPixelValue(value)} ${unit}`;
}

/** Same, without the unit suffix (for tight spots that already label the unit). */
export function formatLengthNumber(value: number, unit: MeasureUnit = read(), remBase = readRemBase()) {
  return formatLength(value, unit, remBase).replace(/\s\S+$/, "");
}
