/** Reads and checks a codebase's `.handoff/screens.json`. Every problem is reported at once. */

const screenIdPattern = /^[a-z0-9][a-z0-9._/-]{0,119}$/i;
const actionKinds = ["click", "fill", "press", "hover", "select", "upload", "wait", "waitFor"];

export const defaults = {
  viewport: { width: 1440, height: 900 },
  scale: 2,
  time: "2026-01-15T10:00:00.000Z",
  locale: "en-US",
  timezone: "UTC",
  colorScheme: "light",
  timeoutMs: 30_000,
  maxHeight: 8000,
};

function validViewport(value) {
  return Number.isInteger(value?.width) && Number.isInteger(value?.height) && value.width > 0 && value.height > 0 && value.width <= 8000 && value.height <= 8000;
}

export function readConfig(input, overrides = {}) {
  const problems = [];
  const config = { ...defaults, ...input, ...overrides };
  if (typeof config.app !== "string" || !config.app.trim()) problems.push('"app" needs the app\'s name.');
  let base;
  try {
    base = new URL(config.baseUrl);
    if (!/^https?:$/.test(base.protocol)) throw new Error();
  } catch { problems.push('"baseUrl" needs the running app\'s address, such as http://localhost:5173.'); }
  if (!validViewport(config.viewport)) problems.push('"viewport" needs a whole-number width and height.');
  if (![1, 1.5, 2, 3].includes(config.scale)) problems.push('"scale" must be 1, 1.5, 2 or 3.');
  if (Number.isNaN(Date.parse(config.time))) problems.push('"time" must be a date, such as 2026-01-15T10:00:00Z.');
  if (!Array.isArray(config.screens) || !config.screens.length) problems.push('"screens" needs at least one screen.');

  const ids = new Set();
  const names = new Set();
  const presets = config.presets ?? {};
  const merge = (a, b) => {
    const merged = { ...a, ...b };
    for (const key of ["localStorage", "sessionStorage"]) if (a[key] && b[key]) merged[key] = { ...a[key], ...b[key] };
    for (const key of ["mocks", "hide"]) if (a[key] && b[key]) merged[key] = [...b[key], ...a[key]];
    return merged;
  };
  const screens = (Array.isArray(config.screens) ? config.screens : []).map((listed, index) => {
    const used = [listed?.use ?? []].flat();
    for (const name of used) if (!presets[name]) problems.push(`Screen ${index + 1} (${listed?.id}): there is no preset "${name}".`);
    const screen = merge(used.reduce((all, name) => merge(all, presets[name] ?? {}), {}), listed ?? {});
    const label = `Screen ${index + 1}${screen?.id ? ` (${screen.id})` : ""}`;
    if (typeof screen?.id !== "string" || !screenIdPattern.test(screen.id)) problems.push(`${label}: "id" needs letters, numbers, dots, dashes or slashes.`);
    else if (ids.has(screen.id)) problems.push(`${label}: another screen has this id.`);
    ids.add(screen?.id);
    const name = typeof screen?.name === "string" ? screen.name.trim() : "";
    if (!name) problems.push(`${label}: "name" is missing.`);
    else if (names.has(name)) problems.push(`${label}: another screen is named "${name}".`);
    names.add(name);
    let url = null;
    try {
      if (typeof screen?.path !== "string" || !screen.path.startsWith("/")) throw new Error();
      url = new URL(screen.path, base);
      if (base && url.origin !== base.origin) throw new Error();
    } catch { problems.push(`${label}: "path" must start with / and stay on the app's address.`); }
    if (screen?.viewport && !validViewport(screen.viewport)) problems.push(`${label}: "viewport" needs a whole-number width and height.`);
    for (const action of screen?.actions ?? []) {
      const kinds = Object.keys(action ?? {});
      if (kinds.length !== 1 || !actionKinds.includes(kinds[0])) problems.push(`${label}: each action needs exactly one of ${actionKinds.join(", ")}.`);
    }
    for (const mock of screen?.mocks ?? []) {
      if (typeof mock?.url !== "string") problems.push(`${label}: each mock needs a "url" pattern.`);
    }
    return {
      fullPage: true, actions: [], mocks: [], localStorage: {}, sessionStorage: {}, hide: [], ...screen,
      shows: Array.isArray(screen?.shows) ? screen.shows : [],
      name, group: typeof screen?.group === "string" && screen.group.trim() ? screen.group.trim() : null,
      viewport: screen?.viewport ?? config.viewport,
      colorScheme: screen?.colorScheme ?? config.colorScheme,
      url: url?.toString() ?? null,
      hide: [...(config.hide ?? []), ...(screen?.hide ?? [])],
      mocks: [...(screen?.mocks ?? []), ...(config.mocks ?? [])],
      storageState: screen?.storageState === undefined ? config.storageState ?? null : screen.storageState,
      sessionStorage: { ...(config.sessionStorage ?? {}), ...(screen?.sessionStorage ?? {}) },
      localStorage: { ...(config.localStorage ?? {}), ...(screen?.localStorage ?? {}) },
    };
  });
  const skip = (Array.isArray(config.skip) ? config.skip : []).map((entry, index) => {
    if (typeof entry?.route !== "string" || !entry.route.trim()) problems.push(`Skipped route ${index + 1}: "route" is missing.`);
    if (typeof entry?.why !== "string" || !entry.why.trim()) problems.push(`Skipped route ${entry?.route ?? index + 1}: say why in "why".`);
    return { route: String(entry?.route ?? ""), why: String(entry?.why ?? "") };
  });
  if (problems.length) throw new Error(`screens.json needs fixing:\n- ${problems.join("\n- ")}`);
  return { ...config, ownBaseUrl: input.baseUrl, app: config.app.trim(), screens, skip, basePath: typeof config.basePath === "string" ? config.basePath.replace(/\/$/, "") : "" };
}
