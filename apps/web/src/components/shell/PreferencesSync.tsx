"use client";

import { useEffect } from "react";
import { loadAccountPreferences, seedPreferences } from "@/src/client/preferences";
import type { UserPreferences } from "@/src/lib/user-preferences";

/**
 * Hands the account's preferences to the browser store. Server-rendered pages pass them in; pages
 * without them (the handoff canvas) fetch them, and signed-out viewers keep this browser's cache.
 */
export function PreferencesSync({ account }: { account?: { preferences: UserPreferences; saved: boolean } | null }) {
  useEffect(() => {
    if (account) seedPreferences(account);
    else void loadAccountPreferences();
  }, [account]);
  return null;
}
