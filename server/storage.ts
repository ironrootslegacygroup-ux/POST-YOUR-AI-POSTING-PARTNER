// Durable media storage: Supabase Storage (private bucket "post-media") with
// local disk (.data/uploads) as a working cache for ffmpeg.
//
// Why: Render's filesystem is ephemeral — deploys/restarts wipe .data, which
// lost Jan 1 2027 uploads ("No valid media files found for editing").
// Every stored key is uploaded to Supabase when configured; reads restore
// missing local files from Supabase on demand. Public URLs stay
// {APP_BASE_URL}/files/{key} and are proxied by _core/storageProxy.ts, so
// Review Queue playback/download URLs survive restarts unchanged.
//
// Required env (Joseph pastes in Render, never in chat):
//   SUPABASE_SERVICE_ROLE_KEY  (or SUPABASE_SECRET_KEY)
// Optional:
//   SUPABASE_URL          default https://gkyomnkgzokkeqkwykel.supabase.co
//   SUPABASE_MEDIA_BUCKET default post-media
// Without the key, behavior falls back to local-only (old behavior) and logs
// a loud warning — media will NOT survive a restart in that state.
//
// Supabase free tier caps a single object upload (~50MB), so files larger
// than PART_BYTES are stored as {key}.sbpart1..N plus {key}.sbmanifest.json
// and reassembled transparently on download.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { ENV } from "./_core/env";

const UPLOAD_ROOT = path.resolve(process.cwd(), ".data", "uploads");
export const PART_BYTES = 16 * 1024 * 1024; // streamed in slices; never a whole-file buffer

export function getUploadRoot(): string {
  return UPLOAD_ROOT;
}

function supabaseUrl(): string {
  return (process.env.SUPABASE_URL || "https://gkyomnkgzokkeqkwykel.supabase.co").replace(/\/+$/, "");
}
function serviceKey(): string {
  return process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || "";
}
function bucket(): string {
  return process.env.SUPABASE_MEDIA_BUCKET || "post-media";
}
export function durableConfigured(): boolean {
  return !!serviceKey();
}

let warned = false;
function warnLocalOnly() {
  if (warned) return;
  warned = true;
  console.warn("[storage] SUPABASE_SERVICE_ROLE_KEY not set — media is LOCAL ONLY and will be lost on restart/deploy. Set it in Render env.");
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

const MIME: Record<string, string> = {
  mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm", mkv: "video/x-matroska",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif",
  mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", json: "application/json",
};
export function mimeForKey(key: string): string {
  return MIME[key.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";
}

function objectUrl(key: string): string {
  return `${supabaseUrl()}/storage/v1/object/${bucket()}/${key.split("/").map(encodeURIComponent).join("/")}`;
}
function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const k = serviceKey();
  return { apikey: k, Authorization: `Bearer ${k}`, ...extra };
}

async function putObject(key: string, body: Buffer | fs.ReadStream, contentType: string, size?: number, timeoutMs = 60_000): Promise<void> {
  const init: RequestInit & { duplex?: string } = {
    method: "POST",
    headers: authHeaders({ "Content-Type": contentType, "x-upsert": "true", ...(size ? { "Content-Length": String(size) } : {}) }),
    body: body as never,
    signal: AbortSignal.timeout(timeoutMs),
  };
  if (body instanceof fs.ReadStream) init.duplex = "half";
  const res = await fetch(objectUrl(key), init);
  if (!res.ok) throw new Error(`Supabase upload failed for ${key}: ${res.status} ${(await res.text()).slice(0, 300)}`);
}

async function getObject(key: string): Promise<Response | null> {
  const res = await fetch(objectUrl(key), { headers: authHeaders(), signal: AbortSignal.timeout(60_000) });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`Supabase download failed for ${key}: ${res.status}`);
  return res;
}

async function deleteObject(key: string): Promise<void> {
  await fetch(objectUrl(key), { method: "DELETE", headers: authHeaders(), signal: AbortSignal.timeout(60_000) }).catch(() => {});
}

type Manifest = { parts: number; size: number; contentType: string };
const manifestKey = (key: string) => `${key}.sbmanifest.json`;
const partKey = (key: string, i: number) => `${key}.sbpart${i + 1}`;

