import fs from "node:fs";
import path from "node:path";
import { getUploadRoot, storageDelete } from "./storage";
import { getDb } from "./db";
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { videoDrafts, notifications, scheduledPosts, captureSessions, viralityProposals, securityAuditLogs } from "../drizzle/schema";

const DONE_GRACE_MS = 30 * 60_000; // time for the phone download / share sheet to finish

const metaOf = (m: unknown) => (typeof m === "string" ? JSON.parse(m || "{}") : m ?? {}) as Record<string, unknown>;

/** Approve → saved/posted → POST deletes everything it holds for that edit (draft, edit, sources once unused). */
async function purgeDoneDrafts(root: string, del: (p: string) => void): Promise<number> {
  const d = await getDb();
  if (!d) return 0;
  const rows = await d.select().from(videoDrafts).where(inArray(videoDrafts.status, ["posted", "approved"]));
  const now = Date.now();
  const done = rows.filter((r) => {
    const m = metaOf(r.generationMetadata);
    const at = r.status === "posted" ? new Date(r.updatedAt).getTime() : (m.doneAt as number) || 0;
    return at > 0 && now - at > DONE_GRACE_MS && !m.notPosted && !m.savePending && !((m.publishFailures as unknown[]) ?? []).length;
  });
  if (!done.length) return 0;
  const pending = await d.select({ id: scheduledPosts.draftId }).from(scheduledPosts).where(eq(scheduledPosts.status, "pending"));
  const purge = done.filter((r) => !pending.some((p) => p.id === r.id));
  if (!purge.length) return 0;
  await d.delete(videoDrafts).where(inArray(videoDrafts.id, purge.map((r) => r.id)));
  const still = JSON.stringify((await d.select({ m: videoDrafts.generationMetadata }).from(videoDrafts)).map((r) => r.m));
  for (const r of purge) {
    const m = metaOf(r.generationMetadata);
    for (const k of [m.videoKey, ...((m.mediaKeys as string[]) ?? [])].filter((x): x is string => typeof x === "string")) {
      if (!still.includes(path.basename(k))) { del(path.join(root, k)); await storageDelete(k).catch(() => {}); } // a paired version may still need the sources
    }
  }
  return purge.length;
}

/** Short retention for everything that isn't profile, brand or the Virality Engine. */
async function pruneRecords() {
  const d = await getDb();
  if (!d) return;
  const ago = (days: number) => new Date(Date.now() - days * 86400e3);
  await d.delete(notifications).where(lt(notifications.createdAt, ago(30)));
  await d.delete(notifications).where(and(eq(notifications.read, true), lt(notifications.createdAt, ago(7))));
  await d.delete(scheduledPosts).where(and(inArray(scheduledPosts.status, ["posted", "failed"]), lt(scheduledPosts.updatedAt, ago(30))));
  await d.delete(captureSessions).where(and(inArray(captureSessions.status, ["done", "failed"]), lt(captureSessions.updatedAt, ago(7))));
  await d.delete(viralityProposals).where(and(inArray(viralityProposals.status, ["applied", "dismissed"]), lt(viralityProposals.createdAt, ago(60))));
  await d.delete(securityAuditLogs).where(lt(securityAuditLogs.createdAt, ago(90)));
  await import("./engineChanges").then((m) => m.pruneEngine());
  await d.execute(sql`delete from engine_reports where id not in (select id from (select id from engine_reports order by id desc limit 26) keep_recent)`);
}

const H = 3600_000;
let lastRun = 0;
let running: Promise<SweepResult> | null = null;
type SweepResult = { freedMB: number; removed: number };

const age = (p: string) => { try { return Date.now() - fs.statSync(p).mtimeMs; } catch { return 0; } };
const size = (p: string) => { try { return fs.statSync(p).size; } catch { return 0; } };

/** Free bytes on the media disk. */
export function freeBytes(): number {
  try { const s = fs.statfsSync(getUploadRoot()); return s.bavail * s.bsize; } catch { return Number.POSITIVE_INFINITY; }
}

/** Every media file a draft still needs (sources, rendered clip, thumbnail). Posted drafts no longer need sources after 24h. */
async function referenced(): Promise<string> {
  const d = await getDb();
  if (!d) throw new Error("db unavailable");
  const rows = await d.select({ status: videoDrafts.status, m: videoDrafts.generationMetadata, t: videoDrafts.thumbnailUrl, u: videoDrafts.updatedAt }).from(videoDrafts);
  return JSON.stringify(rows.map((r) => {
    const m = (typeof r.m === "string" ? JSON.parse(r.m || "{}") : r.m ?? {}) as Record<string, unknown>;
    const postedLongAgo = r.status === "posted" && Date.now() - new Date(r.u).getTime() > 24 * H;
    return postedLongAgo ? { v: m.videoUrl, k: m.videoKey, t: r.t } : { m, t: r.t };
  }));
}

/**
 * Temporary-storage sweep: render leftovers (>3h), media no draft needs (>6h),
 * abandoned partial uploads (>24h idle) and sources of videos posted over 24h ago.
 */
export function sweepStorage(force = false): Promise<SweepResult> {
  if (running) return running;
  if (!force && Date.now() - lastRun < 14 * 60_000) return Promise.resolve({ freedMB: 0, removed: 0 });
  running = (async () => {
    const root = getUploadRoot();
    let freed = 0, removed = 0;
    const del = (p: string) => { if (!fs.existsSync(p)) return; freed += size(p); removed++; fs.rmSync(p, { force: true, recursive: true }); };
    const purged = await purgeDoneDrafts(root, del).catch((e) => { console.warn("[storage] purge failed:", e); return 0; });
    await pruneRecords().catch((e) => console.warn("[storage] prune failed:", e));

    const refs = await referenced();
    const edited = path.join(root, "edited");
    for (const f of fs.existsSync(edited) ? fs.readdirSync(edited) : []) {
      const p = path.join(edited, f);
      if (!f.startsWith("clip_") && age(p) > 3 * H) del(p);
      else if (f.startsWith("clip_") && age(p) > 6 * H && !refs.includes(f)) del(p);
    }
    const videos = path.join(root, "videos");
    for (const u of fs.existsSync(videos) ? fs.readdirSync(videos) : []) {
      for (const f of fs.readdirSync(path.join(videos, u))) {
        const p = path.join(videos, u, f);
        if (age(p) > 6 * H && !refs.includes(f)) del(p);
      }
    }
    const partial = path.join(root, "partial");
    for (const f of fs.existsSync(partial) ? fs.readdirSync(partial) : []) {
      if (!f.endsWith(".json")) continue;
      const id = f.slice(0, -5);
      // Partly-sent uploads are kept 3 days so Retry can send just the missing pieces.
      if (age(path.join(partial, f)) > 72 * H) for (const x of fs.readdirSync(partial)) if (x.startsWith(id)) del(path.join(partial, x));
    }
    const frames = path.join(root, "frames");
    for (const f of fs.existsSync(frames) ? fs.readdirSync(frames) : []) if (age(path.join(frames, f)) > 6 * H) del(path.join(frames, f));

    lastRun = Date.now();
    const freedMB = Math.round(freed / 1e6);
    if (removed || purged) console.log(`[storage] sweep: ${purged} finished draft(s) purged, ${removed} file(s) removed, freed ${freedMB}MB; ${Math.round(freeBytes() / 1e6)}MB free`);
    return { freedMB, removed };
  })().finally(() => { running = null; });
  return running;
}
