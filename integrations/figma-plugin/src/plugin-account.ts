/**
 * Signing the plugin in to Asbir Handoff, so a capture doesn't need a token pasted from the web app.
 * The plugin starts a sign-in, the person approves it in the browser, and the plugin polls until it
 * gets its own token. With that it lists projects and starts the same one-time capture session the
 * web form would, so the upload path after that is unchanged. Pasting a token still works.
 */

export type PluginAccount = { token: string; name: string; email: string };

/** `fixBaseVersionLabel`: what a "fixes a mistake" capture would compare against (null when there is none). */
export type CaptureTargetHandoff = { id: string; name: string; latestVersionLabel: string | null; fixBaseVersionLabel?: string | null; suggestedVersion: string };
/** iconVersion is a fingerprint of the project's logo, or null when it has none. */
export type CaptureTargetProject = { id: string; name: string; iconVersion?: string | null; handoffs: CaptureTargetHandoff[] };
export type CaptureTargetWorkspace = { id: string; name: string; projects: CaptureTargetProject[] };

/** Where the next capture goes. handoffId "new" starts a handoff with newHandoffName. */
export type CaptureDestination = { workspaceId: string; projectId: string; handoffId: string };
export const newHandoffValue = "new";

export type SignInRequest = { requestId: string; pollSecret: string; code: string; expiresAt: string };
export type SignInPoll =
  | { status: "pending" | "denied" | "expired" }
  | { status: "approved"; token: string; user: { name: string; email: string } };

type Fetcher = typeof fetch;

/** The plugin's token is gone or no longer accepted; it should show Sign in again. */
export class PluginSignedOutError extends Error {
  constructor(message = "You were signed out. Sign in again.") {
    super(message);
    this.name = "PluginSignedOutError";
  }
}

const requestInit = { mode: "cors", credentials: "omit", redirect: "error" } as const;

function endpoint(origin: string, path: string) {
  return new URL(`/api/capture-sessions/plugin/${path}`, origin).toString();
}

async function readJson(response: Response) {
  return (await response.json().catch(() => ({}))) as Record<string, unknown>;
}

function errorMessage(body: Record<string, unknown>, fallback: string) {
  return typeof body.error === "string" && body.error ? body.error : fallback;
}

/** The browser page where the person clicks Allow. */
export function connectPageUrl(origin: string, requestId: string) {
  const url = new URL("/plugin/connect", origin);
  url.searchParams.set("request", requestId);
  return url.toString();
}

/** Only this server's own approval page may be opened from the plugin. */
export function isConnectPageUrl(value: unknown, origin: string) {
  if (typeof value !== "string") return false;
  // The main Figma plugin sandbox doesn't expose the browser URL constructor.
  const prefix = `${origin.replace(/\/+$/, "")}/plugin/connect?`;
  if (!value.startsWith(prefix)) return false;

  let requestId: string | null = null;
  for (const parameter of value.slice(prefix.length).split("&")) {
    const separator = parameter.indexOf("=");
    if (separator < 0 || parameter.slice(0, separator) !== "request" || requestId !== null) continue;
    requestId = parameter.slice(separator + 1);
  }
  return /^[0-9a-f-]{36}$/i.test(requestId ?? "");
}

export async function startSignIn(origin: string, fetcher: Fetcher = fetch): Promise<SignInRequest> {
  const response = await fetcher(endpoint(origin, "connect"), { ...requestInit, method: "POST" });
  const body = await readJson(response);
  if (!response.ok || typeof body.requestId !== "string" || typeof body.pollSecret !== "string" || typeof body.code !== "string") {
    throw new Error(errorMessage(body, `Sign-in couldn't start (status ${response.status}).`));
  }
  return { requestId: body.requestId, pollSecret: body.pollSecret, code: body.code, expiresAt: String(body.expiresAt ?? "") };
}

