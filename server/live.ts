/**
 * Live Capture engine.
 * - URL sources (RTSP/RTMP/HLS): ffmpeg pulls the feed into 10s segments.
 * - Device sources (browser camera): the client uploads standalone 10s recordings.
 * Each segment is scored (audio peak + motion vs the feed's own baseline); strong ones become events.
 * Continuous: non-event segments are deleted at once; when enough strong events exist they are
 * compiled into one TikTok+Reels pair. Session: everything is kept until Stop → the full original is
 * assembled for the user's phone → after it's saved, events are compiled (Part 1/Part 2 if long),
 * then only the event segments remain until the normal review cleanup deletes them.
 */
import { execFfmpegSafe } from "./ffmpegLimits";
import type { Express, Request, Response } from "express";
import express from "express";
import { spawn, execFile, type ChildProcess } from "node:child_process";
import dns from "node:dns/promises";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { promisify } from "node:util";
import { and, eq } from "drizzle-orm";
import { captureSessions, captureSources, type CaptureSession, type CaptureSource } from "../drizzle/schema";
import { getDb } from "./db";
import { getUploadRoot, publicUrlForKey } from "./storage";
import { analyzeAudioEnergy, analyzeVisualEnergy, ffprobeDuration } from "./editor";
import { sdk } from "./_core/sdk";
import { getAccess } from "./billing";

const execFileAsync = execFfmpegSafe(promisify(execFile) as never);
const SEG_SEC = 10;
const COMPILE_EVENTS = 6, COMPILE_STRONG = 4, STRONG = 0.45;
const PART_SPLIT_SEC = 15 * 60, PART_MIN_EVENTS = 8, MAX_EVENTS_PER_VIDEO = 8;

export type Seg = { n: number; key: string; dur: number; score: number; at: number };
export type LiveData = { segs: Seg[]; events: Seg[]; history: number[]; lastSeg: number; compiled: number; drafts: number[]; parts: number; lastCompileAt?: number };
const emptyData = (): LiveData => ({ segs: [], events: [], history: [], lastSeg: 0, compiled: 0, drafts: [], parts: 0 });
const FEED_COOLDOWN_MS = 20 * 60_000, FEED_MAX_EVENTS = 24;

const root = () => getUploadRoot();
const dirOf = (sid: number) => path.join(root(), "live", String(sid));
const keyOf = (sid: number, name: string) => `live/${sid}/${name}`;
const segName = (n: number) => `seg_${String(n).padStart(5, "0")}.mp4`;

// ── SSRF guard: only public stream hosts ───────────────────────────────────────
function privateIp(ip: string): boolean {
  if (net.isIPv6(ip)) return ip === "::1" || /^f[cd]/i.test(ip) || /^fe80/i.test(ip) || ip.startsWith("::ffff:") && privateIp(ip.slice(7));
  const [a, b] = ip.split(".").map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}
export async function validateStreamUrl(raw: string): Promise<string> {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { throw new Error("That doesn't look like a stream URL."); }
  if (!/^(rtsps?|rtmps?|https?):$/.test(u.protocol)) throw new Error("Use an rtsp://, rtmp:// or https:// (HLS) stream URL.");
  if (/^(localhost|.*\.local|.*\.internal)$/i.test(u.hostname)) throw new Error("That address is only reachable on your local network.");
  const addrs = net.isIP(u.hostname) ? [u.hostname] : (await dns.lookup(u.hostname, { all: true }).catch(() => [])).map((a) => a.address);
  if (!addrs.length) throw new Error("POST couldn't find that host.");
  if (addrs.some(privateIp)) throw new Error("That's a private home-network address — use a public/port-forwarded URL, or Camera Share on a phone near the camera.");
  return u.toString();
}

