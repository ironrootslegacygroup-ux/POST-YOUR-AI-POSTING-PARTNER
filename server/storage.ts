// Local-disk storage layer (Emergent-native replacement for Manus Forge S3).
//
// Files are written under ./.data/uploads/{key} and served publicly via the
// Express route registered in _core/storageProxy.ts at both /files/{key} and
// /manus-storage/{key}. Public URLs are absolute (ENV.appBaseUrl + /files/key)
// so external services such as Fal.ai can fetch them.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { ENV } from "./_core/env";

const UPLOAD_ROOT = path.resolve(process.cwd(), ".data", "uploads");

export function getUploadRoot(): string {
  return UPLOAD_ROOT;
}

function ensureDirFor(fullPath: string) {
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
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

/** Build the absolute, publicly-fetchable URL for a stored key. */
export function publicUrlForKey(key: string): string {
  const base = ENV.appBaseUrl.replace(/\/+$/, "");
  return `${base}/files/${encodeURI(key)}`;
}

export async function storagePut(
  relKey: string,
  data: Buffer | Uint8Array | string,
  _contentType = "application/octet-stream",
): Promise<{ key: string; url: string }> {
  const key = appendHashSuffix(normalizeKey(relKey));
  const fullPath = path.join(UPLOAD_ROOT, key);
  ensureDirFor(fullPath);
  const buffer =
    typeof data === "string" ? Buffer.from(data) : Buffer.from(data as Uint8Array);
  await fs.promises.writeFile(fullPath, buffer);
  return { key, url: publicUrlForKey(key) };
}

export async function storageGet(relKey: string): Promise<{ key: string; url: string }> {
  const key = normalizeKey(relKey);
  return { key, url: publicUrlForKey(key) };
}

export async function storageGetSignedUrl(relKey: string): Promise<string> {
  return publicUrlForKey(normalizeKey(relKey));
}

/** Delete a stored file. Idempotent — missing files are ignored. */
export async function storageDelete(relKey: string): Promise<void> {
  const key = normalizeKey(relKey);
  const fullPath = path.join(UPLOAD_ROOT, key);
  await fs.promises.unlink(fullPath).catch(() => {});
}

/**
 * "Presign" a PUT. There is no S3 here — we return an upload URL that points
 * back at our own raw-PUT endpoint (registered in storageProxy.ts) so the
 * client can still upload a file directly without routing through tRPC.
 */
export async function storagePresignPut(
  relKey: string,
): Promise<{ uploadUrl: string; key: string; fileUrl: string }> {
  const key = appendHashSuffix(normalizeKey(relKey));
  const base = ENV.appBaseUrl.replace(/\/+$/, "");
  const uploadUrl = `${base}/api/storage-put?key=${encodeURIComponent(key)}`;
  return { uploadUrl, key, fileUrl: publicUrlForKey(key) };
}

// ── Multipart (simplified: one presigned PUT per part) ──────────────────────
export async function storagePresignMultipart(
  relKey: string,
  partCount: number,
  _mimeType: string,
): Promise<{ uploadId: string; key: string; fileUrl: string; partUrls: string[] }> {
  const key = appendHashSuffix(normalizeKey(relKey));
  const base = ENV.appBaseUrl.replace(/\/+$/, "");
  const partUrls: string[] = [];
  for (let i = 0; i < partCount; i++) {
    partUrls.push(
      `${base}/api/storage-put?key=${encodeURIComponent(`${key}.part${i + 1}`)}`,
    );
  }
  return { uploadId: key, key, fileUrl: publicUrlForKey(key), partUrls };
}

export async function storageCompleteMultipart(
  key: string,
  _uploadId: string,
  parts: { partNumber: number; etag: string }[],
): Promise<void> {
  // Assemble the part files into the final object, then remove the parts.
  const normKey = normalizeKey(key);
  const finalPath = path.join(UPLOAD_ROOT, normKey);
  ensureDirFor(finalPath);
  const ordered = [...parts].sort((a, b) => a.partNumber - b.partNumber);
  const out = fs.createWriteStream(finalPath);
  try {
    for (const p of ordered) {
      const partPath = path.join(UPLOAD_ROOT, `${normKey}.part${p.partNumber}`);
      if (fs.existsSync(partPath)) {
        await new Promise<void>((resolve, reject) => {
          const rs = fs.createReadStream(partPath);
          rs.on("error", reject);
          rs.on("end", resolve);
          rs.pipe(out, { end: false });
        });
      }
    }
  } finally {
    out.end();
  }
  for (const p of ordered) {
    await fs.promises
      .unlink(path.join(UPLOAD_ROOT, `${normKey}.part${p.partNumber}`))
      .catch(() => {});
  }
}

export async function storageAbortMultipart(key: string, _uploadId: string): Promise<void> {
  const normKey = normalizeKey(key);
  for (let i = 1; i <= 100; i++) {
    const partPath = path.join(UPLOAD_ROOT, `${normKey}.part${i}`);
    if (!fs.existsSync(partPath)) break;
    await fs.promises.unlink(partPath).catch(() => {});
  }
}