/** Upload a local file to durable storage under an exact key (parted if large). No-op (warn) when unconfigured. */
export async function storageUploadFile(key: string, localPath: string, contentType = mimeForKey(key), timeoutMs = 120_000): Promise<boolean> {
  const norm = normalizeKey(key);
  if (!durableConfigured()) { warnLocalOnly(); return false; }
  const size = fs.statSync(localPath).size;
  if (size <= PART_BYTES) {
    await putObject(norm, fs.createReadStream(localPath), contentType, size, timeoutMs);
    await deleteObject(manifestKey(norm));
    return true;
  }
  const parts = Math.ceil(size / PART_BYTES);
  for (let i = 0; i < parts; i++) {
    const start = i * PART_BYTES;
    const len = Math.min(PART_BYTES, size - start);
    // Stream the slice from disk — never hold a part (or the file) in memory.
    await putObject(partKey(norm, i), fs.createReadStream(localPath, { start, end: start + len - 1 }), "application/octet-stream", len, timeoutMs);
  }
  const manifest: Manifest = { parts, size, contentType };
  await putObject(manifestKey(norm), Buffer.from(JSON.stringify(manifest)), "application/json");
  await deleteObject(norm);
  return true;
}

/** True when the key exists durably (single object or manifest). */
export async function storageExistsDurable(key: string): Promise<boolean> {
  if (!durableConfigured()) return false;
  const norm = normalizeKey(key);
  for (const k of [norm, manifestKey(norm)]) {
    const res = await fetch(objectUrl(k), { method: "HEAD", headers: authHeaders(), signal: AbortSignal.timeout(60_000) }).catch(() => null);
    if (res?.ok) return true;
  }
  return false;
}

/**
 * Return a local path for key, restoring it from durable storage if the
 * local copy is gone (restart/deploy). Null when it exists nowhere.
 */
export async function ensureLocalFile(key: string): Promise<string | null> {
  const norm = normalizeKey(key);
  const full = path.join(UPLOAD_ROOT, norm);
  if (!full.startsWith(UPLOAD_ROOT)) return null;
  if (fs.existsSync(full) && fs.statSync(full).size > 0) return full;
  if (!durableConfigured()) { warnLocalOnly(); return null; }
  ensureDirFor(full);
  const tmp = `${full}.restore-${crypto.randomUUID().slice(0, 8)}`;
  try {
    const single = await getObject(norm);
    if (single?.body) {
      await pipeline(Readable.fromWeb(single.body as never), fs.createWriteStream(tmp));
    } else {
      const manRes = await getObject(manifestKey(norm));
      if (!manRes) return null;
      const manifest = (await manRes.json()) as Manifest;
      const out = fs.createWriteStream(tmp);
      try {
        for (let i = 0; i < manifest.parts; i++) {
          const part = await getObject(partKey(norm, i));
          if (!part?.body) throw new Error(`Missing part ${i + 1} for ${norm}`);
          await pipeline(Readable.fromWeb(part.body as never), out, { end: false });
        }
      } finally { out.end(); }
      await new Promise<void>((resolve, reject) => { out.on("finish", resolve); out.on("error", reject); });
    }
    await fs.promises.rename(tmp, full);
    return full;
  } catch (e) {
    await fs.promises.unlink(tmp).catch(() => {});
    console.error(`[storage] restore failed for ${norm}:`, e);
    return null;
  }
}

/** Stream a durable object (single or parted) for the /files proxy. Null when absent. */
export async function storageFetchDurable(key: string, range?: string): Promise<{ stream: Readable; contentType: string; status: number; headers: Record<string, string> } | null> {
  if (!durableConfigured()) return null;
  const norm = normalizeKey(key);
  const res = await fetch(objectUrl(norm), { headers: authHeaders(range ? { Range: range } : {}), signal: AbortSignal.timeout(60_000) });
  if (res.ok && res.body) {
    const headers: Record<string, string> = {};
    for (const h of ["content-length", "content-range", "accept-ranges"]) {
      const v = res.headers.get(h); if (v) headers[h] = v;
    }
    return { stream: Readable.fromWeb(res.body as never), contentType: res.headers.get("content-type") || mimeForKey(norm), status: res.status, headers };
  }
  // Parted object: restore locally once, then serve from disk (range handled by caller via sendFile).
  const local = await ensureLocalFile(norm);
  if (!local) return null;
  return { stream: fs.createReadStream(local), contentType: mimeForKey(norm), status: 200, headers: { "content-length": String(fs.statSync(local).size) } };
}

