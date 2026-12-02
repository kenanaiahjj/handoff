"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/** A time in the viewer's own time zone (the server would otherwise render it in UTC). */
export function LocalTime({ iso, format }: { iso: string; format: "time" | "day" | "ago" }) {
  const text = useSyncExternalStore(
    subscribe,
    () => {
      const date = new Date(iso);
      if (format === "time") return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
      if (format === "ago") return timeAgo(date.getTime(), Date.now());
      const today = new Date();
      const yesterday = new Date(today);
      yesterday.setDate(today.getDate() - 1);
      if (date.toDateString() === today.toDateString()) return "Today";
      if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
      return date.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
    },
    () => (format === "time" || format === "ago" ? "" : new Date(iso).toISOString().slice(0, 10)),
  );
  return <>{text}</>;
}

/** "just now", "5m", "2h", "3d", "4w", then the date. */
export function timeAgo(then: number, now: number) {
  const minutes = Math.max(0, Math.round((now - then) / 60000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  if (days < 35) return `${Math.round(days / 7)}w ago`;
  return new Date(then).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
