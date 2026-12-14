export interface ObjectStore {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<{ bytes: Uint8Array; contentType: string } | null>;
  delete(key: string): Promise<void>;
  createSignedUploadUrl(key: string): Promise<{ signedUrl: string; token: string }>;
  createSignedDownloadUrl(key: string, options?: { expiresIn?: number; download?: boolean | string }): Promise<string>;
  /** Whether a file is stored, without downloading it. Stores without it are checked with get(). */
  exists?(key: string): Promise<boolean>;
  /** Deletes many files in few requests; missing files are not an error. Stores without it delete one by one. */
  deleteMany?(keys: readonly string[]): Promise<void>;
}
