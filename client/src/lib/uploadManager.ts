/**
 * Resumable upload manager (app-wide singleton).
 * - Starts when the user taps Start edit; editing starts on the server when the last chunk lands.
 * - Android Chrome: hands chunks to Background Fetch so it keeps going with the app closed.
 * - Everywhere else: uploads in the page and resumes (missing chunks only) when POST is reopened.
 * Each pass sends every missing chunk once. If anything is still missing, or nothing moves for
 * STALL_MS, the job stops and reports `failed` — the user taps Retry. No silent retry loops.
 * Pending files are kept in IndexedDB so Retry works even after the tab was closed.
 */
type Upload = { uploadId: string; totalChunks: number; file: Blob };
type Job = { draftId: number; chunkSize: number; uploads: Upload[] };
export type Progress = { draftId: number; sent: number; total: number; done: boolean; failed?: string; gone?: boolean };
const STALL_MS = 60_000; // background-fetch "no progress" check
const CHUNK_ABORT_MS = 10 * 60_000; // one 8 MB piece on a slow phone link can take minutes
const lastProgress = new Map<number, Progress>();
export const progressOf = (draftId: number) => lastProgress.get(draftId);
class GoneError extends Error {}

const listeners = new Set<(p: Progress) => void>();
const running = new Set<number>();
export const onUploadProgress = (fn: (p: Progress) => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const emit = (p: Progress) => { lastProgress.set(p.draftId, p); listeners.forEach((fn) => fn(p)); };

// ── IndexedDB persistence ───────────────────────────────────────────────────
const DB = "post-uploads";
function idb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 2);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains("jobs")) r.result.createObjectStore("jobs", { keyPath: "draftId" });
      if (!r.result.objectStoreNames.contains("picks")) r.result.createObjectStore("picks");
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>, store = "jobs"): Promise<T> {
  const db = await idb();
  return new Promise((res, rej) => {
    const req = fn(db.transaction(store, mode).objectStore(store));
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}
const saveJob = (j: Job) => tx("readwrite", (s) => s.put(j)).catch(() => {});
const dropJob = (id: number) => tx("readwrite", (s) => s.delete(id)).catch(() => {});
const allJobs = () => tx<Job[]>("readonly", (s) => s.getAll() as IDBRequest<Job[]>).catch(() => [] as Job[]);

// Files the user is still choosing — kept on the device so a slow pick (or a reloaded tab) loses nothing.
export const savePicks = (files: File[]) => tx("readwrite", (s) => s.put(files, "current"), "picks").catch(() => {});
export const loadPicks = () => tx<File[] | undefined>("readonly", (s) => s.get("current") as IDBRequest<File[] | undefined>, "picks").then((f) => f ?? []).catch(() => [] as File[]);
export const clearPicks = () => tx("readwrite", (s) => s.delete("current"), "picks").catch(() => {});

// ── Transfer ────────────────────────────────────────────────────────────────
async function received(uploadId: string): Promise<{ complete: boolean; got: Set<number> }> {
  const r = await fetch(`${import.meta.env.BASE_URL}api/uploads/${uploadId}`, { credentials: "include" });
  if (r.status === 404 && ((await r.clone().json().catch(() => ({}))) as { gone?: boolean }).gone) throw new GoneError("gone");
  if (!r.ok) throw new Error(`status ${r.status}`);
  const d = (await r.json()) as { complete: boolean; received: number[] };
  return { complete: d.complete, got: new Set(d.received) };
}

const chunkUrl = (u: Upload, i: number) => `${import.meta.env.BASE_URL}api/uploads/${u.uploadId}/chunk/${i}`;
const slice = (j: Job, u: Upload, i: number) => u.file.slice(i * j.chunkSize, Math.min(u.file.size, (i + 1) * j.chunkSize));

async function tryBackgroundFetch(j: Job, todo: { u: Upload; i: number }[]): Promise<boolean> {
  try {
    const reg = await navigator.serviceWorker?.ready;
    const bf = (reg as unknown as { backgroundFetch?: { fetch: (id: string, reqs: Request[], opts: object) => Promise<unknown> } })?.backgroundFetch;
    if (!bf || todo.length === 0) return false;
    const reqs = todo.map(({ u, i }) => new Request(chunkUrl(u, i), { method: "POST", body: slice(j, u, i), headers: { "Content-Type": "application/octet-stream" }, credentials: "include" }));
    const total = todo.reduce((s, { u, i }) => s + slice(j, u, i).size, 0);
    await bf.fetch(`post-upload-${j.draftId}-${Date.now()}`, reqs, { title: "Uploading to POST", uploadTotal: total, icons: [{ src: "/icons/post-192.png", sizes: "192x192" }] });
    return true;
  } catch { return false; }
}

const active = new Map<number, Job>();
// Leaving POST mid-upload: hand the remaining chunks to Background Fetch (Android Chrome).
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState !== "hidden") return;
    for (const j of Array.from(active.values())) {
      const todo: { u: Upload; i: number }[] = [];
      for (const u of j.uploads) {
        const st = await received(u.uploadId).catch(() => null);
        if (!st || st.complete) continue;
        for (let i = 0; i < u.totalChunks; i++) if (!st.got.has(i)) todo.push({ u, i });
      }
      await tryBackgroundFetch(j, todo);
    }
  });
}