/** Build the absolute, publicly-fetchable URL for a stored key. */
export function publicUrlForKey(key: string): string {
  const base = ENV.appBaseUrl.replace(/\/+$/, "");
  return `${base}/files/${encodeURI(key)}`;
}

export async function storagePut(
  relKey: string,
  data: Buffer | Uint8Array | string,
  contentType = "application/octet-stream",
): Promise<{ key: string; url: string }> {
  const key = appendHashSuffix(normalizeKey(relKey));
  const fullPath = path.join(UPLOAD_ROOT, key);
  ensureDirFor(fullPath);
  const buffer = typeof data === "string" ? Buffer.from(data) : Buffer.from(data as Uint8Array);
  await fs.promises.writeFile(fullPath, buffer);
  await storageUploadFile(key, fullPath, contentType === "application/octet-stream" ? mimeForKey(key) : contentType);
  return { key, url: publicUrlForKey(key) };
}

export async function storageGet(relKey: string): Promise<{ key: string; url: string }> {
  const key = normalizeKey(relKey);
  return { key, url: publicUrlForKey(key) };
}

export async function storageGetSignedUrl(relKey: string): Promise<string> {
  return publicUrlForKey(normalizeKey(relKey));
}

/** Delete a stored file locally and durably. Idempotent. */
export async function storageDelete(relKey: string): Promise<void> {
  const key = normalizeKey(relKey);
  await fs.promises.unlink(path.join(UPLOAD_ROOT, key)).catch(() => {});
  if (!durableConfigured()) return;
  const manRes = await getObject(manifestKey(key)).catch(() => null);
  if (manRes) {
    const manifest = (await manRes.json().catch(() => null)) as Manifest | null;
    if (manifest) for (let i = 0; i < manifest.parts; i++) await deleteObject(partKey(key, i));
    await deleteObject(manifestKey(key));
  }
  await deleteObject(key);
}

/** "Presign" a PUT to our own raw-PUT endpoint (storageProxy writes + uploads durably). */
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
    partUrls.push(`${base}/api/storage-put?key=${encodeURIComponent(`${key}.part${i + 1}`)}`);
  }
  return { uploadId: key, key, fileUrl: publicUrlForKey(key), partUrls };
}

export async function storageCompleteMultipart(
  key: string,
  _uploadId: string,
  parts: { partNumber: number; etag: string }[],
): Promise<void> {
  const normKey = normalizeKey(key);
  const finalPath = path.join(UPLOAD_ROOT, normKey);
  ensureDirFor(finalPath);
  const ordered = [...parts].sort((a, b) => a.partNumber - b.partNumber);
  const out = fs.createWriteStream(finalPath);
  try {
    for (const p of ordered) {
      const partPath = path.join(UPLOAD_ROOT, `${normKey}.part${p.partNumber}`);
      const local = fs.existsSync(partPath) ? partPath : await ensureLocalFile(`${normKey}.part${p.partNumber}`);
      if (local) {
        await new Promise<void>((resolve, reject) => {
          const rs = fs.createReadStream(local);
          rs.on("error", reject);
          rs.on("end", resolve);
          rs.pipe(out, { end: false });
        });
      }
    }
  } finally {
    out.end();
  }
  await new Promise<void>((resolve, reject) => { out.on("finish", resolve); out.on("error", reject); });
  for (const p of ordered) await storageDelete(`${normKey}.part${p.partNumber}`).catch(() => {});
  await storageUploadFile(normKey, finalPath);
}

export async function storageAbortMultipart(key: string, _uploadId: string): Promise<void> {
  const normKey = normalizeKey(key);
  for (let i = 1; i <= 100; i++) {
    const partPath = path.join(UPLOAD_ROOT, `${normKey}.part${i}`);
    if (!fs.existsSync(partPath) && !(await storageExistsDurable(`${normKey}.part${i}`))) break;
    await storageDelete(`${normKey}.part${i}`).catch(() => {});
  }
}
