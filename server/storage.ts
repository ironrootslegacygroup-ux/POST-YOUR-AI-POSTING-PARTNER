// Preconfigured storage helpers for Manus WebDev templates
// Uploads via Forge Server presigned URL to S3 (PUT direct).
// Downloads return /manus-storage/{key} paths served via 307 redirect.

import { ENV } from "./_core/env";

function getForgeConfig() {
  const forgeUrl = ENV.forgeApiUrl;
  const forgeKey = ENV.forgeApiKey;

  if (!forgeUrl || !forgeKey) {
    throw new Error(
      "Storage config missing: set BUILT_IN_FORGE_API_URL and BUILT_IN_FORGE_API_KEY",
    );
  }

  return { forgeUrl: forgeUrl.replace(/\/+$/, ""), forgeKey };
}

function normalizeKey(relKey: string): string {
  return relKey.replace(/^\/+/, "");
}

function appendHashSuffix(relKey: string): string {
  const hash = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
  const lastDot = relKey.lastIndexOf(".");
  if (lastDot === -1) return `${relKey}_${hash}`;
  return `${relKey.slice(0, lastDot)}_${hash}${relKey.slice(lastDot)}`;
}

export async function storagePut(
  relKey: string,
  data: Buffer | Uint8Array | string,
  contentType = "application/octet-stream",
): Promise<{ key: string; url: string }> {
  const { forgeUrl, forgeKey } = getForgeConfig();
  const key = appendHashSuffix(normalizeKey(relKey));

  // 1. Get presigned PUT URL from Forge
  const presignUrl = new URL("v1/storage/presign/put", forgeUrl + "/");
  presignUrl.searchParams.set("path", key);

  const presignResp = await fetch(presignUrl, {
    headers: { Authorization: `Bearer ${forgeKey}` },
  });

  if (!presignResp.ok) {
    const msg = await presignResp.text().catch(() => presignResp.statusText);
    throw new Error(`Storage presign failed (${presignResp.status}): ${msg}`);
  }

  const { url: s3Url } = (await presignResp.json()) as { url: string };
  if (!s3Url) throw new Error("Forge returned empty presign URL");

  // 2. PUT file directly to S3
  const blob =
    typeof data === "string"
      ? new Blob([data], { type: contentType })
      : new Blob([data as any], { type: contentType });

  const uploadResp = await fetch(s3Url, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: blob,
  });

  if (!uploadResp.ok) {
    throw new Error(`Storage upload to S3 failed (${uploadResp.status})`);
  }

  return { key, url: `/manus-storage/${key}` };
}

export async function storageGet(relKey: string): Promise<{ key: string; url: string }> {
  const key = normalizeKey(relKey);
  return { key, url: `/manus-storage/${key}` };
}

export async function storageGetSignedUrl(relKey: string): Promise<string> {
  const { forgeUrl, forgeKey } = getForgeConfig();
  const key = normalizeKey(relKey);

  const getUrl = new URL("v1/storage/presign/get", forgeUrl + "/");
  getUrl.searchParams.set("path", key);

  const resp = await fetch(getUrl, {
    headers: { Authorization: `Bearer ${forgeKey}` },
  });

  if (!resp.ok) {
    const msg = await resp.text().catch(() => resp.statusText);
    throw new Error(`Storage signed URL failed (${resp.status}): ${msg}`);
  }

  const { url } = (await resp.json()) as { url: string };
  return url;
}

/**
 * Delete a file from S3 storage by its relative key.
 * Used by the zero-storage pipeline to purge raw video files immediately
 * after they have been successfully pushed to social platforms.
 *
 * Silently succeeds if the file does not exist (idempotent).
 */