function sendChunk(u: Upload, i: number, j: Job): Promise<boolean> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), CHUNK_ABORT_MS);
  return fetch(chunkUrl(u, i), { method: "POST", body: slice(j, u, i), headers: { "Content-Type": "application/octet-stream" }, credentials: "include", signal: ctl.signal })
    .then((r) => r.ok).catch(() => false).finally(() => clearTimeout(t));
}

async function missing(j: Job) {
  const todo: { u: Upload; i: number }[] = [];
  for (const u of j.uploads) {
    const st = await received(u.uploadId);
    if (st.complete) continue;
    for (let i = 0; i < u.totalChunks; i++) if (!st.got.has(i)) todo.push({ u, i });
  }
  return todo;
}

async function runJob(j: Job) {
  if (running.has(j.draftId)) return;
  running.add(j.draftId);
  // Keep the screen awake while sending (phones pause uploads when the screen locks).
  const wake = await (navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request("screen").catch(() => null);
  active.set(j.draftId, j);
  const total = j.uploads.reduce((s, u) => s + u.totalChunks, 0);
  const fail = (sent: number, why: string) => emit({ draftId: j.draftId, sent, total, done: false, failed: why });
  const gone = async () => { await dropJob(j.draftId); emit({ draftId: j.draftId, sent: 0, total, done: false, gone: true, failed: "POST no longer has the pieces of this upload. Pick the same photos and videos again." }); };
  try {
    let todo = await missing(j).catch((e) => (e instanceof GoneError ? "gone" as const : null));
    if (todo === "gone") return gone();
    if (!todo) return fail(0, "We couldn't reach POST. Check your connection and tap Retry.");
    // Hidden tab on Android: the browser carries it; watch for progress, then finish in the page.
    if (todo.length && document.visibilityState === "hidden" && (await tryBackgroundFetch(j, todo))) {
      let last = todo.length, quietSince = Date.now();
      while (todo.length && Date.now() - quietSince < STALL_MS) {
        await new Promise((r) => setTimeout(r, 5000));
        todo = (await missing(j).catch(() => null)) ?? todo;
        emit({ draftId: j.draftId, sent: total - todo.length, total, done: false });
        if (todo.length < last) { last = todo.length; quietSince = Date.now(); }
      }
    }
    let sent = total - todo.length;
    emit({ draftId: j.draftId, sent, total, done: false });
    let idx = 0;
    const worker = async () => {
      while (idx < todo!.length) {
        const { u, i } = todo![idx++];
        if (await sendChunk(u, i, j)) emit({ draftId: j.draftId, sent: ++sent, total, done: false });
      }
    };
    await worker(); // one piece at a time: on a slow phone link, parallel pieces just starve each other
    const left = await missing(j).catch((e) => (e instanceof GoneError ? "gone" as const : null));
    if (left === "gone") return gone();
    if (!left) return fail(sent, "We couldn't reach POST. Check your connection and tap Retry.");
    if (left.length) return fail(total - left.length, sent === total - todo.length ? "Your upload stalled. Check your connection and tap Retry." : "Your upload stopped partway. Tap Retry to send the rest.");
    emit({ draftId: j.draftId, sent: total, total, done: true });
    await dropJob(j.draftId);
  } finally { running.delete(j.draftId); active.delete(j.draftId); void wake?.release().catch(() => {}); }
}

/** Retry button: resume a failed/stalled upload (only the missing pieces are sent). */
export async function retryUpload(draftId: number): Promise<boolean | "running"> {
  if (running.has(draftId)) return "running";
  const j = (await allJobs()).find((x) => x.draftId === draftId);
  if (!j) return false;
  void runJob(j);
  return true;
}

/** Start edit -> upload begins. Returns the draft id that will land in the Review Queue. */
function videoSeconds(f: File): Promise<number> {
  if (!f.type.startsWith("video/")) return Promise.resolve(0);
  return new Promise((resolve) => {
    const v = document.createElement("video");
    const url = URL.createObjectURL(f);
    const done = (s: number) => { URL.revokeObjectURL(url); resolve(Number.isFinite(s) ? s : 0); };
    v.preload = "metadata";
    v.onloadedmetadata = () => done(v.duration);
    v.onerror = () => done(0);
    setTimeout(() => done(0), 8000);
    v.src = url;
  });
}

export async function startUpload(files: File[], context?: string): Promise<number> {
  const secs = await Promise.all(files.map(videoSeconds));
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 45_000);
  const r = await fetch(`${import.meta.env.BASE_URL}api/uploads/init`, {
    method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, signal: ctl.signal,
    body: JSON.stringify({ files: files.map((f, i) => ({ name: f.name, size: f.size, type: f.type, durationSec: secs[i] || undefined })), context: context?.trim() || undefined }),
  }).catch(() => null).finally(() => clearTimeout(t));
  if (!r) throw Object.assign(new Error("We couldn't reach POST. Check your connection and try again."), { retryable: true });
  if (!r.ok) {
    const body = (await r.json().catch(() => null)) as { error?: unknown } | null;
    const err = typeof body?.error === "string" ? body.error : null;
    if (!err) throw Object.assign(new Error(`POST's server didn't answer properly (code ${r.status}). Your video is fine — tap Retry in a moment.`), { retryable: true });
    if (err.startsWith("UPGRADE_REQUIRED:")) window.dispatchEvent(new CustomEvent("post:upgrade", { detail: err }));
    throw Object.assign(new Error(err), { retryable: r.status >= 500 && r.status !== 507 });
  }
  const d = (await r.json()) as { draftId: number; chunkSize: number; uploads: { uploadId: string; totalChunks: number }[] };
  const job: Job = { draftId: d.draftId, chunkSize: d.chunkSize, uploads: d.uploads.map((u, i) => ({ ...u, file: files[i] })) };
  await saveJob(job);
  void runJob(job);
  return d.draftId;
}

