/**
 * Finds the routes an app's code declares, and checks that the screens list covers them. The AI decides
 * what to capture; this is the part that doesn't depend on it noticing everything.
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const ignoredDirectories = new Set(["node_modules", "dist", "build", "out", "coverage", "public", "static", "test", "tests", "__tests__", "__mocks__", "e2e", "stories", "storybook-static", "vendor"]);
const sourceFile = /\.(tsx?|jsx?|mjs|mdx|vue|svelte|astro)$/;
const testFile = /\.(test|spec|stories|d)\.[a-z]+$/;

async function listFiles(root, directory = "") {
  const files = [];
  for (const entry of await readdir(path.join(root, directory), { withFileTypes: true })) {
    const name = path.posix.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!entry.name.startsWith(".") && !ignoredDirectories.has(entry.name)) files.push(...await listFiles(root, name));
    } else if (sourceFile.test(entry.name) && !testFile.test(entry.name)) files.push(name);
  }
  return files;
}

/** `[id]`, `$id` and `:id` all become `:id`; catch-alls become `*id`, or `*id?` when they may be empty. */
function segment(value) {
  let match;
  if ((match = /^\[\[\.\.\.(.+)\]\]$/.exec(value))) return `*${match[1]}?`;
  if ((match = /^\[\.\.\.(.+)\]$/.exec(value))) return `*${match[1]}`;
  if ((match = /^\[(.+)\]$/.exec(value))) return `:${match[1]}`;
  if (value === "$" || value === "*") return "*rest?";
  if ((match = /^\$(.+)$/.exec(value))) return `:${match[1]}`;
  return value.startsWith(":") ? value.replace(/\(.*\)$/, "") : value;
}
const toPattern = (segments) => `/${segments.filter(Boolean).map(segment).join("/")}`;

/** Folder-based routes of Next, SvelteKit, Nuxt and Astro. Null when the file isn't a page. */
function fileRoute(file, frameworks) {
  const parts = file.split("/");
  const name = parts.at(-1);
  const inside = (folder) => {
    const at = parts.indexOf(folder);
    return at === -1 ? null : parts.slice(at + 1, -1);
  };
  if (frameworks.next) {
    const app = /^page\.(tsx?|jsx?|mdx)$/.test(name) ? inside("app") : null;
    if (app) {
      // Private folders aren't routed; "(.)x" folders show another route's page as an overlay.
      if (app.some((part) => part.startsWith("_") || /^\(\.+\)/.test(part))) return null;
      return toPattern(app.filter((part) => !/^\(.*\)$/.test(part) && !part.startsWith("@")));
    }
    const pages = /\.(tsx?|jsx?|mdx)$/.test(name) && /^(src\/)?pages\//.test(file.slice(file.indexOf("pages/") > 0 ? Math.max(0, file.lastIndexOf("src/pages/")) : 0)) ? inside("pages") : null;
    if (pages) return pageFile(pages, name, (base) => base.startsWith("_") || pages[0] === "api");
  }
  if (frameworks.svelte && name === "+page.svelte") return toPattern((inside("routes") ?? []).filter((part) => !/^\(.*\)$/.test(part)));
  if (frameworks.nuxt && name.endsWith(".vue") && inside("pages")) return pageFile(inside("pages"), name, () => false);
  if (frameworks.astro && /\.(astro|mdx)$/.test(name) && inside("pages")) return pageFile(inside("pages"), name, () => false);
  return null;
}
function pageFile(folders, name, skip) {
  const base = name.replace(/\.[a-z]+$/, "");
  return skip(base) ? null : toPattern([...folders, base === "index" ? "" : base]);
}

