---
name: push-to-handoff
description: Put every screen of a web app's codebase on an Asbir Handoff canvas, and bring that canvas up to date when asked. Renders the real app, creates the handoff the first time, then adds a version that shows what changed. Use when the user asks to push, send, sync, update or refresh an app's screens in Handoff, or to create a handoff from code with no Figma file. Web apps only.
---

# Put a codebase's screens in Handoff

The goal is one canvas in Handoff that shows **every screen of the app**, brought up to date whenever the user asks. You find the screens and judge the result; scripts render them and check that none is missing.

Push only when the user asks. Their request to push or update is the go-ahead for the whole flow, so don't stop to confirm each step, and don't end your turn with a list of problems you could fix. The job is done when the version is in Handoff. Stop earlier only where something below says to.

`SKILL_DIR` is the folder this file is in. Use its absolute path. Run the commands from the app's folder: the one with its `package.json`, also in a monorepo. Use a temporary folder outside the app for output (`TMP` below).

**In a sandbox** (Codex, for example), starting the app, opening a browser and uploading need permission to run outside it. Ask for that on the first such command instead of working around a failure.

## Before you start

- **Handoff tools.** You need `start_screen_upload` and `finish_screen_upload` from the Handoff MCP server. If the server is connected without them, the user isn't an owner or designer there, or that Handoff hasn't been updated yet. If it isn't connected, tell the user how to add it: `claude mcp add --transport http --scope user asbir-handoff <handoff address>/api/mcp` and then `/mcp`, or `codex mcp add asbir-handoff --url <handoff address>/api/mcp` and then `codex mcp login asbir-handoff`. Check this first, so that you don't render everything for nothing.
- **Scripts.** They need Node 22 or later. If `SKILL_DIR/node_modules` is missing, run `npm install --prefix SKILL_DIR`. If a script says the browser is missing, run `SKILL_DIR/node_modules/.bin/playwright install chromium` (over 100 MB, so tell the user).

## 1. Find every screen

```sh
node SKILL_DIR/scripts/capture.mjs --check
```

This lists the routes in the code and which of them `.handoff/screens.json` leaves out (`missing`), and the screens whose page no longer exists (`gone`). Without that file, everything is missing. Then:

- **First time:** create `.handoff/screens.json`, with at least one screen for every route.
- **Update:** add screens for new routes, and delete the `gone` ones, except a screen that shows the not-found page on purpose. Look at what changed in the code since the last push (`git diff` from `lastPush.revision`) for new states on existing routes. Keep all other entries as they are.

Routes are the minimum. Read each page's code for states that look different, and add a screen for each one that matters: empty, loading, error, success, signed out, each tab, and each step of a flow such as checkout.

`overlays` lists the dialogs, sheets and drawers in the code. Each one needs a screen where it is open, reached with `actions`; the render step fails if one never appeared. `hints.dialogMarkup` names files with more dialogs inside them. `states` lists components named after a state, such as the `SuccessScreen` a form ends on, and works the same way: each has to appear in some screen. If the app has no routes, list every view it can show.

```json
{
  "app": "Shop",
  "baseUrl": "http://localhost:5173",
  "viewport": { "width": 1440, "height": 900 },
  "time": "2026-01-15T10:00:00Z",
  "handoff": { "projectId": null, "handoffId": null },
  "screens": [
    { "id": "home", "name": "Home", "path": "/", "group": "Shopping" },
    { "id": "orders.empty", "name": "Orders · Empty", "path": "/orders", "group": "Orders",
      "mocks": [{ "url": "**/api/orders", "json": [] }], "waitFor": "text=No orders yet" },
    { "id": "orders.cancel", "name": "Orders · Cancel dialog", "path": "/orders", "group": "Orders",
      "actions": [{ "click": "text=Cancel order" }, { "waitFor": "role=dialog" }] }
  ],
  "skip": [
    { "route": "/dev/*", "why": "Internal test pages, not part of the product" },
    { "route": "src/components/LegacyModal.tsx", "why": "Nothing opens it any more" }
  ]
}
```

- **`id` is permanent.** Handoff follows a screen between versions by it. Never change or reuse one, even if the route or name changes.
- **`name`** is unique and written for a designer: "Orders · Empty", not "OrdersPage" or an id with capitals.
- **`group`** is the row on the canvas. Use the app's own areas or user flows, never a leftover group such as "App" or "Other", and list screens in the order people meet them.
- **`use`** applies shared settings from the top-level `presets`, such as `"presets": { "member": { "mobile": true, "viewport": { "width": 390, "height": 844 }, "localStorage": { … } } }` and `"use": "member"` (or a list). Use presets for each audience and sign-in instead of repeating settings.
- **`path`** of a dynamic route needs a real value from the app's own data: `/orders/1042`, not `/orders/:id`. A route that opens a panel on another page needs `"allowRedirect": true`.
- **`viewport`**: use the size the app is designed for. For a phone app, use `{ "width": 390, "height": 844 }` with `"mobile": true`.
- **`skip`** is only for routes that aren't product screens, links that lead nowhere, and dialogs or states nothing can reach. Use the route, file or state exactly as `missing` shows it; a final `/*` covers everything under it, and a file covers the states in it. Being hard to capture isn't a reason. Tell the user what you skipped.

Settings for the whole file: `presets`, `scale` (image sharpness: 1, 1.5, 2 or 3, default 2), `time` (the date the app sees), `locale`, `timezone`, `basePath`, `root` (the folder to search for routes, default the one above `.handoff`). These can be set for the whole file or one screen: `viewport`, `colorScheme`, `storageState` (a Playwright sign-in file), `localStorage`, `sessionStorage`, `hide`, `mocks`.

