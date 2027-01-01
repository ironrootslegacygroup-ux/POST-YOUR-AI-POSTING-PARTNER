/**
 * Background music: CC0 (public-domain dedication — commercial use, no
 * attribution required) tracks found through the Openverse audio API
 * (https://api.openverse.org, anonymous access). Pixabay was evaluated but its
 * official API exposes images/videos only — no music endpoint.
 * Tracks are cached locally; attribution metadata is still kept for records.
 *
 * Variety: a catalog of usable tracks is gathered from several searches and kept
 * for 24h (catalog.json). Tracks that fit the mood's flavour (e.g. "latin") are
 * preferred, and the last RECENT_N picks (recent.json) are skipped so back-to-back
 * videos don't keep landing on the same handful of loops.
 */
import { execFfmpegSafe } from "./ffmpegLimits";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { getUploadRoot } from "./storage";

const execFileAsync = execFfmpegSafe(promisify(execFile) as never);
const MUSIC_DIR = process.env.POST_MUSIC_DIR || path.join(getUploadRoot(), "..", "music");
fs.mkdirSync(MUSIC_DIR, { recursive: true });
const CATALOG_FILE = path.join(MUSIC_DIR, "catalog.json");
const RECENT_FILE = path.join(MUSIC_DIR, "recent.json");
const CATALOG_TTL_MS = 24 * 60 * 60 * 1000;
const PARTIAL_TTL_MS = 60 * 60 * 1000; // retry sooner when Openverse only partly answered
const BUILD_BUDGET_MS = 45_000;
const RECENT_N = 15;

export type MusicTrack = { path: string; title: string; creator: string; license: string; landingUrl: string; source: string };

// Only Freesound: its results are small mp3 previews of produced loops. Openverse's other CC0 audio
// (Wikimedia) is mostly anthems, chord-demo WAVs and field recordings, several MB each.
const SOURCES = new Set(["freesound"]);
const SFX = /\b(sfx|effect|ambience|ambient noise|foley|voices?|speech|talking|walla|crowd|scream|alarm|door|footsteps?|birds?|rain|wind|heart|sirens?|notification|ding|click|motorcycle|engine|traffic|rumble|atmo|atmosphere|zoo|listening|field recording)\b/i;
const MUSICY = /\b(loop|beat|music|track|song|instrumental|groove|funk|hip ?hop|lofi|lo-fi|house|edm|pop|rock|jazz|drum|reggaeton|salsa|cumbia|samba|bossa|mambo|merengue|bachata|guitar)\b/i;
const UNFIT = /\b(anthem|national|hymn|himno|march|army|military|funeral|horror|creepy|scary|spooky|eerie|ghost|haunt\w*|demon|requiem|live)\b/i;
const LOW_ENERGY = /\b(dark|sad|slow|calm|chill|melanchol\w*|nostalgi\w*|broken|ambient|drone|sleep|meditat\w*|lullaby|lofi|lo-fi)\b/i;
const UPBEAT_MOOD = /\b(upbeat|happy|energetic|fun|party|dance|latin|hype|bright|summer|tropical)\b/i;

/** Flavours we steer toward when the mood names them. */
const FLAVOURS = [
  {
    key: "latin",
    mood: /\b(latin\w*|mexican|spanish|cuban|tropical|salsa|reggaeton|caribbean)\b/i,
    title: /\b(latin\w*|cuban|tropical|spanish|reggaeton|salsa|samba|cumbia|bossa|mariachi|flamenco|caribbean|mambo|merengue|bachata|bongos?|congas?)\b/i,
    queries: ["latin music", "latin beat", "reggaeton beat", "tropical house", "tropical", "spanish guitar", "cuban", "bongo", "samba"],
  },
];
const GENERIC_QUERIES: [string, number][] = [
  ["upbeat", 2], ["happy", 1], ["funk", 2], ["disco", 1], ["dance", 1], ["groove", 1], ["reggae", 1],
  ["hip hop beat", 2], ["jazz", 1], ["lofi", 1], ["upbeat loop", 1],
];
const MAX_DOWNLOAD_BYTES = 30 * 1024 * 1024;

type OvAudio = { id: string; title: string; creator?: string; license: string; url: string; foreign_landing_url: string; source: string; duration?: number; filetype?: string };
type CatTrack = OvAudio & { tags: string[] };
type Catalog = { builtAt: number; ttlMs: number; tracks: CatTrack[] };

function usable(t: OvAudio): boolean {
  return t.license === "cc0" && SOURCES.has(t.source) && !!t.url && (t.duration ?? 0) >= 20000 && (t.duration ?? 0) <= 300000 &&
    MUSICY.test(t.title) && !SFX.test(t.title) && !UNFIT.test(t.title);
}