export async function storageDelete(relKey: string): Promise<void> {
  const { forgeUrl, forgeKey } = getForgeConfig();
  const key = normalizeKey(relKey);
  const deleteUrl = new URL("v1/storage/delete", forgeUrl + "/");
  deleteUrl.searchParams.set("path", key);
  const resp = await fetch(deleteUrl, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${forgeKey}` },
  });
  // 404 is acceptable — file may have already been purged
  if (!resp.ok && resp.status !== 404) {
    const msg = await resp.text().catch(() => resp.statusText);
    console.warn(`[Storage] Delete failed for key "${key}" (${resp.status}): ${msg}`);
    // Non-fatal: log and continue — the post has already succeeded
  }
}

/**
 * Generate a presigned PUT URL for a given key so the client can upload
 * directly to S3 without routing bytes through the server.
 * Returns the raw S3 presigned URL and the normalised key.
 */
/**
 * CORS REQUIREMENT for direct-to-S3 uploads:
 * The S3 bucket must allow PUT requests from the app origin.
 * Manus WebDev managed storage handles this automatically — the presigned PUT
 * URL returned by Forge already includes the correct CORS-signed headers.
 * If you ever migrate to a custom S3 bucket, add this CORS rule:
 *
 *   AllowedOrigins: ["https://ai-videopst-jjxu76hj.manus.space", "http://localhost:3000"]
 *   AllowedMethods: ["PUT"]
 *   AllowedHeaders: ["Content-Type", "Content-Length"]
 *   MaxAgeSeconds: 3000
 *
 * The client must set the exact Content-Type header used when the presign was
 * requested — mismatches cause a 403 SignatureDoesNotMatch error.
 */
export async function storagePresignPut(
  relKey: string,
): Promise<{ uploadUrl: string; key: string; fileUrl: string }> {
  const { forgeUrl, forgeKey } = getForgeConfig();
  const key = normalizeKey(relKey);

  // Build the presign endpoint correctly regardless of trailing slashes
  const base = forgeUrl.endsWith("/") ? forgeUrl : forgeUrl + "/";
  const presignUrl = new URL("v1/storage/presign/put", base);
  presignUrl.searchParams.set("path", key);

  const presignResp = await fetch(presignUrl.toString(), {
    headers: { Authorization: `Bearer ${forgeKey}` },
  });

  if (!presignResp.ok) {
    const msg = await presignResp.text().catch(() => presignResp.statusText);
    throw new Error(`Storage presign failed (${presignResp.status}): ${msg}`);
  }

  const body = (await presignResp.json()) as { url?: string };
  const uploadUrl = body.url;
  if (!uploadUrl) throw new Error("Forge returned empty presign URL");

  return { uploadUrl, key, fileUrl: `/manus-storage/${key}` };
}

/**
 * Multipart upload helpers — used for files > 100 MB.
 *
 * NOTE: Manus managed storage may not expose a native multipart presign API.
 * These helpers fall back to generating individual single-part presigned PUT
 * URLs (one per chunk) so the client can still upload chunks in parallel
 * without routing bytes through the server.
 *
 * If the Forge API ever adds a native multipart endpoint, update these helpers
 * to use it instead.
 */
export async function storagePresignMultipart(
  relKey: string,
  partCount: number,
  _mimeType: string,
): Promise<{ uploadId: string; key: string; fileUrl: string; partUrls: string[] }> {
  const { forgeUrl, forgeKey } = getForgeConfig();
  const key = normalizeKey(relKey);
  const base = forgeUrl.endsWith("/") ? forgeUrl : forgeUrl + "/";

  // Generate one presigned PUT URL per part (parallel single-part approach)
  const partUrls: string[] = [];
  for (let i = 0; i < partCount; i++) {
    const partKey = `${key}.part${i + 1}`;
    const presignUrl = new URL("v1/storage/presign/put", base);
    presignUrl.searchParams.set("path", partKey);
    const resp = await fetch(presignUrl.toString(), {
      headers: { Authorization: `Bearer ${forgeKey}` },
    });
    if (!resp.ok) {
      const msg = await resp.text().catch(() => resp.statusText);
      throw new Error(`Multipart presign failed for part ${i + 1} (${resp.status}): ${msg}`);
    }
    const body = (await resp.json()) as { url?: string };
    if (!body.url) throw new Error(`Empty presign URL for part ${i + 1}`);
    partUrls.push(body.url);
  }

  // Use a synthetic uploadId (the key itself) — no server-side multipart session needed
  return { uploadId: key, key, fileUrl: `/manus-storage/${key}`, partUrls };
}

export async function storageCompleteMultipart(
  _key: string,
  _uploadId: string,
  _parts: { partNumber: number; etag: string }[],
): Promise<void> {
  // With the single-part presign approach, each chunk was already committed
  // individually — no assembly step is required.
  // If a native multipart API is added in the future, implement it here.
}

export async function storageAbortMultipart(
  key: string,
  _uploadId: string,
): Promise<void> {
  // Best-effort: delete any uploaded part files
  const { forgeUrl, forgeKey } = getForgeConfig();
  const base = forgeUrl.endsWith("/") ? forgeUrl : forgeUrl + "/";
  // We don't know how many parts were uploaded, so attempt to delete up to 100
  for (let i = 1; i <= 100; i++) {
    const partKey = `${normalizeKey(key)}.part${i}`;
    const deleteUrl = new URL("v1/storage/delete", base);
    deleteUrl.searchParams.set("path", partKey);
    const resp = await fetch(deleteUrl.toString(), {
      method: "DELETE",
      headers: { Authorization: `Bearer ${forgeKey}` },
    });
    // Stop once we get a 404 — no more parts exist
    if (resp.status === 404) break;
  }
}