/** On app open / when POST comes back to the foreground: finish any unfinished uploads. */
export async function resumeUploads() {
  for (const j of await allJobs()) await runJob(j);
}

/** Does this device still hold the files for this draft's upload? */
export const hasLocalUpload = async (draftId: number) => (await allJobs()).some((j) => j.draftId === draftId);

/** Retry from any device: re-pick the same files; only pieces POST doesn't have yet are sent. */
export async function reattachUpload(draftId: number, files: File[]): Promise<void> {
  const r = await fetch(`${import.meta.env.BASE_URL}api/uploads/reattach/${draftId}`, {
    method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ files: files.map((f) => ({ name: f.name, size: f.size })) }),
  }).catch(() => null);
  if (!r) throw new Error("We couldn't reach POST. Check your connection and tap Retry.");
  const body = (await r.json().catch(() => null)) as { error?: string; draftId: number; chunkSize: number; uploads: { uploadId: string; totalChunks: number }[] } | null;
  if (!r.ok || !body?.uploads) throw new Error(body?.error ?? `POST's server didn't answer properly (code ${r.status}). Tap Retry in a moment.`);
  const job: Job = { draftId, chunkSize: body.chunkSize, uploads: body.uploads.map((u, i) => ({ ...u, file: files[i] })) };
  await saveJob(job);
  void runJob(job);
}