Settings for one screen:

| Setting | What it does |
| --- | --- |
| `mobile` | Touch phone mode |
| `fullPage` | `true` (default) captures the whole page, with bottom bars at its end; with a dialog open it captures the window. `false` always captures the window |
| `shows` | Files of dialogs this screen shows, such as `["src/ShareDialog.tsx"]`. Only needed if the render step can't tell, as in apps that don't use React |
| `waitFor` | A selector that must be visible before the capture |
| `actions` | In order: `click`, `hover`, `waitFor` (a selector), `fill` and `select` (`[selector, value]`), `press` (a key), `wait` (ms), `upload` (the selector of a file input, which gets a sample picture, or `[selector, file]` with a file next to `screens.json`) |
| `mocks` | Answers requests matching `url`: `json` or `body`, `status`, `method`, or `hang: true` for a loading state |
| `hide` | Selectors to blank out, such as chat widgets and developer tools. Their space stays |
| `allowRedirect`, `expectStatus` | Accept a redirect, or an error status such as 404 for the not-found page |

**Keep unchanged screens unchanged.** Any visible difference counts as a change. The scripts freeze the clock, random numbers and animations, and ignore tiny drawing differences; you handle the data, with seeded or mocked data rather than a live backend. Never change `time`, `scale` or a viewport between versions without a reason.

**Screens behind a sign-in.** Never type a real password or put one in `screens.json`. Use the app's seeded local test account, `localStorage`, or a mock. Otherwise ask the user to sign in themselves and save the session with `SKILL_DIR/node_modules/.bin/playwright open --save-storage=.handoff/session.json <address>`, set `"storageState": "session.json"`, and add `session*.json` to `.handoff/.gitignore`.

## 2. Render

Start the app if it isn't running. If its port is taken, check that what answers is this app, and if not, use another port with `--base-url` (the pictures still show the address in `baseUrl`, so leave that as it is). Then:

```sh
node SKILL_DIR/scripts/capture.mjs --out TMP/screens.zip --preview TMP/preview
```

A large app takes a few minutes. The summary says what to do next:

- **`problem`, `failed` or `missing` has something in it:** nothing was packaged. Fix those screens and run again; `--only <id>,<id> --preview TMP/preview` renders a few at a time. `missing` can now include pages found through links (`linkedFrom`), dialogs that were never open (`overlay`), and states that never appeared (`state`). Reach them the way a person would, with `actions` (fill in the form and submit it), `localStorage` or `mocks`. An entry that belongs to something you skipped gets its own `skip` with the same reason. Then render again, and repeat until the package is made: a `missing` entry is work to do, not a reason to end. Never drop a screen to get past a failure: Handoff would report it as removed. Only stop if the same screen still fails after several different attempts, and then tell the user what you tried.
- **`upToDate` is true:** no screen changed since the last push. Tell the user the canvas is already current, and stop.
- **Otherwise, look at the pictures.** The first time, open every file in `contactSheets`, which show the top of tall pages, and any screen that seems wrong at full size (`TMP/preview/<id>.png`). On an update, open each screen in `changes.changed` and `changes.added` at full size instead; if a shared part such as the menu changed most of them, a few of those and the contact sheets will do. Check that each shows what its name says, with no spinner, error page, missing image, leftover dialog or cookie banner. Fix and render again until they're right.
- **Act on `warnings`.** For a screen that looks exactly like another one, fix what it shows or remove the duplicate. For one that keeps changing, use `hide` or a mock if you can; otherwise push anyway and mention it. For a dialog that scrolls, give new screens a taller `viewport`, but leave screens that are already in Handoff as they are. Warnings are never a reason to stop.
- **Compare `changes` with the code.** If a screen changed and shouldn't have, find out why before pushing. If nearly every screen changed but the code didn't, this skill's own scripts were probably updated since the last push: check a few pictures, push, and say so.
- If you see real people's personal data, stop and tell the user.

## 3. Push

1. **Where.** If `handoff.handoffId` is set, this is a new version of it. Otherwise call `list_projects`: use the project the user named or the one that clearly matches the app, and ask if neither fits. You can't create a project.
2. **Label and note.** Use plain numbers, `1.0` then `1.1` (Handoff adds the "v"), following on from the latest in `list_versions` (`projectId`, `handoffId`). Write the release note for designers: a few plain sentences on what changed on which screens.
3. Call `start_screen_upload` with `projectId`, `handoffId` or `handoffName`, `versionLabel`, `releaseNote`, and `sizeBytes` and `sha256` from the summary's `package`.
4. Upload the file to the returned address:

   ```sh
   curl --fail-with-body -sS -X PUT -H "Content-Type: application/zip" --data-binary @TMP/screens.zip "<uploadUrl>"
   ```

5. Call `finish_screen_upload` with the `uploadId`. If the answer is lost, call it again: it won't save a second version.
6. Record the push, so the next one updates the same canvas:

   ```sh
   node SKILL_DIR/scripts/record.mjs --package TMP/screens.zip --project <projectId> --handoff <handoffId> --version <versionId> --label <versionLabel>
   ```

## 4. Check and report

On an update, call `list_changed_screens` with `projectId`, `handoffId`, `fromVersionId` (the returned `previousVersionId`) and `toVersionId` (the returned `versionId`), and check that it agrees with `changes`.

Stop the app if you started it. Then tell the user:

- the link, the version label and how many screens it has
- which screens were changed, added or removed
- what you skipped and why, and any state you know of but couldn't capture
- that the version is a draft until they press **Publish** in Handoff
- to commit `.handoff/` (its `.gitignore` leaves out pictures and sign-ins), so that the next update works from any computer
