import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { getDatabase, type PostgresDatabase } from "@/src/server/db";
import {
  MOTION_MAX_BYTES,
  MOTION_MAX_DURATION_MS,
  MOTION_POSTER_MAX_BYTES,
  MOTION_UPLOAD_LIFETIME_MS,
  motionContentTypeForFileName,
  motionContentTypes,
  motionMagicBytesMatch,
  normalizePrototypeUrl,
  webpMagicBytesMatch,
} from "@/src/lib/motion-clip-files";
import { getStorageObjectInfo, readStorageObjectHead, storageBucket } from "@/src/server/storage/object-info";
import type { ObjectStore } from "@/src/server/storage/object-store";
import { getSupabaseStorageUrl, objectStore } from "@/src/server/storage/supabase-object-store";
import {
  cleanupExpiredMotionUploads,
  getMotionClip,
  isMissingMotionTable,
  latestHandoffVersionId,
  listVisibleMotionClips,
  retireMotionClip,
  versionScreenIds,
  type MotionClipRecord,
} from "./motion-clips";
import { deleteObjectsOrQueue } from "./storage-delete-queue";

type HandoffAuthorizer = typeof import("@/src/server/workspace-access").requireHandoffAccess;
type AccessError = Error & { status: 401 | 403 | 404 };
type HandoffParams = { workspaceId: string; projectId: string; handoffId: string };

type MotionDependencies = {
  getDatabase: () => PostgresDatabase;
  requireHandoffAccess: HandoffAuthorizer;
  storage: Pick<ObjectStore, "createSignedUploadUrl" | "createSignedDownloadUrl" | "delete">;
  getStorageUrl: () => string;
  getObjectInfo: (objectKey: string) => Promise<{ size: number; contentType: string } | null>;
  readObjectHead: (objectKey: string, length: number) => Promise<Uint8Array | null>;
  deleteObjects: (keys: readonly string[]) => Promise<number>;
};

const MAX_BODY_BYTES = 16_000;
const id = z.string().trim().min(1).max(200);
const title = z.string().trim().max(120);
const note = z.string().trim().max(2000);
const url = z.string().trim().max(2000);

const uploadSchema = z.object({
  versionId: id,
  screenId: id,
  nodeId: id.nullable().optional(),
  fileName: z.string().trim().min(1).max(255),
  contentType: z.enum(motionContentTypes),
  sizeBytes: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  durationMs: z.number().int().min(0),
  width: z.number().int().positive().max(16_384),
  height: z.number().int().positive().max(16_384),
  posterSizeBytes: z.number().int().positive().nullable().optional(),
  title: title.default(""),
  note: note.default(""),
  prototypeUrl: url.nullable().optional(),
}).strict();

const linkSchema = z.object({
  versionId: id,
  screenId: id,
  nodeId: id.nullable().optional(),
  title: title.default(""),
  note: note.default(""),
  prototypeUrl: url,
  replaceClipId: id.nullable().optional(),
}).strict();

const finalizeSchema = z.object({ replaceClipId: id.nullable().optional() }).strict();

const updateSchema = z.object({
  versionId: id,
  title: title.optional(),
  note: note.optional(),
  prototypeUrl: url.nullable().optional(),
}).strict();

class MotionRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

const defaultRequireHandoffAccess: HandoffAuthorizer = (...args) =>
  import("@/src/server/workspace-access").then(({ requireHandoffAccess }) => requireHandoffAccess(...args));

function isAccessError(error: unknown): error is AccessError {
  if (!(error instanceof Error) || error.name !== "WorkspaceAccessError") return false;
  const status = (error as { status?: unknown }).status;
  return status === 401 || status === 403 || status === 404;
}

function jsonError(error: string, status: number) {
  return Response.json({ error }, { status });
}

function failure(error: unknown) {
  if (isAccessError(error)) return jsonError(error.message, error.status);
  if (error instanceof MotionRequestError) return jsonError(error.message, error.status);
  if (isMissingMotionTable(error)) return jsonError("Motion clips aren’t set up yet.", 503);
  throw error;
}

async function readJson(request: Request, optional = false) {
  const length = Number(request.headers.get("content-length"));
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) throw new MotionRequestError("The request is too large.", 413);
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new MotionRequestError("The request is too large.", 413);
  if (!text.trim() && optional) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new MotionRequestError("Send the details as JSON.", 400);
  }
}

function objectKey() {
  return randomBytes(24).toString("hex");
}

function localDirectUpload() {
  return process.env.NODE_ENV === "development" && process.env.ASBIR_LOCAL_DEV_MODE === "1";
}