export async function probeStream(url: string): Promise<{ ok: boolean; info?: string; error?: string }> {
  try {
    const { stdout } = await execFileAsync("ffprobe", ["-v", "error", ...(url.startsWith("rtsp") ? ["-rtsp_transport", "tcp"] : []), "-rw_timeout", "12000000",
      "-show_entries", "stream=codec_type,codec_name,width,height", "-of", "json", url], { timeout: 20_000 });
    const streams = (JSON.parse(stdout).streams ?? []) as { codec_type: string; codec_name: string; width?: number; height?: number }[];
    const v = streams.find((s) => s.codec_type === "video");
    if (!v) return { ok: false, error: "Connected, but no video stream found." };
    return { ok: true, info: `${v.codec_name} ${v.width}x${v.height}${streams.some((s) => s.codec_type === "audio") ? " + audio" : ""}` };
  } catch (e) {
    return { ok: false, error: /timed out|ETIMEDOUT|killed/i.test(String(e)) ? "Timed out — the camera isn't reachable from the internet." : "Couldn't open that stream. Check the URL, username and password." };
  }
}

// ── DB helpers ────────────────────────────────────────────────────────────────
async function db() { const d = await getDb(); if (!d) throw new Error("DB unavailable"); return d; }
export const parseData = (s: CaptureSession): LiveData => ({ ...emptyData(), ...((typeof s.data === "string" ? JSON.parse(s.data) : s.data) as Partial<LiveData> | null ?? {}) });
async function getSession(id: number) { return (await (await db()).select().from(captureSessions).where(eq(captureSessions.id, id)).limit(1))[0]; }
async function saveSession(id: number, patch: Partial<CaptureSession> & { data?: LiveData }) { await (await db()).update(captureSessions).set(patch as never).where(eq(captureSessions.id, id)); }
async function setSource(id: number, patch: Partial<CaptureSource>) { await (await db()).update(captureSources).set(patch).where(eq(captureSources.id, id)); }
const rm = (key: string) => fs.promises.unlink(path.join(root(), key)).catch(() => {});

// Per-session serial queue so segment scoring/compiles never race.
const chains = new Map<number, Promise<unknown>>();
function serial<T>(sid: number, fn: () => Promise<T>): Promise<T> {
  const next = (chains.get(sid) ?? Promise.resolve()).then(fn, fn);
  chains.set(sid, next.catch(() => {}));
  return next;
}

// ── Scoring ───────────────────────────────────────────────────────────────────
async function scoreSegment(file: string, dur: number): Promise<number> {
  const audio = await analyzeAudioEnergy(file); const motion = await analyzeVisualEnergy(file, dur); // sequential: one ffmpeg at a time
  const a = audio.length ? Math.max(...audio) : 0;
  const m = motion.reduce((x, y) => x + y, 0) / Math.max(1, dur);
  return Number((0.55 * Math.min(1, a * 2.2) + 0.45 * Math.min(1, m * 1.6)).toFixed(3));
}
/** Event = clearly above this feed's own baseline (or strong in absolute terms while the baseline warms up). */
export function isEvent(score: number, history: number[]): boolean {
  if (history.length < 6) return score >= 0.2;
  const mean = history.reduce((a, b) => a + b, 0) / history.length;
  const sd = Math.sqrt(history.reduce((a, b) => a + (b - mean) ** 2, 0) / history.length) || 0.05;
  return score >= Math.max(0.08, mean + 1.2 * sd);
}

let onCompile: (userId: number, mediaKeys: string[], title: string, sessionId: number) => Promise<number> = async () => 0;
export function setLiveCompiler(fn: typeof onCompile) { onCompile = fn; }

async function compile(s: CaptureSession, d: LiveData, events: Seg[], title: string) {
  const pick = [...events].sort((a, b) => b.score - a.score).slice(0, MAX_EVENTS_PER_VIDEO).sort((a, b) => a.n - b.n);
  const draftId = await onCompile(s.userId, pick.map((e) => e.key), title, s.id);
  d.drafts.push(draftId);
  d.compiled += 1;
  // Event segments not picked are no longer needed.
  for (const e of events) if (!pick.includes(e)) await rm(e.key);
}

