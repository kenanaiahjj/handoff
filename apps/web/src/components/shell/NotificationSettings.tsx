"use client";

import Link from "next/link";
import { useEffect } from "react";
import { loadAccountPreferences, setPreference, usePreference } from "@/src/client/preferences";
import { slackOptions } from "@/src/lib/user-preferences";
import { PushToggle } from "./PushToggle";

/**
 * What to be notified about (Slack and push follow the same choice), plus push for this device.
 * The same setting as on the Preferences page, which this links to.
 */
export function NotificationSettings() {
  const value = usePreference("notifications.slack");

  useEffect(() => {
    // Already known on workspace pages; elsewhere this fetches it once.
    void loadAccountPreferences();
  }, []);

  return (
    <div className="px-1 py-1">
      <p className="px-1.5 pb-1.5 text-[11px] font-medium uppercase tracking-[0.05em] text-foreground-subtle" id="slack-notifications-label">
        Notify me about
      </p>
      <div aria-labelledby="slack-notifications-label" className="space-y-0.5" role="radiogroup">
        {slackOptions.map((option) => {
          const selected = value === option.value;
          return (
            <button
              aria-checked={selected}
              className="flex w-full items-center gap-2.5 rounded-[7px] px-2 py-1.5 text-left transition-colors hover:bg-surface-inset"
              key={option.value}
              onClick={() => void setPreference("notifications.slack", option.value)}
              role="radio"
              type="button"
            >
              <span aria-hidden="true" className={"grid size-3.5 shrink-0 place-items-center rounded-full border " + (selected ? "border-foreground" : "border-border-strong")}>
                {selected ? <span className="size-1.5 rounded-full bg-foreground" /> : null}
              </span>
              <span className="min-w-0">
                <span className="block text-[12px] text-foreground">{option.label}</span>
                <span className="block text-[11px] text-foreground-subtle">{option.detail}</span>
              </span>
            </button>
          );
        })}
      </div>
      <PushToggle />
      <div className="mt-1 border-t border-white/[0.06] px-1 pt-1">
        <Link className="flex h-8 items-center justify-between rounded-[7px] px-1.5 text-[12px] text-foreground-muted transition-colors hover:bg-surface-inset hover:text-foreground" href="/profile#preferences">
          All preferences
          <svg aria-hidden="true" className="size-3.5" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" viewBox="0 0 16 16"><path d="m6 3.5 4.5 4.5L6 12.5" /></svg>
        </Link>
      </div>
    </div>
  );
}
