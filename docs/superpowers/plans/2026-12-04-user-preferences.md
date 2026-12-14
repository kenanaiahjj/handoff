# User preferences

**Goal:** Give each person one place to set how Asbir behaves for them, saved on their account so it follows them across browsers and devices.

**Decisions (2026-12-04):**
- Saved on the account (DB), with localStorage kept as an instant cache.
- v1 covers four groups: inspector, canvas defaults, notifications, look & motion.
- Lives as a **Preferences** pane on the Profile page, not a new nav item.

## What exists today

| Choice | Where it's stored now | Code |
| --- | --- | --- |
| Inspector unit px/pt/dp/rem | localStorage `asbir-measure-unit` | `src/components/canvas/measure-unit.ts` |
| Screens panel / details panel / show changes | localStorage `asbir.canvas.*` | `HandoffCanvas.tsx:200` (`readCanvasPreference`) |
| Home view folders/list | localStorage `asbir-projects-view`, `asbir-home-view` | `ProjectGrid.tsx`, `ViewerHome.tsx` |
| Sidebar collapsed | localStorage `asbir.workspace.sidebar` | `SidebarToggle.tsx` |
| Slack all / mentions / off | DB `notification_preference.slack` | `services/notification-preferences.ts`, `/api/me/notifications` |
| Push on/off | DB push subscriptions (per device) | `/api/me/push`, `NotificationSettings.tsx` |
| Timezone | DB `user_about.timezone` (profile field) | `ProfileForm.tsx` |

Not preferences (stay in localStorage, per handoff/device): open tabs, last screen, guides, markup drafts, draft removals, local preview URL, tour/nudge/what's-new dismissals, dev wave bar.

## v1 preferences

| Key | Values | Default | Used by |
| --- | --- | --- | --- |
| `measureUnit` | px, pt, dp, rem | px | Inspector, measurements |
| `remBase` | 8–32 | 16 | `formatLength` rem conversion (today hardcoded 16) |
| `canvas.screensPanel` | bool | true | HandoffCanvas on open (desktop only; mobile still starts closed) |
| `canvas.detailsPanel` | bool | true | HandoffCanvas |
| `canvas.showChanges` | bool | true | HandoffCanvas change highlights |
| `homeView` | folders, list | folders | ProjectGrid + ViewerHome |
| `motion` | system, reduce | system | `data-motion="reduce"` on `<html>`, CSS hooks onto existing reduced-motion rules |
| `dateFormat` | relative, absolute | relative | `lib/last-active.ts` and other date labels |
| `notifications.slack` | all, mentions, off | all | existing column, moved into the same UI |

Sidebar collapsed stays per-device (it depends on screen size).

## Data model

One table, a JSON column, so adding a preference later needs no migration:

```sql
-- supabase/migrations/2026120xxxxxxx_user_preferences.sql
CREATE TABLE user_preference (
  user_id text PRIMARY KEY REFERENCES "user" (id) ON DELETE CASCADE,
  prefs jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at text NOT NULL
);
ALTER TABLE user_preference ENABLE ROW LEVEL SECURITY;
```

- Only non-default values are stored; missing keys mean default.
- Slack stays in `notification_preference` (other services query it by email); the API reads/writes both so the UI sees one object.
- Validation lives in one shared schema `src/lib/user-preferences.ts` (keys, allowed values, defaults) used by server and client. Unknown keys are dropped, bad values fall back to the default.

## Server

- `src/server/services/user-preferences.ts`: `getPreferences(userId)` (merged with defaults), `updatePreferences(userId, patch)` (validated merge, `jsonb ||`).
- `GET/PATCH /api/me/preferences`. PATCH takes a partial object; returns the full merged result.
- `/api/me/notifications` keeps working (Figma plugin / older clients), backed by the same service.

## Client

- `src/client/preferences.ts`: a small store built like `measure-unit.ts` (`useSyncExternalStore`):
  - First paint: read the localStorage cache, so nothing flickers.
  - Server-rendered pages pass the account's preferences into `WorkspaceShell`, which seeds the store and overwrites the cache, so a new browser picks up the account's choices.
  - `setPreference(key, value)`: update store + cache immediately, PATCH in the background (debounced), revert + toast on failure.
  - Cross-tab sync via the `storage` event (as today).
- Replace the scattered reads:
  - `measure-unit.ts` becomes a thin wrapper over the store (keep its exports so callers don't change).
  - `readCanvasPreference`/`writeCanvasPreference` in HandoffCanvas read/write the store. Toggling a panel on the canvas also saves it as the default (same behaviour as today, just synced).
  - ProjectGrid / ViewerHome view toggle uses `homeView`.
- **Migration of existing local values:** on first load with no account row, push whatever is in the old localStorage keys up once, then mark migrated. Nobody loses their current setup.

## UI: Preferences pane on Profile

Under the profile form, a second `workspace-pane` titled **Preferences**, saving on change (no Save button, small "Saved" tick), grouped:

1. **Inspector**: Units (segmented px / pt / dp / rem), Rem base (number, shown only when rem).
2. **Canvas**: "Open with screens panel", "Open with details panel", "Highlight changes" (switches).
3. **Notifications**: Slack (all / mentions / off), push on this device (existing toggle, labelled "this device").
4. **Look & motion**: Motion (match system / reduce), Dates (relative "2h ago" / exact), Home view (folders / list).

The existing NotificationSettings popover in the shell keeps working and links to "All preferences".

## Figma plugin

Per [[plugin-mirrors-app]], the plugin should read `measureUnit`/`remBase` from `/api/me/preferences` once signed in, so its numbers match the app. Small follow-up; not blocking v1.

## Steps

1. Shared schema + defaults (`src/lib/user-preferences.ts`) with unit tests (validation, unknown keys, bad values).
2. Migration + service + `GET/PATCH /api/me/preferences`; tests for merge and Slack passthrough. Apply prod migration via Supabase CLI.
3. Client store + seeding through `WorkspaceShell` + one-time localStorage import.
4. Move measure unit, canvas panels, home view onto the store; add `remBase`, `motion`, `dateFormat` wiring.
5. Preferences pane on Profile.
6. Verify in the browser: change in one browser, reload in a fresh profile, values follow; canvas opens with chosen panels; rem base changes inspector numbers.

## Risks / open points

- **Canvas toggles as defaults (decided 2026-12-04: keep saving):** opening or closing a panel on the canvas keeps saving it as the default, now on the account. Every toggle writes to the account, so debounce the PATCH.
- **Review links / signed-out viewers** have no account: they fall back to localStorage only, as now.
- **Reduce motion override** needs the CSS reduced-motion blocks to also match `[data-motion="reduce"]`; check JS animations that read `matchMedia` too.
