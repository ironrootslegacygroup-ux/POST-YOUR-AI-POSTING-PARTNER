import { consumeEdit } from "./billing";
/**
 * Resumable, chunked uploads (server side of "select -> it just uploads").
 *   POST /api/uploads/init            {files:[{name,size,type}]} -> creates the draft + one session per file
 *   POST /api/uploads/:id/chunk/:i    raw bytes for chunk i (any order, idempotent, safe to retry)
 *   GET  /api/uploads/:id             {received:number[], totalChunks, complete}
 * When every chunk of every file in a draft has arrived, editing starts on the
 * server — the client can be closed. Works with Background Fetch (Android) and
 * foreground resume (iPhone).
 */
import { freeBytes, sweepStorage } from "./storageSweep";
import express, { type Express, type Request, type Response } from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { sdk } from "./_core/sdk";
import { getUploadRoot, storageUploadFile, durableConfigured } from "./storage";
import { createVideoDraft, getVideoDraft, updateVideoDraft } from "./db";
import { startDraftProcessing } from "./routers/editor";

export const CHUNK_SIZE = 8 * 1024 * 1024;
const MAX_FILE_BYTES = 12 * 1024 * 1024 * 1024; // 20 min of 4K phone video fits
const MAX_VIDEO_SEC = 20 * 60 + 30;
const PARTIAL = path.join(getUploadRoot(), "partial");
fs.mkdirSync(PARTIAL, { recursive: true });

type Session = { id: string; userId: number; draftId: number; name: string; size: number; ext: string; totalChunks: number; received: number[]; key?: string; pendingKey?: string };
const locks = new Map<string, Promise<unknown>>();
function withLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(id) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(id, next.catch(() => {}));
  return next;
}
const metaPath = (id: string) => path.join(PARTIAL, `${id}.json`);
const partPath = (id: string) => path.join(PARTIAL, `${id}.part`);
const read = (id: string): Session | null => { try { return JSON.parse(fs.readFileSync(metaPath(id), "utf8")); } catch { return null; } };
const write = (s: Session) => fs.writeFileSync(metaPath(s.id), JSON.stringify(s));

async function auth(req: Request, res: Response) {
  const user = await sdk.authenticateRequest(req).catch(() => null);
  if (!user?.id) { res.status(401).json({ error: "Authentication required" }); return null; }
  return user;
}

/** All files for the draft are in -> hand off to the server-side editor. */
const started = new Set<number>();
async function maybeStart(draftId: number, userId: number) {
  if (started.has(draftId)) return;
  const draft = await getVideoDraft(draftId, userId);
  if (!draft) return;
  const meta = (typeof draft.generationMetadata === "string" ? JSON.parse(draft.generationMetadata) : draft.generationMetadata ?? {}) as Record<string, unknown>;
  if (meta.stage !== "uploading") return;
  const ids = (meta.uploads as string[]) ?? [];
  const sessions = ids.map(read);
  if (sessions.some((s) => !s?.key)) return;
  const mediaKeys = sessions.map((s) => s!.key!);
  if (started.has(draftId)) return;
  started.add(draftId);
  await updateVideoDraft(draftId, userId, { generationMetadata: { ...meta, stage: "editing", mediaKeys, processing: true } });
  for (const id of ids) fs.promises.unlink(metaPath(id)).catch(() => {});
  startDraftProcessing(draftId, userId, mediaKeys);
}

/** ms since the last chunk landed for any of these uploads (Infinity if none are left on disk). */
export function uploadIdleMs(ids: string[]): number {
  let last = 0;
  for (const id of ids) { try { last = Math.max(last, fs.statSync(metaPath(id)).mtimeMs); } catch { /* finalized or gone */ } }
  return last ? Date.now() - last : Number.POSITIVE_INFINITY;
}
/** Retry after an upload was marked failed: flip the draft back to in-progress. */
async function reviveIfFailed(draftId: number, userId: number) {
  const d = await getVideoDraft(draftId, userId);
  if (d?.status !== "failed") return;
  const meta = (typeof d.generationMetadata === "string" ? JSON.parse(d.generationMetadata) : d.generationMetadata ?? {}) as Record<string, unknown>;
  if (meta.uploadFailed) await updateVideoDraft(draftId, userId, { status: "generating", generationMetadata: { ...meta, uploadFailed: false, error: null, processing: true } });
}

