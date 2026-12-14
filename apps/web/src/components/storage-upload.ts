"use client";

export type SignedStorageUpload = {
  storageUrl: string;
  bucket: string;
  uploadProtocol?: "tus" | "direct";
  path: string;
  token: string;
  contentType: string;
};

const resumableThresholdBytes = 6 * 1024 * 1024;
const resumableChunkBytes = 6 * 1024 * 1024;

function uploadRequest(input: {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: Blob | null;
  onProgress?: (loaded: number) => void;
}) {
  return new Promise<XMLHttpRequest>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(input.method, input.url);
    xhr.withCredentials = false;
    for (const [name, value] of Object.entries(input.headers)) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) input.onProgress?.(event.loaded);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr);
      else reject(new Error(`Supabase Storage rejected the upload (HTTP ${xhr.status}).`));
    };
    xhr.onerror = () => reject(new Error("Supabase Storage upload failed because the network connection was interrupted."));
    xhr.onabort = () => reject(new Error("The upload was canceled."));
    xhr.send(input.body ?? null);
  });
}

function signedUploadUrl(intent: SignedStorageUpload) {
  const storageUrl = new URL(intent.storageUrl);
  const path = intent.path.split("/").map((segment) => encodeURIComponent(segment)).join("/");
  const url = new URL(
    `/storage/v1/object/upload/sign/${encodeURIComponent(intent.bucket)}/${path}`,
    storageUrl.origin,
  );
  url.searchParams.set("token", intent.token);
  return url.toString();
}

function encodeUploadMetadata(value: string) {
  return btoa(value);
}

/**
 * Uploads a file straight to Supabase Storage with a signed upload token from the server: one PUT
 * for small files (and in local development), resumable TUS chunks above 6 MB. The bytes never go
 * through a serverless function.
 */
export async function uploadToSignedStorage(file: Blob, intent: SignedStorageUpload, onProgress: (ratio: number) => void) {
  const storageUrl = new URL(intent.storageUrl);
  if (!/^https?:$/.test(storageUrl.protocol) || !intent.bucket || !intent.path || !intent.token) {
    throw new Error("Supabase returned an invalid upload credential.");
  }

  if (intent.uploadProtocol === "direct" || file.size <= resumableThresholdBytes) {
    await uploadRequest({
      method: "PUT",
      url: signedUploadUrl(intent),
      headers: { "Content-Type": intent.contentType },
      body: file,
      onProgress: (loaded) => onProgress(Math.min(1, loaded / file.size)),
    });
    onProgress(1);
    return;
  }

  const endpoint = new URL("/storage/v1/upload/resumable", storageUrl.origin).toString();
  const metadata = [
    ["bucketName", intent.bucket],
    ["objectName", intent.path],
    ["contentType", intent.contentType],
    ["cacheControl", "3600"],
  ].map(([key, value]) => `${key} ${encodeUploadMetadata(value)}`).join(",");
  const created = await uploadRequest({
    method: "POST",
    url: endpoint,
    headers: {
      "Tus-Resumable": "1.0.0",
      "Upload-Length": String(file.size),
      "Upload-Metadata": metadata,
      "x-signature": intent.token,
    },
  });
  const location = created.getResponseHeader("Location");
  if (!location) throw new Error("Supabase did not return a resumable upload URL.");
  const uploadUrl = new URL(location, endpoint);
  if (uploadUrl.origin !== storageUrl.origin) throw new Error("Supabase returned an upload URL on an unexpected host.");

  let offset = 0;
  while (offset < file.size) {
    const chunk = file.slice(offset, Math.min(offset + resumableChunkBytes, file.size));
    const sentOffset = offset;
    const response = await uploadRequest({
      method: "PATCH",
      url: uploadUrl.toString(),
      headers: {
        "Tus-Resumable": "1.0.0",
        "Upload-Offset": String(offset),
        "Content-Type": "application/offset+octet-stream",
        "x-signature": intent.token,
      },
      body: chunk,
      onProgress: (loaded) => onProgress(Math.min(1, (sentOffset + loaded) / file.size)),
    });
    const nextOffset = Number(response.getResponseHeader("Upload-Offset"));
    if (nextOffset !== offset + chunk.size) throw new Error("Supabase did not confirm the full upload chunk.");
    offset = nextOffset;
  }
  onProgress(1);
}