async function processSegment(sid: number, n: number, file: string) {
  const s = await getSession(sid);
  if (!s) return;
  const d = parseData(s);
  if (n <= d.lastSeg) return;
  const dur = await ffprobeDuration(file).catch(() => 0);
  const key = keyOf(sid, path.basename(file));
  d.lastSeg = n;
  if (dur < 0.5) { await rm(key); await saveSession(sid, { data: d }); return; }
  const score = await scoreSegment(file, dur);
  const seg: Seg = { n, key, dur, score, at: Date.now() };
  const event = isEvent(score, d.history);
  d.history = [...d.history, score].slice(-60);
  if (s.mode === "session") d.segs.push(seg);
  if (event) d.events.push(seg);
  else if (s.mode === "continuous") await rm(key); // feeds keep nothing that isn't a moment
  if (s.mode === "continuous" && d.events.length > FEED_MAX_EVENTS) {
    // Busy feed: keep only the strongest moments waiting for the next compile.
    const weakest = [...d.events].sort((a, b) => a.score - b.score)[0];
    d.events = d.events.filter((e) => e !== weakest);
    await rm(weakest.key);
  }
  if (s.mode === "continuous") {
    const strong = d.events.filter((e) => e.score >= STRONG).length;
    const cooled = !d.lastCompileAt || Date.now() - d.lastCompileAt >= FEED_COOLDOWN_MS;
    if (cooled && (d.events.length >= COMPILE_EVENTS || strong >= COMPILE_STRONG)) {
      d.lastCompileAt = Date.now();
      const src = (await (await db()).select().from(captureSources).where(eq(captureSources.id, s.sourceId)).limit(1))[0];
      await compile(s, d, d.events, `Live: ${src?.label ?? "Camera"} highlights #${d.compiled + 1}`);
      d.events = [];
    }
  }
  await saveSession(sid, { data: d, segmentCount: s.segmentCount + 1 });
  await setSource(s.sourceId, { lastSeenAt: new Date(), lastError: null });
}

// ── URL ingest (ffmpeg) ───────────────────────────────────────────────────────
type Ingest = { proc: ChildProcess; timer: NodeJS.Timeout; stopping: boolean };
const ingests = new Map<number, Ingest>(); // by sessionId

async function sweep(sid: number, final = false) {
  const dir = dirOf(sid);
  const files = (await fs.promises.readdir(dir).catch(() => [] as string[])).filter((f) => /^seg_\d+\.mp4$/.test(f)).sort();
  const ready = final ? files : files.slice(0, -1); // newest is still being written
  for (const f of ready) await serial(sid, () => processSegment(sid, Number(f.slice(4, 9)), path.join(dir, f)));
}

export async function startUrlIngest(s: CaptureSession, src: CaptureSource) {
  if (ingests.has(s.id) || !src.streamUrl) return;
  const dir = dirOf(s.id);
  fs.mkdirSync(dir, { recursive: true });
  // A server restart can orphan the previous ffmpeg: kill it so only one writer owns this session.
  const pidFile = path.join(dir, "ingest.pid");
  const old = Number(await fs.promises.readFile(pidFile, "utf8").catch(() => ""));
  const cmd = old ? await fs.promises.readFile(`/proc/${old}/cmdline`, "utf8").catch(() => "") : "";
  if (old && cmd.includes("ffmpeg") && cmd.includes(dir)) { try { process.kill(old, "SIGKILL"); } catch { /* already gone */ } }
  const d = parseData(s);
  const url = src.streamUrl;
  const proc = spawn("ffmpeg", ["-nostdin", "-loglevel", "error", ...(url.startsWith("rtsp") ? ["-rtsp_transport", "tcp"] : []), ...(url.startsWith("http") ? ["-re"] : []), "-rw_timeout", "15000000", "-i", url,
    "-map", "0:v:0", "-map", "0:a:0?", "-c:v", "copy", "-c:a", "aac", "-b:a", "128k",
    "-f", "segment", "-segment_time", String(SEG_SEC), "-segment_start_number", String(d.lastSeg + 1), "-reset_timestamps", "1",
    "-segment_format", "mp4", path.join(dir, "seg_%05d.mp4")], { stdio: ["ignore", "ignore", "pipe"] });
  if (proc.pid) await fs.promises.writeFile(pidFile, String(proc.pid));
  let err = "";
  proc.stderr?.on("data", (b) => { err = (err + b.toString()).slice(-400); });
  const timer = setInterval(() => { void sweep(s.id); }, 4000);
  ingests.set(s.id, { proc, timer, stopping: false });
  await setSource(src.id, { status: s.mode === "continuous" ? "monitoring" : "recording", lastError: null });
  proc.on("exit", async (code) => {
    const ing = ingests.get(s.id);
    clearInterval(timer);
    ingests.delete(s.id);
    fs.promises.unlink(pidFile).catch(() => {});
    await sweep(s.id, true);
    if (ing?.stopping) return;
    // Feed dropped: note it; continuous feeds retry on their own.
    await setSource(src.id, { status: "error", lastError: err.trim().split("\n").pop()?.slice(0, 200) || `Stream ended (code ${code})` });
    if (s.mode === "continuous") setTimeout(() => { void resumeSource(src.id); }, 30_000);
  });
}