async function searchOpenverse(query: string, page = 1): Promise<OvAudio[]> {
  const u = new URL("https://api.openverse.org/v1/audio/");
  u.searchParams.set("q", query);
  u.searchParams.set("license", "cc0");
  u.searchParams.set("page_size", "20");
  if (page > 1) u.searchParams.set("page", String(page));
  const r = await fetch(u, { headers: { "User-Agent": "POST-video-editor/1.0" }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`Openverse ${r.status}`);
  const d = (await r.json()) as { results?: OvAudio[] };
  return (d.results ?? []).filter(usable);
}

function readJson<T>(file: string): T | null {
  try { return JSON.parse(fs.readFileSync(file, "utf8")) as T; } catch { return null; }
}
function writeJsonAtomic(file: string, data: unknown): void {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

async function buildCatalog(stale: Catalog | null): Promise<Catalog | null> {
  const plan: { q: string; page: number; tag: string }[] = [];
  for (const f of FLAVOURS) for (const q of f.queries) plan.push({ q, page: 1, tag: f.key });
  for (const [q, pages] of GENERIC_QUERIES) for (let p = 1; p <= pages; p++) plan.push({ q, page: p, tag: "generic" });
  const byId = new Map<string, CatTrack>();
  const add = (t: OvAudio, tags: string[]) => {
    const prev = byId.get(t.id);
    if (prev) { for (const g of tags) if (!prev.tags.includes(g)) prev.tags.push(g); }
    else byId.set(t.id, { ...t, tags: [...tags] });
  };
  const started = Date.now();
  let answered = 0;
  for (const s of plan) {
    if (Date.now() - started > BUILD_BUDGET_MS) break;
    try {
      for (const t of await searchOpenverse(s.q, s.page)) add(t, [s.tag]);
      answered++;
    } catch (e) {
      if (/\b429\b/.test(String(e))) break; // rate-limited: stop and keep what we have
    }
  }
  if (answered === 0 || byId.size === 0) return null;
  const complete = answered === plan.length;
  if (!complete && stale) for (const t of stale.tracks) if (usable(t)) add(t, t.tags ?? []);
  const cat: Catalog = { builtAt: Date.now(), ttlMs: complete ? CATALOG_TTL_MS : PARTIAL_TTL_MS, tracks: Array.from(byId.values()) };
  try { writeJsonAtomic(CATALOG_FILE, cat); } catch { /* still usable in memory */ }
  return cat;
}

let building: Promise<Catalog | null> | null = null;
/** Fresh catalog if we have one; an expired one is still served while a rebuild runs in the background. */
async function getCatalog(): Promise<Catalog | null> {
  const cur = readJson<Catalog>(CATALOG_FILE);
  const valid = cur && Array.isArray(cur.tracks) && cur.tracks.length > 0 ? cur : null;
  if (valid && Date.now() - valid.builtAt < (valid.ttlMs || CATALOG_TTL_MS)) return valid;
  if (!building) building = buildCatalog(valid).catch(() => null).finally(() => { building = null; });
  return valid ?? (await building);
}

function extFor(t: OvAudio): string {
  let e = (t.filetype ?? "").toLowerCase();
  if (!e) { try { e = path.extname(new URL(t.url).pathname).slice(1).toLowerCase(); } catch { e = ""; } }
  e = e.replace(/[^a-z0-9]/g, "");
  return e && e.length <= 5 ? e : "mp3";
}

async function decodes(file: string): Promise<boolean> {
  try { await execFileAsync("ffmpeg", ["-v", "error", "-i", file, "-t", "3", "-f", "null", "-"], { timeout: 30000 }); return true; } catch { return false; }
}

/** Download (or reuse) a track's audio; only files ffmpeg can decode are kept. */
async function fetchTrack(t: OvAudio): Promise<string | null> {
  const id = t.id.replace(/[^a-zA-Z0-9-]/g, "");
  if (!id) return null;
  const file = path.join(MUSIC_DIR, `${id}.${extFor(t)}`);
  for (const f of [file, path.join(MUSIC_DIR, `${id}.mp3`)]) {
    try { if (fs.statSync(f).size > 10_000) return f; } catch { /* not cached */ }
  }
  try {
    // Freesound's CDN serves ~80 KB/s per connection, so a 2-3 MB preview needs well over 30s.
    const a = await fetch(t.url, { signal: AbortSignal.timeout(90000) });
    if (!a.ok) return null;
    if (Number(a.headers.get("content-length") ?? 0) > MAX_DOWNLOAD_BYTES) { await a.body?.cancel(); return null; }
    if (!a.body) return null;
    const tmp = `${file}.part`;
    // Stream to disk with a hard byte cap — never buffer the track in memory.
    const { Readable } = await import("node:stream");
    const { pipeline } = await import("node:stream/promises");
    let seen = 0;
    const counter = async function* (src: AsyncIterable<Uint8Array>) {
      for await (const chunk of src) { seen += chunk.length; if (seen > MAX_DOWNLOAD_BYTES) throw new Error("track too large"); yield chunk; }
    };
    await pipeline(counter(Readable.fromWeb(a.body as never) as AsyncIterable<Uint8Array>), fs.createWriteStream(tmp));
    if (seen <= 10_000) { fs.rmSync(tmp, { force: true }); return null; }
    if (!(await decodes(tmp))) { fs.rmSync(tmp, { force: true }); return null; }
    fs.renameSync(tmp, file);
    return file;
  } catch { return null; }
}

const toTrack = (t: OvAudio, file: string): MusicTrack =>
  ({ path: file, title: t.title, creator: t.creator ?? "unknown", license: "CC0", landingUrl: t.foreign_landing_url, source: `openverse/${t.source}` });

function remember(id: string): void {
  const recent = readJson<string[]>(RECENT_FILE);
  const list = [id, ...(Array.isArray(recent) ? recent : []).filter((x) => x !== id)].slice(0, RECENT_N);
  try { writeJsonAtomic(RECENT_FILE, list); } catch { /* best effort */ }
}

/** Previous behaviour, kept as the fallback when no catalog can be built at all. */
async function legacyPick(mood: string, seed: number): Promise<MusicTrack | null> {
  const queries = [`${mood} loop`, `${mood} beat`, "upbeat loop", "hip hop beat"];
  for (const q of queries) {
    let results: OvAudio[] = [];
    try { results = await searchOpenverse(q); } catch { continue; }
    if (results.length === 0) continue;
    const t = results[seed % Math.min(results.length, 6)];
    const file = await fetchTrack(t);
    if (file) return toTrack(t, file);
  }
  return null;
}

let queue: Promise<unknown> = Promise.resolve();
/** One pick at a time, so parallel renders don't grab the same track. */
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

/** Find + cache a CC0 track for the mood. Returns null if none verifiable. */
export function pickMusic(mood: string, seed: number): Promise<MusicTrack | null> {
  return serial(async () => {
    const m = String(mood ?? "");
    const s = Number.isFinite(seed) ? Math.abs(Math.floor(seed)) : 0;
    const cat = await getCatalog().catch(() => null);
    if (!cat) return legacyPick(m, s);
    const flavours = FLAVOURS.filter((f) => f.mood.test(m));
    const upbeat = UPBEAT_MOOD.test(m);
    const pool = cat.tracks.filter((t) => usable(t) && !(upbeat && LOW_ENERGY.test(t.title)))
      .sort((a, b) => a.id.localeCompare(b.id));
    const fits = (t: CatTrack) => flavours.some((f) => f.title.test(t.title));
    const recentList = readJson<string[]>(RECENT_FILE);
    const recent = new Set(Array.isArray(recentList) ? recentList : []);
    const tiers = [pool.filter((t) => fits(t) && !recent.has(t.id)), pool.filter((t) => !recent.has(t.id)), pool];
    for (const tier of tiers) {
      for (let k = 0; k < Math.min(tier.length, 4); k++) {
        const t = tier[(s + k) % tier.length];
        const file = await fetchTrack(t);
        if (!file) continue;
        remember(t.id);
        return toTrack(t, file);
      }
    }
    return legacyPick(m, s);
  });
}

/** Simple onset-envelope tempo + beat grid detection (no external deps). */
export async function detectBeats(file: string): Promise<number[]> {
  const SR = 11025, HOP = 256;
  const { stdout } = await execFileAsync("ffmpeg", ["-v", "error", "-i", file, "-t", "120", "-ac", "1", "-ar", String(SR), "-f", "f32le", "-"],
    { encoding: "buffer", maxBuffer: 1024 * 1024 * 16, timeout: 60_000 }) as unknown as { stdout: Buffer };
  const samples = new Float32Array(stdout.buffer, stdout.byteOffset, Math.floor(stdout.byteLength / 4));
  const env: number[] = [];
  for (let i = 0; i + HOP <= samples.length; i += HOP) {
    let e = 0;
    for (let j = 0; j < HOP; j++) e += samples[i + j] * samples[i + j];
    env.push(Math.sqrt(e / HOP));
  }
  const flux = env.map((v, i) => Math.max(0, v - (env[i - 1] ?? v)));
  const fps = SR / HOP;
  // Tempo via autocorrelation over 70-160 BPM.
  let bestLag = Math.round(fps * 0.5), bestScore = -1;
  for (let lag = Math.round(fps * 60 / 160); lag <= Math.round(fps * 60 / 70); lag++) {
    let s = 0;
    for (let i = lag; i < flux.length; i++) s += flux[i] * flux[i - lag];
    if (s > bestScore) { bestScore = s; bestLag = lag; }
  }
  // Phase: offset with the strongest summed flux on the grid.
  let bestPhase = 0, bestPhaseScore = -1;
  for (let p = 0; p < bestLag; p++) {
    let s = 0;
    for (let i = p; i < flux.length; i += bestLag) s += flux[i];
    if (s > bestPhaseScore) { bestPhaseScore = s; bestPhase = p; }
  }
  const beats: number[] = [];
  for (let i = bestPhase; i < flux.length; i += bestLag) beats.push(Number((i / fps).toFixed(3)));
  return beats;
}