const routerImport = /from\s+["'](react-router(-dom)?|vue-router|wouter|@tanstack\/[a-z]+-router|@remix-run\/[a-z-]+|@solidjs\/router|@reach\/router|@angular\/router|@react-router\/[a-z]+)/;

/** Routes written in code: `path: "orders/:id"`, `<Route path="…">`, `createFileRoute("/…")`, `route("…")`. */
function codeRoutes(source) {
  if (!routerImport.test(source)) return [];
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const found = [];
  for (const expression of [/\bpath\s*:\s*["'`]([^"'`$]*)["'`]/g, /<\w*Route\b(?:(?!<\w*Route\b)[\s\S]){0,600}?\bpath=\{?["'`]([^"'`$]+)["'`]/g]) {
    for (const match of code.matchAll(expression)) found.push(match[1]);
  }
  for (const match of code.matchAll(/\bcreate(?:Lazy)?FileRoute\(\s*["'`]([^"'`]+)["'`]/g)) {
    // TanStack: "_layout" parts aren't in the address, and neither are "(group)" ones.
    found.push(`/${match[1].split("/").filter((part) => part && !part.startsWith("_") && !/^\(.*\)$/.test(part)).join("/")}`);
  }
  if (/@react-router\/dev\/routes/.test(code)) for (const match of code.matchAll(/\broute\(\s*["'`]([^"'`]+)["'`]/g)) found.push(match[1]);
  return [...new Set(found)].filter((route) => route && route !== "*" && route !== "/*").map((route) => {
    const pattern = route.split("/").filter(Boolean).map(segment).join("/");
    // A child route's path is relative to a parent this can't see, so it matches the end of an address.
    return route.startsWith("/") ? `/${pattern}` : `…/${pattern}`;
  });
}

async function readFrameworks(root) {
  // A monorepo may keep the framework in the root package.
  for (let directory = root, depth = 0; depth < 4; directory = path.dirname(directory), depth += 1) {
    try {
      const manifest = JSON.parse(await readFile(path.join(directory, "package.json"), "utf8"));
      const names = new Set(Object.keys({ ...manifest.dependencies, ...manifest.devDependencies }));
      const found = { next: names.has("next"), svelte: names.has("@sveltejs/kit"), nuxt: names.has("nuxt"), astro: names.has("astro") };
      if (Object.values(found).some(Boolean) || names.size > 0) return found;
    } catch { /* No package here. */ }
  }
  return {};
}

const screenFile = /(^|\/)(screens|views|pages)\/|(Screen|Page|View)\.[a-z]+$/;
const overlayFile = /(Dialog|Modal|Sheet|Drawer|Overlay|Popover|Popup|Lightbox|Wizard|Onboarding|EmptyState|ErrorState)s?\.[a-z]+$/i;
const overlayMarkup = /role=["'](alert)?dialog["']|aria-modal|<(Alert)?(Dialog|Modal|Sheet|Drawer)(\.Root|Root)?[\s>]/;

/** Names of the components a file exports, which is how a capture recognises that it was on screen. */
function exportedComponents(source) {
  const names = new Set();
  for (const match of source.matchAll(/\bexport\s+(?:default\s+)?(?:async\s+)?(?:function|const|class|let)\s+([A-Z]\w*)/g)) names.add(match[1]);
  for (const match of source.matchAll(/\bexport\s*\{([^}]*)\}/g)) for (const part of match[1].split(",")) if (/^[A-Z]\w*/.test(part.trim())) names.add(part.trim().split(/\s+/)[0]);
  const byDefault = /\bexport\s+default\s+([A-Z]\w*)\s*;?/.exec(source);
  if (byDefault) names.add(byDefault[1]);
  // POPUP_KEYS and the like are constants, not components.
  return [...names].filter((name) => /[a-z]/.test(name));
}

/**
 * `routes`: what must be captured. `overlays`: dialogs and the like, which no route shows, so they must be
 * seen open in some capture. `redirects` only send people elsewhere. `hints`: files worth reading for more states.
 */
export async function discoverRoutes(root) {
  const frameworks = await readFrameworks(root);
  const routes = new Map();
  const redirects = [];
  const screenFiles = [];
  const dialogMarkup = [];
  const overlayFiles = [];
  const sources = new Map();
  const routeFiles = new Set();
  for (const file of (await listFiles(root)).sort()) {
    const source = await readFile(path.join(root, file), "utf8");
    const route = fileRoute(file, frameworks);
    sources.set(file, source);
    if (overlayMarkup.test(source) && !/(^|\/)ui\//.test(file)) dialogMarkup.push(file);
    if (route) {
      routeFiles.add(file);
      const onlyRedirects = /\b(permanentRedirect|redirect|notFound)\(/.test(source) && !/<[A-Za-z>]/.test(source.replace(/\b(Promise|Record|Array|Map|Set|Metadata|Readonly|Partial)<[^;{]*>/g, ""));
      if (onlyRedirects) redirects.push({ route, file });
      else if (!routes.has(route)) routes.set(route, file);
      continue;
    }
    for (const declared of codeRoutes(source)) if (!routes.has(declared)) routes.set(declared, file);
    if (overlayFile.test(file) && /\.(tsx|jsx|js|vue|svelte)$/.test(file) && !/(^|\/)ui\//.test(file)) overlayFiles.push(file);
    else if (screenFile.test(file) && /<[A-Za-z]/.test(source)) screenFiles.push(file);
  }
  // A file nothing imports is never on screen.
  const isImported = (file) => {
    const base = path.posix.basename(file).replace(/\.[a-z]+$/, "");
    const name = base === "index" ? path.posix.basename(path.posix.dirname(file)) : base;
    const importing = new RegExp(`["'/]${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\.[a-z]+)?["']`);
    return [...sources].some(([other, source]) => other !== file && importing.test(source));
  };
  const overlays = overlayFiles.flatMap((file) => {
    const components = exportedComponents(sources.get(file));
    return components.length && isImported(file) ? [{ file, components }] : [];
  });
  // Components named after a state, used somewhere, such as the SuccessScreen a form ends on.
  const everything = [...sources.values()].join("\n");
  const overlayNames = new Set(overlays.flatMap(({ components }) => components));
  const states = [...sources].filter(([file]) => !/(^|\/)ui\//.test(file)).flatMap(([file, source]) => [...source.matchAll(/^\s*(?:export\s+)?(?:default\s+)?(?:function|const)\s+([A-Z]\w*(?:Screen|State|Step|Success|Failure|Failed|Error|Empty|Confirmation|Confirmed|Receipt|Result|View|Tab))\s*(?:[(=:]|<)/gm)]
    .map((match) => match[1])
    .filter((name) => !overlayNames.has(name) && new RegExp(`<${name}[\\s/>]`).test(everything))
    .map((name) => `${file}#${name}`))
    // Route files, entry files and Vue components needn't be imported by name.
    .filter((state) => { const file = state.split("#")[0]; return routeFiles.has(file) || /(^|\/)(main|App)\.[a-z]+$|\.(vue|svelte|astro)$/.test(file) || isImported(file); });
  return { overlays, states: [...new Set(states)], routes: [...routes].map(([route, file]) => ({ route, file })), redirects, hints: { screenFiles, dialogMarkup } };
}

/** The address a screen is at, without its query. Hash routers keep the address after "#". */
export function screenAddress(screenPath, basePath = "") {
  const hash = /#!?(\/[^?]*)/.exec(screenPath);
  let address = hash ? hash[1] : screenPath.split(/[?#]/)[0];
  if (!hash && basePath && (address === basePath || address.startsWith(`${basePath}/`))) address = address.slice(basePath.length);
  return `/${address.split("/").filter(Boolean).map((part) => { try { return decodeURIComponent(part); } catch { return part; } }).join("/")}`;
}

function matches(route, address) {
  const relative = route.startsWith("…/");
  const pattern = route.replace(/^…/, "").split("/").filter(Boolean);
  const parts = address.split("/").filter(Boolean);
  const from = (p, a) => {
    if (p === pattern.length) return a === parts.length;
    if (pattern[p].startsWith("*")) {
      for (let end = pattern[p].endsWith("?") ? a : a + 1; end <= parts.length; end += 1) if (from(p + 1, end)) return true;
      return false;
    }
    if (pattern[p].startsWith(":") && pattern[p].endsWith("?") && from(p + 1, a)) return true;
    return a < parts.length && (pattern[p].startsWith(":") || pattern[p] === parts[a]) && from(p + 1, a + 1);
  };
  if (!relative) return from(0, 0);
  return parts.some((_, start) => from(0, start));
}

/** The route that would answer an address: the one with the most fixed parts, as routers choose. */
export function routeFor(routes, address) {
  const fixed = (route) => route.split("/").filter((part) => part && part !== "…" && !/^[:*]/.test(part)).length;
  const open = (route) => route.split("/").filter((part) => part.startsWith("*")).length;
  return routes.filter((route) => matches(route, address)).sort((a, b) => fixed(b) - fixed(a) || open(a) - open(b) || Number(a.startsWith("…")) - Number(b.startsWith("…")))[0] ?? null;
}

/** Screens at an address no route answers any more: their page was probably deleted or moved. */
export function findGone({ screens, routes, redirects = [], basePath = "" }) {
  const names = [...routes, ...redirects].map(({ route }) => route);
  if (!names.length) return [];
  return screens
    .filter((screen) => !screen.expectStatus && !/\.[a-z0-9]+$/i.test(screenAddress(screen.path, basePath)) && !routeFor(names, screenAddress(screen.path, basePath)))
    .map(({ id, path }) => ({ id, path }));
}

/** /orders/1042 and /orders/1041 are one screen with different data. */
const shape = (address) => address.split("/").map((part) => /^\d+$|^[0-9a-f]{8}-[0-9a-f-]{27}$|^(?=.*\d)[0-9a-z_-]{12,}$/i.test(part) ? ":id" : part).join("/");

/**
 * What the screens list leaves out. `links` are addresses the captured pages point at, which catches
 * routes that aren't written in a way discoverRoutes understands.
 */
export function findMissing({ screens, routes, skip = [], links = [], basePath = "" }) {
  const names = routes.map(({ route }) => route);
  const addresses = screens.map((screen) => screenAddress(screen.path, basePath));
  const covered = new Set(addresses.map((address) => routeFor(names, address)).filter(Boolean));
  const shapes = new Set(addresses.map(shape));
  const skipped = (value) => skip.some((entry) => entry.route === value || (entry.route.endsWith("/*") && `${value}/`.startsWith(entry.route.slice(0, -1))));
  const missing = routes.filter(({ route }) => !covered.has(route) && !skipped(route)).map(({ route, file }) => ({ route, file }));
  const reported = new Set();
  for (const { href, from } of links) {
    const address = screenAddress(href, basePath);
    const route = routeFor(names, address);
    if (route || shapes.has(shape(address)) || skipped(address) || skipped(shape(address)) || reported.has(shape(address))) continue;
    reported.add(shape(address));
    missing.push({ route: address, linkedFrom: from });
  }
  return missing;
}

/**
 * Dialogs, sheets and drawers no capture showed open. Recognised by React component names (development
 * builds only); a screen can also say what it shows with "shows": ["src/…/ShareDialog.tsx"].
 */
export function findUnseenOverlays({ overlays, rendered, opened, screens, skip = [] }) {
  const shown = new Set(rendered);
  const open = new Set(opened);
  const inPage = /(Wizard|Onboarding|EmptyState|ErrorState)s?\.[a-z]+$/i;
  const said = new Set(screens.flatMap((screen) => screen.shows ?? []));
  return overlays
    .filter(({ file, components }) => !components.some((name) => (inPage.test(file) ? shown : open).has(name)) && !said.has(file) && !skip.some((entry) => entry.route === file))
    .map(({ file, components }) => ({ overlay: components[0], file }));
}

/** Components named after a state that no capture showed, as "file#Component". */
export function findUnseenStates({ states, rendered, screens, skip = [] }) {
  const seen = new Set(rendered);
  const said = new Set(screens.flatMap((screen) => screen.shows ?? []));
  return states
    .filter((state) => !seen.has(state.split("#")[1]) && !said.has(state) && !skip.some((entry) => entry.route === state || entry.route === state.split("#")[0]))
    .map((state) => ({ state }));
}