export async function stopUrlIngest(sid: number) {
  const ing = ingests.get(sid);
  if (!ing) return;
  ing.stopping = true;
  await new Promise<void>((resolve) => {
    const t = setTimeout(() => { ing.proc.kill("SIGKILL"); resolve(); }, 8000);
    ing.proc.once("exit", () => { clearTimeout(t); resolve(); });
    ing.proc.kill("SIGINT"); // lets ffmpeg finalize the last segment
  });
  await sweep(sid, true);
}
export const isIngesting = (sid: number) => ingests.has(sid);

/** Re-attach a continuous source (boot / retry). */
export async function resumeSource(sourceId: number) {
  const src = (await (await db()).select().from(captureSources).where(eq(captureSources.id, sourceId)).limit(1))[0];
  if (!src || src.connection !== "url" || src.status === "paused") return;
  let s = (await (await db()).select().from(captureSessions).where(and(eq(captureSessions.sourceId, src.id), eq(captureSessions.status, "recording"))).limit(1))[0];
  if (!s && src.mode === "continuous") s = await openSession(src);
  if (s) await startUrlIngest(s, src);
}

export async function openSession(src: CaptureSource): Promise<CaptureSession> {
  const r = await (await db()).insert(captureSessions).values({ userId: src.userId, sourceId: src.id, mode: src.mode, status: "recording", data: emptyData() as never }).returning({ insertId: captureSessions.id });
  const id = (r as unknown as [{ insertId: number }])[0].insertId;
  fs.mkdirSync(dirOf(id), { recursive: true });
  return (await getSession(id))!;
}