export function createMotionClipHandlers(overrides: Partial<MotionDependencies> = {}) {
  const deps: MotionDependencies = {
    getDatabase,
    requireHandoffAccess: defaultRequireHandoffAccess,
    storage: objectStore,
    getStorageUrl: getSupabaseStorageUrl,
    getObjectInfo: getStorageObjectInfo,
    readObjectHead: readStorageObjectHead,
    deleteObjects: deleteObjectsOrQueue,
    ...overrides,
  };

  async function authorize(request: Request, params: HandoffParams, manage: boolean) {
    const access = await deps.requireHandoffAccess(request, { workspaceId: params.workspaceId, handoffId: params.handoffId, manage });
    const database = deps.getDatabase();
    const handoff = await database
      .prepare("SELECT 1 FROM handoff WHERE id = ? AND workspace_id = ? AND project_id = ?")
      .get(params.handoffId, params.workspaceId, params.projectId);
    if (!handoff) throw new MotionRequestError("Handoff not found.", 404);
    return { access, database };
  }

  /** Writes only happen on the newest version; changing a clip on an old one would rewrite history. */
  async function requireLatest(database: PostgresDatabase, params: HandoffParams, versionId: string) {
    const latest = await latestHandoffVersionId(database, params);
    if (!latest) throw new MotionRequestError("Handoff version not found.", 404);
    if (latest !== versionId) throw new MotionRequestError("Motion can only be changed on the latest version.", 409);
    return latest;
  }

  async function requireScreen(database: PostgresDatabase, versionId: string, screenId: string) {
    if (!(await versionScreenIds(database, versionId)).has(screenId)) {
      throw new MotionRequestError("That screen isn’t in this version.", 400);
    }
  }

  function prototypeUrlOrError(value: string | null | undefined) {
    if (value === null || value === undefined || !value.trim()) return null;
    const normalized = normalizePrototypeUrl(value);
    if (!normalized) throw new MotionRequestError("Enter a prototype link that starts with https://.", 400);
    return normalized;
  }

  async function clipsOn(database: PostgresDatabase, params: HandoffParams, versionId: string) {
    return listVisibleMotionClips(database, deps.storage, { ...params, versionId });
  }

  /** A clip that the latest version shows, by id; anything else reads as not found. */
  async function liveClip(database: PostgresDatabase, params: HandoffParams, clipId: string) {
    const clip = await getMotionClip(database, { ...params, clipId });
    if (!clip || clip.status !== "ready" || clip.removedInVersionId) throw new MotionRequestError("Clip not found.", 404);
    return clip;
  }

  async function replaceIfAsked(database: PostgresDatabase, params: HandoffParams, replaceClipId: string | null | undefined, latest: string, newClipId: string) {
    if (!replaceClipId || replaceClipId === newClipId) return [];
    const old = await liveClip(database, params, replaceClipId);
    return retireMotionClip(database, old, latest);
  }

  /** GET versions/[versionId]/motion: the clips this version shows, with signed URLs. */
  async function list(request: Request, params: HandoffParams & { versionId: string }) {
    try {
      const { database } = await authorize(request, params, false);
      const version = await database
        .prepare("SELECT 1 FROM handoff_version WHERE id = ? AND handoff_id = ? AND workspace_id = ?")
        .get(params.versionId, params.handoffId, params.workspaceId);
      if (!version) return jsonError("Handoff version not found.", 404);
      const [clips, latest] = await Promise.all([
        clipsOn(database, params, params.versionId),
        latestHandoffVersionId(database, params),
      ]);
      return Response.json({ clips, isLatest: latest === params.versionId }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      return failure(error);
    }
  }

  /** POST motion/uploads: checks the recording's details and returns signed upload URLs. */
  async function createUpload(request: Request, params: HandoffParams) {
    try {
      const { access, database } = await authorize(request, params, true);
      const parsed = uploadSchema.safeParse(await readJson(request));
      if (!parsed.success) return jsonError("Choose a screen and a recording.", 400);
      const input = parsed.data;
      if (input.sizeBytes > MOTION_MAX_BYTES) return jsonError("The recording is larger than 100 MB.", 413);
      if (input.durationMs > MOTION_MAX_DURATION_MS) return jsonError("Keep recordings to 2 minutes or less.", 400);
      if (motionContentTypeForFileName(input.fileName) !== input.contentType) return jsonError("Upload an MP4, WebM, MOV or GIF.", 415);
      const wantsPoster = input.contentType !== "image/gif" && Boolean(input.posterSizeBytes);
      if (wantsPoster && input.posterSizeBytes! > MOTION_POSTER_MAX_BYTES) return jsonError("The preview image is too large.", 400);
      const prototypeUrl = prototypeUrlOrError(input.prototypeUrl);
      const latest = await requireLatest(database, params, input.versionId);
      await requireScreen(database, latest, input.screenId);

      const now = new Date();
      const createdAt = now.toISOString();
      const expiresAt = new Date(now.getTime() + MOTION_UPLOAD_LIFETIME_MS).toISOString();
      await cleanupExpiredMotionUploads(database, deps.storage, createdAt).catch(() => 0);
      const clipId = randomUUID();
      const videoKey = objectKey();
      const posterKey = wantsPoster ? objectKey() : null;
      await database.prepare(
        `INSERT INTO motion_clip
          (id, workspace_id, handoff_id, screen_id, node_id, title, note, prototype_url, object_key, poster_object_key,
           content_type, size_bytes, sha256, width, height, duration_ms, status, added_in_version_id,
           created_by_user_id, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
      ).run(
        clipId, params.workspaceId, params.handoffId, input.screenId, input.nodeId ?? null, input.title, input.note, prototypeUrl,
        videoKey, posterKey, input.contentType, input.sizeBytes, input.sha256, input.width, input.height, input.durationMs,
        latest, access.userId, createdAt, expiresAt,
      );
      const [video, poster] = await Promise.all([
        deps.storage.createSignedUploadUrl(videoKey),
        posterKey ? deps.storage.createSignedUploadUrl(posterKey) : null,
      ]);
      return Response.json({
        clipId,
        storageUrl: deps.getStorageUrl(),
        bucket: storageBucket(),
        ...(localDirectUpload() ? { uploadProtocol: "direct" as const } : {}),
        video: { path: videoKey, token: video.token, contentType: input.contentType },
        poster: poster && posterKey ? { path: posterKey, token: poster.token, contentType: "image/webp" } : null,
        expiresAt,
      }, { status: 201 });
    } catch (error) {
      return failure(error);
    }
  }

  async function discard(database: PostgresDatabase, clip: MotionClipRecord) {
    await database.prepare("DELETE FROM motion_clip WHERE id = ? AND status = 'pending'").run(clip.id);
    await deps.deleteObjects([clip.objectKey, clip.posterObjectKey].filter((key): key is string => Boolean(key)));
  }

  /** POST motion/uploads/[clipId]/finalize: checks the stored files and puts the clip on the latest version. */
  async function finalize(request: Request, params: HandoffParams, clipId: string) {
    try {
      const { access, database } = await authorize(request, params, true);
      const parsed = finalizeSchema.safeParse(await readJson(request, true));
      if (!parsed.success) return jsonError("Choose a clip to replace.", 400);
      const clip = await getMotionClip(database, { ...params, clipId });
      if (!clip || clip.createdByUserId !== access.userId || !clip.objectKey) return jsonError("Upload not found.", 404);
      const latestNow = await latestHandoffVersionId(database, params);
      if (clip.status === "ready") return Response.json({ clipId, clips: latestNow ? await clipsOn(database, params, latestNow) : [] });

      if (clip.expiresAt && clip.expiresAt <= new Date().toISOString()) {
        await discard(database, clip);
        return jsonError("This upload expired. Add the clip again.", 410);
      }

      const info = await deps.getObjectInfo(clip.objectKey);
      if (!info) return jsonError("Upload the file before finishing.", 409);
      if (info.size !== clip.sizeBytes || info.contentType !== clip.contentType) {
        await discard(database, clip);
        return jsonError("The uploaded file doesn’t match its type or size.", 400);
      }
      const head = await deps.readObjectHead(clip.objectKey, 16);
      if (!head || !motionMagicBytesMatch(head, clip.contentType ?? "")) {
        await discard(database, clip);
        return jsonError("This file isn’t a playable MP4, WebM, MOV or GIF.", 400);
      }

      // The preview image is optional: a bad or missing one is dropped, not fatal.
      let posterKey = clip.posterObjectKey;
      if (posterKey) {
        const posterInfo = await deps.getObjectInfo(posterKey);
        const posterHead = posterInfo ? await deps.readObjectHead(posterKey, 12) : null;
        const posterOk = Boolean(posterInfo && posterInfo.size <= MOTION_POSTER_MAX_BYTES && posterInfo.contentType === "image/webp" && posterHead && webpMagicBytesMatch(posterHead));
        if (!posterOk) {
          if (posterInfo) await deps.deleteObjects([posterKey]);
          posterKey = null;
        }
      }

      const outcome = await database.transaction(async () => {
        await database.prepare("SELECT id FROM handoff WHERE id = ? AND workspace_id = ? FOR UPDATE").get(params.handoffId, params.workspaceId);
        const locked = (await database.prepare("SELECT status FROM motion_clip WHERE id = ? FOR UPDATE").get(clip.id)) as { status: string } | undefined;
        if (!locked) return { gone: true as const };
        if (locked.status === "ready") return { keys: [] as string[] };
        const latest = await latestHandoffVersionId(database, params);
        if (!latest) return { gone: true as const };
        // It shows from the version that's newest now, even if one was added while it uploaded.
        await database.prepare(
          `UPDATE motion_clip SET status = 'ready', expires_at = NULL, poster_object_key = ?, added_in_version_id = ?
           WHERE id = ? AND status = 'pending'`,
        ).run(posterKey, latest, clip.id);
        return { keys: await replaceIfAsked(database, params, parsed.data.replaceClipId, latest, clip.id) };
      })();
      if ("gone" in outcome) return jsonError("Upload not found.", 404);
      await deps.deleteObjects(outcome.keys);
      const latest = await latestHandoffVersionId(database, params);
      return Response.json({ clipId, clips: latest ? await clipsOn(database, params, latest) : [] }, { status: 201 });
    } catch (error) {
      return failure(error);
    }
  }

  /** POST motion: a clip that's only a link to a coded prototype. */
  async function createLink(request: Request, params: HandoffParams) {
    try {
      const { access, database } = await authorize(request, params, true);
      const parsed = linkSchema.safeParse(await readJson(request));
      if (!parsed.success) return jsonError("Paste a prototype link.", 400);
      const input = parsed.data;
      const prototypeUrl = prototypeUrlOrError(input.prototypeUrl);
      if (!prototypeUrl) return jsonError("Paste a prototype link.", 400);
      const clipId = randomUUID();
      const keys = await database.transaction(async () => {
        await database.prepare("SELECT id FROM handoff WHERE id = ? AND workspace_id = ? FOR UPDATE").get(params.handoffId, params.workspaceId);
        const latest = await requireLatest(database, params, input.versionId);
        await requireScreen(database, latest, input.screenId);
        await database.prepare(
          `INSERT INTO motion_clip
            (id, workspace_id, handoff_id, screen_id, node_id, title, note, prototype_url, status, added_in_version_id, created_by_user_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?, ?)`,
        ).run(clipId, params.workspaceId, params.handoffId, input.screenId, input.nodeId ?? null, input.title, input.note, prototypeUrl, latest, access.userId, new Date().toISOString());
        return replaceIfAsked(database, params, input.replaceClipId, latest, clipId);
      })();
      await deps.deleteObjects(keys);
      return Response.json({ clipId, clips: await clipsOn(database, params, input.versionId) }, { status: 201 });
    } catch (error) {
      return failure(error);
    }
  }

  /** PATCH motion/[clipId]: title, note and prototype link, on the latest version. */
  async function update(request: Request, params: HandoffParams, clipId: string) {
    try {
      const { database } = await authorize(request, params, true);
      const parsed = updateSchema.safeParse(await readJson(request));
      if (!parsed.success) return jsonError("Enter a shorter title or note.", 400);
      const input = parsed.data;
      await requireLatest(database, params, input.versionId);
      const clip = await liveClip(database, params, clipId);
      const prototypeUrl = input.prototypeUrl === undefined ? clip.prototypeUrl : prototypeUrlOrError(input.prototypeUrl);
      if (!prototypeUrl && !clip.objectKey) return jsonError("A clip needs a recording or a prototype link.", 400);
      await database.prepare("UPDATE motion_clip SET title = ?, note = ?, prototype_url = ? WHERE id = ?")
        .run(input.title ?? clip.title, input.note ?? clip.note, prototypeUrl, clip.id);
      return Response.json({ clips: await clipsOn(database, params, input.versionId) });
    } catch (error) {
      return failure(error);
    }
  }

  /**
   * DELETE motion/[clipId]?versionId=: takes the clip off the latest version (older versions keep
   * it). The uploader can also cancel an upload that hasn't finished.
   */
  async function remove(request: Request, params: HandoffParams, clipId: string) {
    try {
      const { access, database } = await authorize(request, params, true);
      const versionId = new URL(request.url).searchParams.get("versionId") ?? "";
      const pending = await getMotionClip(database, { ...params, clipId });
      if (pending?.status === "pending") {
        if (pending.createdByUserId !== access.userId) return jsonError("Clip not found.", 404);
        await discard(database, pending);
        return Response.json({ clips: versionId ? await clipsOn(database, params, versionId).catch(() => []) : [] });
      }
      const keys = await database.transaction(async () => {
        await database.prepare("SELECT id FROM handoff WHERE id = ? AND workspace_id = ? FOR UPDATE").get(params.handoffId, params.workspaceId);
        const latest = await requireLatest(database, params, versionId);
        const clip = await liveClip(database, params, clipId);
        return retireMotionClip(database, clip, latest);
      })();
      await deps.deleteObjects(keys);
      return Response.json({ clips: await clipsOn(database, params, versionId) });
    } catch (error) {
      return failure(error);
    }
  }

  return { list, createUpload, finalize, createLink, update, remove };
}