export function registerChunkUpload(app: Express): void {
  app.post("/api/uploads/init", express.json({ limit: "1mb" }), async (req, res) => {
    const user = await auth(req, res); if (!user) return;
    const files = (req.body?.files ?? []) as { name: string; size: number; type?: string; durationSec?: number }[];
    if (!Array.isArray(files) || files.length === 0 || files.length > 20) return res.status(400).json({ error: "Select 1-20 files." });
    if (files.some((f) => !(f.size > 0))) return res.status(400).json({ error: "One of these files is empty. Pick it again." });
    if (files.some((f) => Number(f.durationSec) > MAX_VIDEO_SEC)) return res.status(400).json({ error: "This video is longer than 20 minutes, so POST can't edit it yet. Trim it to 20 minutes or less and try again." });
    if (files.some((f) => f.size > MAX_FILE_BYTES)) return res.status(400).json({ error: "This video file is too big for POST's server (over 12 GB). Save it at 1080p or trim it, then try again." });
    // Room for the upload plus editing work; sweep temp files first before saying no.
    const need = files.reduce((n, f) => n + f.size, 0) * 1.1 + 300e6;
    if (freeBytes() < need) await sweepStorage(true).catch(() => {});
    if (freeBytes() < need) return res.status(507).json({ error: "This video is too big for POST's server right now, so the upload was stopped before it started. Try a shorter video, or try again later." });
    // One upload = one edit (both platform versions). Free tier is capped here, server-side.
    try { await consumeEdit(user); } catch (e) { return res.status(403).json({ error: e instanceof Error ? e.message : "UPGRADE_REQUIRED:edit:starter:limit" }); }
    const context = typeof req.body?.context === "string" ? req.body.context.trim().slice(0, 600) : "";
    const ids = files.map(() => crypto.randomUUID());
    const draftId = await createVideoDraft({
      userId: user.id, title: "Viral Clip", status: "generating", targetPlatforms: ["tiktok", "instagram"],
      generationMetadata: { type: "viral_clip", stage: "uploading", uploads: ids, mediaKeys: [], processing: true, error: null, ...(context ? { context } : {}) },
    });
    const uploads = files.map((f, i) => {
      const ext = (f.name.split(".").pop() || "mp4").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "mp4";
      const s: Session = { id: ids[i], userId: user.id, draftId, name: f.name.slice(0, 200), size: f.size, ext, totalChunks: Math.ceil(f.size / CHUNK_SIZE), received: [] };
      write(s);
      fs.closeSync(fs.openSync(partPath(s.id), "w"));
      return { uploadId: s.id, totalChunks: s.totalChunks };
    });
    res.json({ draftId, chunkSize: CHUNK_SIZE, uploads });
  });

  /** Retry on a failed upload from any device: the user re-picks the files; pieces already here are kept. No new edit is used. */
  app.post("/api/uploads/reattach/:draftId", express.json({ limit: "1mb" }), async (req, res) => {
    const user = await auth(req, res); if (!user) return;
    const draftId = Number(req.params.draftId);
    const draft = await getVideoDraft(draftId, user.id);
    if (!draft) return res.status(404).json({ error: "This video isn't in your queue anymore." });
    const meta = (typeof draft.generationMetadata === "string" ? JSON.parse(draft.generationMetadata) : draft.generationMetadata ?? {}) as Record<string, unknown>;
    if (meta.stage !== "uploading") return res.status(400).json({ error: "This video already finished uploading." });
    const files = (req.body?.files ?? []) as { name: string; size: number }[];
    if (!Array.isArray(files) || files.length === 0 || files.length > 20 || files.some((f) => !(f.size > 0))) return res.status(400).json({ error: "Select 1-20 files." });
    if (files.some((f) => f.size > MAX_FILE_BYTES)) return res.status(400).json({ error: "This video file is too big for POST's server (over 12 GB). Save it at 1080p or trim it, then try again." });
    const old = ((meta.uploads as string[]) ?? []).map(read).filter((s): s is Session => !!s && s.userId === user.id);
    const used = new Set<string>();
    const sessions = files.map((f) => {
      const name = String(f.name).slice(0, 200);
      const match = old.find((s) => !used.has(s.id) && s.name === name && s.size === f.size);
      if (match) { used.add(match.id); return match; }
      const ext = (name.split(".").pop() || "mp4").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "mp4";
      const s: Session = { id: crypto.randomUUID(), userId: user.id, draftId, name, size: f.size, ext, totalChunks: Math.ceil(f.size / CHUNK_SIZE), received: [] };
      write(s);
      fs.closeSync(fs.openSync(partPath(s.id), "w"));
      return s;
    });
    const fresh = sessions.filter((s) => !used.has(s.id)).reduce((n, s) => n + s.size, 0);
    if (freeBytes() < fresh * 1.1 + 300e6) await sweepStorage(true).catch(() => {});
    if (freeBytes() < fresh * 1.1 + 300e6) return res.status(507).json({ error: "This video is too big for POST's server right now, so the upload was stopped before it started. Try a shorter video, or try again later." });
    // Pieces of files that were not picked again are no longer needed.
    for (const s of old) if (!used.has(s.id)) for (const p of [metaPath(s.id), partPath(s.id)]) fs.promises.unlink(p).catch(() => {});
    for (const s of sessions) write(s); // fresh "last activity" so the 30-minute stall timer restarts
    await updateVideoDraft(draftId, user.id, { status: "generating", generationMetadata: { ...meta, uploads: sessions.map((s) => s.id), uploadFailed: false, error: null, processing: true } });
    res.json({ draftId, chunkSize: CHUNK_SIZE, uploads: sessions.map((s) => ({ uploadId: s.id, totalChunks: s.totalChunks })) });
    if (sessions.every((s) => s.key)) maybeStart(draftId, user.id).catch((e) => console.error("[uploads] start failed:", e));
  });

  app.get("/api/uploads/:id", async (req, res) => {
    const user = await auth(req, res); if (!user) return;
    const s = read(req.params.id);
    if (!s) {
      // Pieces gone but the draft never finished uploading: tell the client so it asks for the files again.
      const { getUserVideoDrafts } = await import("./db");
      const owner = (await getUserVideoDrafts(user.id)).find((d) => {
        const m = (typeof d.generationMetadata === "string" ? JSON.parse(d.generationMetadata) : d.generationMetadata ?? {}) as Record<string, unknown>;
        return ((m.uploads as string[]) ?? []).includes(req.params.id) && (m.stage === "uploading" || !!m.uploadFailed);
      });
      if (owner) return res.status(404).json({ complete: false, gone: true, draftId: owner.id });
      return res.json({ complete: true, received: [], totalChunks: 0 }); // finalized + cleaned up
    }
    if (s.userId !== user.id) return res.status(404).json({ error: "Not found" });
    res.json({ complete: !!s.key, received: s.received, totalChunks: s.totalChunks, draftId: s.draftId });
  });

  app.post("/api/uploads/:id/chunk/:index", express.raw({ type: () => true, limit: CHUNK_SIZE + 1024 * 1024 }), async (req, res) => {
    const user = await auth(req, res); if (!user) return;
    const id = req.params.id;
    const index = Number(req.params.index);
    const body = req.body as Buffer;
    try {
      const out = await withLock(id, async () => {
        const s = read(id);
        if (!s || s.userId !== user.id) return { status: 404 as const };
        if (s.key) return { status: 200 as const, s };
        if (!Number.isInteger(index) || index < 0 || index >= s.totalChunks) return { status: 400 as const };
        const expected = index === s.totalChunks - 1 ? s.size - index * CHUNK_SIZE : CHUNK_SIZE;
        if (!s.received.includes(index)) {
          if (!Buffer.isBuffer(body) || body.length !== expected) return { status: 400 as const };
          const fd = await fs.promises.open(partPath(id), "r+");
          try { await fd.write(body, 0, body.length, index * CHUNK_SIZE); } finally { await fd.close(); }
          s.received.push(index);
        }
        if (s.received.length === s.totalChunks) {
          const key = s.pendingKey ?? `videos/${s.userId}/${Date.now()}_${id.slice(0, 8)}.${s.ext}`;
          s.pendingKey = key; write(s);
          const dest = path.join(getUploadRoot(), key);
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          if (!fs.existsSync(dest)) await fs.promises.rename(partPath(id), dest);
          // Durable before editing starts: Render disk is ephemeral, a restart
          // between upload and edit must not lose the footage. On failure the
          // session stays unkeyed so a chunk retry re-attempts finalize.
          if (durableConfigured()) await storageUploadFile(key, dest);
          s.key = key;
        }
        write(s);
        return { status: 200 as const, s };
      });
      if (out.status !== 200) return res.status(out.status).json({ error: "Bad chunk" });
      await reviveIfFailed(out.s.draftId, out.s.userId).catch(() => {});
      res.json({ ok: true, complete: !!out.s.key });
      if (out.s.key) maybeStart(out.s.draftId, out.s.userId).catch((e) => console.error("[uploads] start failed:", e));
    } catch (e) {
      console.error("[uploads] chunk error:", e);
      res.status(500).json({ error: "Chunk write failed" });
    }
  });
}
