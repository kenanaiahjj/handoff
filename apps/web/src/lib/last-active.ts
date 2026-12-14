export const dayMs = 24 * 60 * 60 * 1000;

/** The "Dates" preference: "2h ago" style, or the exact date. */
export type DateFormat = "relative" | "absolute";

/** "Dec 4, 2:30 PM", or "Dec 4, 2025" outside this year; without the time when `time` is false. */
export function formatExactDate(value: string | number, { time = true, now = Date.now() }: { time?: boolean; now?: number } = {}) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Unknown";
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  const day = date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: sameYear ? undefined : "numeric" });
  if (!time || !sameYear) return day;
  return `${day}, ${date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

/** "Today", "3 days ago", "Mar 4": how long since someone last used the app (or the date, when preferred). */
export function formatLastActive(iso: string | null, now = Date.now(), dateFormat: DateFormat = "relative") {
  if (!iso) return "Never signed in";
  const time = new Date(iso).getTime();
  if (!Number.isFinite(time)) return "Unknown";
  if (dateFormat === "absolute") return formatExactDate(time, { time: false, now });
  const days = Math.floor((now - time) / dayMs);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 30) return `${days} days ago`;
  return new Date(time).toLocaleDateString(undefined, { month: "short", day: "numeric", year: days > 330 ? "numeric" : undefined });
}