// ── Session end: original → phone → compile ──────────────────────────────────
/** Concatenate every segment (lossless) into the full unedited original. */
export async function buildOriginal(sid: number): Promise<{ key: string; url: string; bytes: number }> {
  const s = await getSession(sid);
  if (!s) throw new Error("Session not found");
  const d = parseData(s);
  if (!d.segs.length) throw new Error("Nothing was recorded in this session.");
  const list = path.join(dirOf(sid), "concat.txt");
  await fs.promises.writeFile(list, d.segs.map((x) => `file '${path.join(root(), x.key)}'`).join("\n"));
  const key = keyOf(sid, `original_${sid}.mp4`);
  await execFileAsync("ffmpeg", ["-y", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", path.join(root(), key)], { maxBuffer: 1024 * 1024 * 8 });
  await fs.promises.unlink(list).catch(() => {});
  await saveSession(sid, { status: "awaiting_save", originalKey: key, endedAt: new Date() });
  return { key, url: publicUrlForKey(key), bytes: (await fs.promises.stat(path.join(root(), key))).size };
}

/** Original is on the phone: delete it + every non-event segment, then compile (Part 1/2 if long). */
export async function finishSession(sid: number) {
  return serial(sid, async () => {
    const s = await getSession(sid);
    if (!s || s.status === "editing" || s.status === "done") return s ? parseData(s) : null;
    const d = parseData(s);
    if (s.originalKey) await rm(s.originalKey);
    let events = d.events;
    if (events.length < 2) events = [...d.segs].sort((a, b) => b.score - a.score).slice(0, Math.min(4, d.segs.length)).sort((a, b) => a.n - b.n);
    const keep = new Set(events.map((e) => e.key));
    for (const x of d.segs) if (!keep.has(x.key)) await rm(x.key);
    await saveSession(sid, { status: "editing", originalKey: null });
    const src = (await (await db()).select().from(captureSources).where(eq(captureSources.id, s.sourceId)).limit(1))[0];
    const name = src?.label ?? "Session";
    const total = d.segs.reduce((a, x) => a + x.dur, 0);
    if (events.length) {
      if (total >= PART_SPLIT_SEC && events.length >= PART_MIN_EVENTS) {
        const half = Math.ceil(events.length / 2);
        await compile(s, d, events.slice(0, half), `Live: ${name} — Part 1`);
        await compile(s, d, events.slice(half), `Live: ${name} — Part 2`);
        d.parts = 2;
      } else {
        await compile(s, d, events, `Live: ${name} highlights`);
        d.parts = 1;
      }
    }
    d.segs = []; d.events = [];
    await saveSession(sid, { status: events.length ? "done" : "failed", error: events.length ? null : "No footage was recorded.", data: d });
    await setSource(s.sourceId, { status: "connected" });
    return d;
  });
}

/** Delete everything a session still holds on the server (user discarded / source removed). */
export async function purgeSession(sid: number) {
  await stopUrlIngest(sid).catch(() => {});
  const s = await getSession(sid);
  if (!s) return;
  const d = parseData(s);
  const owned = new Set([...d.segs, ...d.events].map((x) => x.key));
  for (const k of Array.from(owned)) await rm(k);
  if (s.originalKey) await rm(s.originalKey);
  await saveSession(sid, { status: "failed", error: "Discarded", data: { ...d, segs: [], events: [] } });
}

// ── Device (browser camera) segment upload ───────────────────────────────────
export function registerLiveRoutes(app: Express) {
  app.post("/api/live/sessions/:id/segment", express.raw({ type: () => true, limit: "120mb" }), async (req: Request, res: Response) => {
    const user = await sdk.authenticateRequest(req).catch(() => null);
    if (!user) return res.status(401).json({ error: "auth_required" });
    if (!(await getAccess(user)).features.live) return res.status(403).json({ error: "UPGRADE_REQUIRED:live:pro:tier" });
    const sid = Number(req.params.id);
    const s = await getSession(sid);
    if (!s || s.userId !== user.id) return res.status(404).json({ error: "not_found" });
    if (s.status !== "recording") return res.status(409).json({ error: "not_recording" });
    const n = Math.max(1, Math.min(99999, Number(req.query.n) || 0));
    const body = req.body as Buffer;
    if (!body?.length) return res.status(400).json({ error: "empty" });
    const dir = dirOf(sid);
    fs.mkdirSync(dir, { recursive: true });
    const raw = path.join(dir, `raw_${n}`);
    const out = path.join(dir, segName(n));
    await fs.promises.writeFile(raw, body);
    try {
      await execFileAsync("ffmpeg", ["-y", "-i", raw, "-map", "0:v:0", "-map", "0:a:0?", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "23",
        "-vf", "scale='min(720,iw)':-2", "-r", "30", "-c:a", "aac", "-ar", "44100", "-ac", "2", "-movflags", "+faststart", out], { maxBuffer: 1024 * 1024 * 8 });
    } catch {
      return res.status(422).json({ error: "bad_segment" });
    } finally {
      fs.promises.unlink(raw).catch(() => {});
    }
    await serial(sid, () => processSegment(sid, n, out));
    const fresh = await getSession(sid);
    const d = fresh ? parseData(fresh) : emptyData();
    return res.json({ ok: true, events: d.events.length, compiled: d.compiled });
  });
}

/** Boot: re-attach every continuous URL feed and in-progress URL session. */
export async function resumeLiveOnBoot() {
  const d = await getDb();
  if (!d) return;
  const live = await d.select().from(captureSources).where(eq(captureSources.connection, "url"));
  for (const src of live) if (src.status === "monitoring" || src.status === "recording" || (src.status === "error" && src.mode === "continuous")) await resumeSource(src.id).catch(() => {});
}