export async function pollSignIn(origin: string, request: SignInRequest, fetcher: Fetcher = fetch): Promise<SignInPoll> {
  const response = await fetcher(endpoint(origin, "connect/poll"), {
    ...requestInit,
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ requestId: request.requestId, pollSecret: request.pollSecret }),
  });
  const body = await readJson(response);
  if (!response.ok) throw new Error(errorMessage(body, `Sign-in check failed (status ${response.status}).`));
  if (body.status === "approved" && typeof body.token === "string") {
    const user = (body.user ?? {}) as { name?: unknown; email?: unknown };
    return { status: "approved", token: body.token, user: { name: String(user.name ?? ""), email: String(user.email ?? "") } };
  }
  return { status: body.status === "denied" || body.status === "expired" ? body.status : "pending" };
}

export async function loadCaptureTargets(origin: string, token: string, fetcher: Fetcher = fetch) {
  const response = await fetcher(endpoint(origin, "me"), { ...requestInit, headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
  const body = await readJson(response);
  if (response.status === 401) throw new PluginSignedOutError();
  if (!response.ok) throw new Error(errorMessage(body, `Couldn't load your projects (status ${response.status}).`));
  const user = (body.user ?? {}) as { name?: unknown; email?: unknown };
  return {
    user: { name: String(user.name ?? ""), email: String(user.email ?? "") },
    workspaces: Array.isArray(body.workspaces) ? (body.workspaces as CaptureTargetWorkspace[]) : [],
  };
}

export async function startCaptureSession(
  origin: string,
  token: string,
  input: { workspaceId: string; projectId: string; handoffId: string | null; handoffName: string | null; versionLabel: string; releaseNote: string | null; fixesCurrentVersion?: boolean },
  fetcher: Fetcher = fetch,
) {
  const response = await fetcher(endpoint(origin, "sessions"), {
    ...requestInit,
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const body = await readJson(response);
  if (response.status === 401) throw new PluginSignedOutError();
  if (!response.ok || typeof body.token !== "string") throw new Error(errorMessage(body, `Couldn't start the capture (status ${response.status}).`));
  return { token: body.token, expiresAt: String(body.expiresAt ?? "") };
}

/**
 * A project's logo as an image Blob, or null when it has none or can't be loaded. Fetched with the
 * plugin's token (an <img> can't send one); the fingerprint in the address keeps caches correct.
 */
export async function loadProjectIcon(origin: string, token: string, project: { id: string; iconVersion?: string | null }, fetcher: Fetcher = fetch) {
  if (!project.iconVersion) return null;
  try {
    const response = await fetcher(`${endpoint(origin, `projects/${encodeURIComponent(project.id)}/icon`)}?v=${encodeURIComponent(project.iconVersion)}`, {
      ...requestInit,
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) return null;
    const blob = await response.blob();
    return /^image\/(png|jpeg|webp)$/.test(blob.type) ? blob : null;
  } catch {
    return null;
  }
}

/** Best effort: signing out locally works even if the server can't be reached. */
export async function signOutPlugin(origin: string, token: string, fetcher: Fetcher = fetch) {
  await fetcher(endpoint(origin, "sign-out"), { ...requestInit, method: "POST", headers: { Authorization: `Bearer ${token}` } }).catch(() => undefined);
}

/**
 * The destination to show: the saved one when it still exists, otherwise the first project (and its
 * most recently updated handoff, or a new one when it has none).
 */
export function resolveDestination(workspaces: CaptureTargetWorkspace[], saved: Partial<CaptureDestination> | null): CaptureDestination | null {
  const workspace = workspaces.find((item) => item.id === saved?.workspaceId && item.projects.length) ?? workspaces.find((item) => item.projects.length);
  if (!workspace) return null;
  const project = workspace.projects.find((item) => item.id === saved?.projectId) ?? workspace.projects[0];
  const sameProject = project.id === saved?.projectId;
  const handoffId = sameProject && saved?.handoffId && (saved.handoffId === newHandoffValue || project.handoffs.some((item) => item.id === saved.handoffId))
    ? saved.handoffId
    : project.handoffs[0]?.id ?? newHandoffValue;
  return { workspaceId: workspace.id, projectId: project.id, handoffId };
}

export function isAccount(value: unknown): value is PluginAccount {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.token === "string" && candidate.token.startsWith("asbir_figma_") && typeof candidate.name === "string" && typeof candidate.email === "string";
}
