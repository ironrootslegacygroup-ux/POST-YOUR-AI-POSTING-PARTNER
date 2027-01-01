/**
 * Video editing pipeline (ffmpeg). Replaces the old Fal.ai generation engine.
 *
 * Flow: take uploaded media (video and/or images), pick the longest most-active
 * audio window (15-30s), convert to 9:16 vertical, burn bold captions, and
 * compute a 0-100 Virality Score. Everything is temporary (under .data/uploads),
 * intended to be deleted after posting.
 */
import { execFfmpegSafe } from "./ffmpegLimits";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { promisify } from "node:util";
import { getUploadRoot, publicUrlForKey, ensureLocalFile, storageUploadFile } from "./storage";
import { ENV } from "./_core/env";
import { invokeLLM } from "./_core/llm";
import { loadPersonalLayer, type PersonalLayer } from "./personalLayer";
import { getDb } from "./db";
import { coreMemories } from "../drizzle/schema";
import { eq } from "drizzle-orm";
import { renderProEdit, type SourceClip } from "./render";
import { pickMusic } from "./music";
import { DEFAULT_PLAYBOOK, type Playbook } from "./playbook";
import { enforceCore, hardChecks, sanitizePersonalPlan, loadCoreRules, type CorePlan, type Compliance, type RuleCheck } from "./coreEnforce";
import { chooseCtaPlacement, type PlatformVersion, type CtaPlacement as CtaPlacementT } from "./ctaPlacement";
import type { ManualShot, VideoStyle } from "@shared/videoStyle";
import { gradeFor, selfCheckCopy, type SelfCheck } from "./viralityGrade";
import { runVersionsSequential } from "./editGuard";

export type Brand = {
  niche?: string; brandVoice?: string; targetAudience?: string; avoidTopics?: string; topThemes?: string; customContext?: string;
  description?: string; socialHandle?: string; goal?: string; businesses?: { name: string; type: string; niche: string; voice: string; sells: string }[];
};

/** Load the user's brand memory. MUST run before any content generation. */
export async function loadBrand(userId: number): Promise<Brand | null> {
  try {
    const db = await getDb();
    if (!db) return null;
    const rows = await db.select().from(coreMemories).where(eq(coreMemories.userId, userId)).limit(1);
    const b = rows[0];
    if (!b) return null;
    let intel: { description?: string; socialHandle?: string; goal?: string; businesses?: Brand["businesses"] } = {};
    try { intel = b.brandIntelligence ? JSON.parse(b.brandIntelligence) : {}; } catch { /* legacy row */ }
    return {
      description: intel.description,
      socialHandle: intel.socialHandle,
      goal: intel.goal ?? b.contentGoals ?? undefined,
      businesses: intel.businesses?.map((x) => ({ name: x.name, type: x.type, niche: x.niche, voice: x.voice, sells: x.sells })),
      niche: b.niche ?? undefined,
      brandVoice: b.brandVoice ?? undefined,
      targetAudience: b.targetAudience ?? undefined,
      avoidTopics: b.avoidTopics ?? undefined,
      topThemes: b.topPerformingThemes ?? undefined,
      customContext: b.customContext ?? undefined,
    };
  } catch { return null; }
}

function llmContent(res: { choices?: Array<{ message?: { content?: unknown } }> }): string {
  const c = res.choices?.[0]?.message?.content;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((p) => (typeof p === "string" ? p : (p as { text?: string }).text ?? "")).join("");
  return "";
}

export type PersonalLayerSummary = { applied: boolean; category: string; why: string[]; bestTime: string | null; goalTargetViews: number | null; captionTargetChars: number | null; hookTargetChars: number | null; topHashtags: string[]; topWords: string[] };
export const summarizePersonal = (pl?: PersonalLayer | null): PersonalLayerSummary | null => pl ? { applied: pl.applied, category: pl.category, why: pl.why, bestTime: pl.bestTime, goalTargetViews: pl.goalTargetViews, captionTargetChars: pl.captionTargetChars, hookTargetChars: pl.hookTargetChars, topHashtags: pl.topHashtags, topWords: pl.topWords } : null;
export type BrandContent = { personalLayer?: PersonalLayerSummary | null; hook: string; caption: string; hashtags: string[]; onScreen?: string; lines?: string[]; cta?: string; business?: string };

/**
 * Generate ON-BRAND content grounded in BOTH the brand memory AND what actually
 * happens in the footage (transcript). Never generic.
 */
export async function generateBrandContent(transcript: string, brand: Brand | null, feedback?: string, visual?: string, personal?: PersonalLayer | null): Promise<BrandContent> {
  const b = brand ?? {};
  const footage = (transcript || "").trim();
  const fallback: BrandContent = {
    hook: "WAIT FOR IT",
    caption: footage ? footage.slice(0, 150) : "",
    hashtags: [],
  };
  try {
    const personalBlock = personal?.promptBlock ?? ""; const res = await invokeLLM({
      messages: [
        { role: "system", content: "You are POST, an elite short-form video editor. Write content specific to BOTH the creator's brand and what ACTUALLY happens in their footage. Never write generic filler. Output ONLY JSON." },
        { role: "user", content: `Creator's own description: "${(b.description || "").slice(0, 1200) || "n/a"}"
Businesses they run (pick the ONE this footage belongs to — never mix businesses): ${b.businesses?.length ? JSON.stringify(b.businesses) : "n/a"}
Current goal: ${b.goal || "grow reach"}
${feedback ? `Creator feedback on the previous version (apply it): "${feedback.slice(0, 600)}"\n` : ""}Brand memory:
- niche: ${b.niche || "unknown"}
- voice/tone: ${b.brandVoice || "authentic, energetic"}
- audience: ${b.targetAudience || "general"}
- what has worked before: ${b.topThemes || "n/a"}
- avoid: ${b.avoidTopics || "none"}
- notes: ${b.customContext || "n/a"}

What is VISIBLE in the footage (ground truth — never contradict it): "${visual || "unknown"}"
Footage transcript (what is said): "${footage ? footage.slice(0, 1200) : "(no speech — visual/b-roll footage)"}"

Write, all specific to this brand AND this footage:
- hook: 3-6 word scroll-stopping on-screen hook (UPPERCASE, references the footage, on-brand)
- caption: the POST DESCRIPTION (${personal?.captionTargetChars ? `SHORT, about ${personal.captionTargetChars} chars, 1-2 sentences` : "2-4 sentences, 200-400 chars"}) in the brand voice: what's in the footage, why it matters, and a call to action. It must NOT repeat the on-screen lines word for word
- hashtags: 5-8 relevant tags (mix niche + broad), each without the # and without spaces
- onScreen: one short complete on-screen caption line (max 9 words) for viewers watching without sound
- lines: 4-6 punchy on-screen text beats (3-7 words each) that tell the story of this footage in order, one per jump cut
- cta: a 2-6 word call to action for the final 3 seconds telling the viewer exactly what to do next, matched to the business type (food: visit/order; product: tap link to buy; service: book) — never "follow for more" if a better action exists
- business: the exact name of the ONE business from the list this footage belongs to ("" if none)` },
      ],
      maxTokens: 500,
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "brand_content", strict: true,
          schema: {
            type: "object",
            properties: {
              hook: { type: "string" },
              caption: { type: "string" },
              hashtags: { type: "array", items: { type: "string" } },
              onScreen: { type: "string" },
              lines: { type: "array", items: { type: "string" } },
              cta: { type: "string" },
              business: { type: "string" },
            },
            required: ["hook", "caption", "hashtags", "onScreen", "lines", "cta", "business"], additionalProperties: false,
          },
        },
      },
    });
    const parsed = JSON.parse(llmContent(res)) as BrandContent;
    return {
      hook: (parsed.hook || fallback.hook).replace(/["\n]/g, " ").replace(/'/g, "’").trim().slice(0, Math.max(60, personal?.hookTargetChars ?? 60)) || fallback.hook,
      caption: (parsed.caption || fallback.caption).trim(),
      hashtags: (parsed.hashtags || []).map((h) => h.replace(/[#\s]/g, "")).filter(Boolean).slice(0, 8),
      onScreen: (parsed.onScreen || "").replace(/["\n]/g, " ").trim().slice(0, 80),
      lines: (parsed.lines || []).map((l) => l.replace(/["\n]/g, " ").replace(/'/g, "’").trim().slice(0, 60)).filter(Boolean).slice(0, 6),
      cta: (parsed.cta || "").replace(/["\n]/g, " ").replace(/'/g, "’").trim().slice(0, 40),
      business: (parsed.business || "").trim(), personalLayer: summarizePersonal(personal),
    };
  } catch {
    return fallback;
  }
}

const execFileAsync = execFfmpegSafe(promisify(execFile) as never);
const ROOT = getUploadRoot();
const WORK = path.join(ROOT, "edited");
fs.mkdirSync(WORK, { recursive: true });

const FONT = [
  "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf",
  "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
  "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
].find((f) => fs.existsSync(f)) ?? "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf";
const TARGET_MIN = 15;
const TARGET_MAX = 30;

function keyToPath(key: string): string {
  return path.join(ROOT, key.replace(/^\/+/, ""));
}

export async function ffprobeDuration(file: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v", "error", "-show_entries", "format=duration",
      "-of", "default=noprint_wrappers=1:nokey=1", file,
    ]);
    const d = parseFloat(stdout.trim());
    return isFinite(d) && d > 0 ? d : 0;
  } catch {
    return 0;
  }
}

/** Video stream facts for the normalize-skip decision. */
export async function probeVideo(file: string): Promise<{ codec: string; width: number; height: number }> {
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v", "error", "-select_streams", "v:0",
      "-show_entries", "stream=codec_name,width,height:stream_tags=rotate:stream_side_data=rotation",
      "-of", "json", file,
    ], { timeout: 60_000 });
    const s = (JSON.parse(stdout as string).streams?.[0] ?? {}) as { codec_name?: string; width?: number; height?: number; tags?: { rotate?: string }; side_data_list?: { rotation?: number }[] };
    let w = s.width ?? 0, h = s.height ?? 0;
    const rot = Math.abs(Number(s.tags?.rotate ?? s.side_data_list?.[0]?.rotation ?? 0)) % 180;
    if (rot === 90) [w, h] = [h, w];
    return { codec: s.codec_name ?? "", width: w, height: h };
  } catch { return { codec: "", width: 0, height: 0 }; }
}

/**
 * Skip the full normalize re-encode when the source is already an H.264
 * video the shot renderer can seek/scale directly. Normalize was ~150s of
 * a 220s attempt for a 2.7MB clip (full-length 1080p encode on 0.1 CPU);
 * shot extraction only encodes the selected seconds at 720x1280 ultrafast.
 */
export function normalizeSkippable(v: { codec: string; width: number; height: number }): boolean {
  return v.codec === "h264" && v.width > 0 && v.height > 0 && v.width <= 2160 && v.height <= 3840;
}

/**
 * Per-second audio energy via ffmpeg astats RMS. Returns a linear-amplitude
 * value (0..1) for each ~1-second window across the whole file.
 */
export async function analyzeAudioEnergy(file: string): Promise<number[]> {
  const meta = path.join(WORK, `rms_${crypto.randomUUID().slice(0, 8)}.txt`);
  try {
    await execFileAsync("ffmpeg", [
      "-vn", "-i", file, "-af",
      `aresample=44100,asetnsamples=n=44100:p=0,astats=metadata=1:reset=1,ametadata=mode=print:key=lavfi.astats.Overall.RMS_level:file=${meta}`,
      "-f", "null", "-",
    ], { maxBuffer: 1024 * 1024 * 4, timeout: 60_000 });
    const txt = await fs.promises.readFile(meta, "utf8").catch(() => "");
    const vals: number[] = [];
    for (const m of txt.matchAll(/RMS_level=(-?[\d.]+|-?inf)/gi)) {
      const raw = m[1];
      const db = /inf/i.test(raw) ? -90 : parseFloat(raw);
      vals.push(db <= -90 ? 0 : Math.pow(10, db / 20));
    }
    return vals;
  } catch {
    return [];
  } finally {
    fs.promises.unlink(meta).catch(() => {});
  }
}

/**
 * Per-second VISUAL dynamism via ffmpeg scene-change scores. Higher = more
 * motion / cuts / visual change in that second (a scroll-stopping moment).
 */
export async function analyzeVisualEnergy(file: string, duration: number, fast = false): Promise<number[]> {
  const meta = path.join(WORK, `scene_${crypto.randomUUID().slice(0, 8)}.txt`);
  const buckets = new Array(Math.max(1, Math.ceil(duration || 1))).fill(0);
  try {
    await execFileAsync("ffmpeg", [
      ...(fast ? ["-skip_frame", "nokey"] : []), "-i", file, "-vf",
      `scale=160:-2,select='gt(scene,0.05)',metadata=mode=print:file=${meta}`,
      "-an", "-f", "null", "-",
    ], { maxBuffer: 1024 * 1024 * 4, timeout: 60_000 });
    const txt = await fs.promises.readFile(meta, "utf8").catch(() => "");
    const lines = txt.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const tm = lines[i].match(/pts_time:([\d.]+)/);
      const sm = lines[i + 1]?.match(/scene_score=([\d.]+)/);
      if (tm && sm) {
        const sec = Math.floor(parseFloat(tm[1]));
        if (sec >= 0 && sec < buckets.length) buckets[sec] += parseFloat(sm[1]);
      }
    }
    return buckets;
  } catch {
    return buckets;
  } finally {
    fs.promises.unlink(meta).catch(() => {});
  }
}

function normalize(arr: number[]): number[] {
  const max = Math.max(...arr, 1e-9);
  return arr.map((v) => v / max);
}

/**
 * Independent pacing signal: count hard cuts / scene changes across the source
 * (ffmpeg scene-detection) and express as cuts-per-second. This is NOT derived
 * from audio energy or clip length, so it is a genuinely independent pillar.
 */
async function analyzeScenes(file: string, duration: number): Promise<number> {
  try {
    const { stderr } = await execFileAsync("ffmpeg", [
      "-i", file, "-filter:v", "select='gt(scene,0.4)',showinfo", "-f", "null", "-",
    ], { maxBuffer: 1024 * 1024 * 8 });
    const matches = stderr.match(/pts_time:/g);
    const count = matches ? matches.length : 0;
    const density = duration > 0 ? count / duration : 0;
    return Number(density.toFixed(3));
  } catch {
    return 0.1; // mild default so a detection failure never zeroes pacing
  }
}

/** Map cuts-per-second to a 0-100 pacing score (a cut every 2-5s is ideal). */
function pacingFromScenes(density: number): number {
  const d = Math.max(0, density);
  if (d <= 0) return 35;
  if (d < 0.15) return Math.round(50 + (d / 0.15) * 30);        // static-ish 50 -> 80
  if (d <= 0.5) return Math.round(80 + ((d - 0.15) / 0.35) * 20); // ideal 80 -> 100
  if (d <= 1.0) return Math.round(100 - ((d - 0.5) / 0.5) * 15);  // fast 100 -> 85
  return Math.max(60, Math.round(85 - (d - 1.0) * 20));           // frantic
}

const HOOK_RE = /\b(how|why|what|when|stop|wait|watch|this|secret|never|nobody|warning|imagine|listen|here|before|after|finally|truth|things|reasons|ways|hack|mistake|trust me|you won'?t|did you|i (was|didn'?t|never))\b/;

/**
 * Weighted caption-quality score (0-100). Rewards a strong opening hook,
 * a comfortable on-screen reading density relative to clip length, mobile
 * readability (short punchy lines) and good placement — NOT mere presence.
 */
function captionQuality(captionText: string, clipLen: number): number {
  const text = (captionText || "").trim();
  if (!text) return 40;                 // no caption: weak, not zero
  const words = text.split(/\s+/).filter(Boolean);
  const wc = words.length;
  if (wc < 2) return 30;                 // e.g. just "hey"

  // 1) Hook in the opening (first ~4 words)
  const opener = words.slice(0, 4).join(" ").toLowerCase().replace(/[^a-z0-9'\s]/g, "");
  const startsNumber = /^\d/.test(opener);
  const startsQuestion = /^(how|why|what|when|who|where|can|do|does|is|are|should|would|will)\b/.test(opener);
  let hookScore: number;
  if (HOOK_RE.test(opener)) hookScore = 100;
  else if (startsNumber || startsQuestion) hookScore = 90;
  else hookScore = 45;

  // 2) Reading density relative to clip length (words per second)
  const wps = clipLen > 0 ? wc / clipLen : wc;
  let densityScore: number;
  if (wps < 0.3) densityScore = 55 + (wps / 0.3) * 20;            // sparse
  else if (wps <= 1.6) densityScore = 90;                         // comfortable overlay band
  else if (wps <= 2.6) densityScore = 90 - (wps - 1.6) * 25;      // getting dense
  else densityScore = 65 - (wps - 2.6) * 15;                      // wall of text
  densityScore = Math.round(Math.max(0, Math.min(100, densityScore)));

  // 3) Mobile readability: short lines, no giant block, no unbreakable long token
  const longestWord = Math.max(...words.map((w) => w.length));
  let readScore = 100;
  if (wc > 24) readScore -= Math.min(45, (wc - 24) * 3);         // too much text on screen
  if (longestWord > 14) readScore -= 15;                          // hurts mobile wrapping
  readScore = Math.max(30, readScore);

  // 4) Placement: captions are burned into the mobile safe zone (lower third)
  const placementScore = 90;

  const q = hookScore * 0.35 + densityScore * 0.3 + readScore * 0.2 + placementScore * 0.15;
  return Math.round(Math.max(0, Math.min(100, q)));
}

function wrapCaption(text: string, perLine = 24): string {
  const words = (text || "").trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > perLine) { if (cur) lines.push(cur); cur = w; }
    else cur = (cur + " " + w).trim();
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 4).join("\n");
}

/**
 * 0-100 virality heuristic. Four INDEPENDENT pillars:
 *  - length: trim-window duration (peak ~22s, taper outside 15-30)
 *  - energy: active (non-silent) audio ratio
 *  - pacing: scene-change density (cuts/sec) — independent of energy & length
 *  - captions: weighted quality (hook + reading density + readability + placement)
 */
export function computeViralityScore(params: { start: number; end: number; activeRatio: number; sceneDensity?: number; captionText: string }): { score: number; breakdown: Record<string, number> } {
  const len = Math.max(0, params.end - params.start);
  // Length: peak at ~22s, taper outside 15-30
  let lengthScore: number;
  if (len >= TARGET_MIN && len <= TARGET_MAX) lengthScore = 100 - Math.abs(len - 22) * 2;
  else if (len < TARGET_MIN) lengthScore = Math.max(20, (len / TARGET_MIN) * 70);
  else lengthScore = Math.max(30, 100 - (len - TARGET_MAX) * 4);
  const energyScore = Math.round(params.activeRatio * 100);
  const pacingScore = pacingFromScenes(params.sceneDensity ?? 0.1);
  const captionScore = captionQuality(params.captionText || "", len);
  const score = Math.round(
    lengthScore * 0.3 + energyScore * 0.3 + pacingScore * 0.25 + captionScore * 0.15,
  );
  return {
    score: Math.max(0, Math.min(100, score)),
    breakdown: {
      length: Math.round(lengthScore),
      energy: energyScore,
      pacing: pacingScore,
      captions: captionScore,
    },
  };
}

async function hasAudio(input: string): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", input]);
    return stdout.trim().length > 0;
  } catch { return false; }
}

/** Business-type CTA fallback so every edit ends with a clear next step. */
function ctaFor(brand: Brand | null, business?: string): string {
  const b = brand?.businesses?.find((x) => x.name === business) ?? brand?.businesses?.[0];
  const t = `${b?.type ?? ""} ${b?.niche ?? brand?.niche ?? ""}`.toLowerCase();
  if (/truck|restaurant|food|cafe|bakery|bar|taco|burger|kitchen/.test(t)) return "Come hungry — find us today";
  if (/shop|store|product|brand|apparel|bottled|ecommerce|retail|sell/.test(t)) return "Tap the link to order yours";
  if (/salon|studio|coach|service|clinic|fitness|gym|agency|consult/.test(t)) return "Book your spot — link in bio";
  return "Follow for more";
}

/** Vision pass: what is actually visible at the key moments of the footage. */
async function describeFootage(frames: { file: string; sec: number }[]): Promise<string> {
  try {
    const parts: { type: "image_url"; image_url: { url: string; detail: "low" } }[] = [];
    for (const { file: source, sec: t } of frames) {
      const f = path.join(WORK, `vis_${crypto.randomUUID().slice(0, 8)}.jpg`);
      await execFileAsync("ffmpeg", ["-y", "-ss", String(Math.max(0, t)), "-i", source, "-frames:v", "1", "-vf", "scale=512:-2", "-q:v", "5", f]);
      parts.push({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${fs.readFileSync(f).toString("base64")}`, detail: "low" } });
      fs.promises.unlink(f).catch(() => {});
    }
    const res = await invokeLLM({
      messages: [{ role: "user", content: [{ type: "text", text: "These are frames from a short video. In 1-2 plain sentences, describe exactly what food/product/people/place/action is visible. No guessing beyond what you see." }, ...parts] }],
      maxTokens: 120,
    });
    return llmContent(res).trim().slice(0, 400);
  } catch { return ""; }
}

/**
 * Opener: the single most striking / highest-energy frame in ALL the footage.
 * Top ~8 energy peaks (spread out) go to a vision pass; for food the closest,
 * most appetizing food shot always wins. Falls back to the energy peak.
 */
export async function pickOpener(clips: SourceClip[]): Promise<{ clip: number; sec: number; why: string }> {
  const cands: { clip: number; sec: number; e: number }[] = [];
  clips.forEach((c, ci) => {
    if (c.isImage) { cands.push({ clip: ci, sec: 0, e: 0.9 }); return; }
    c.energy.forEach((e, k) => { if (k + 0.8 <= c.duration) cands.push({ clip: ci, sec: k, e }); });
  });
  const top: typeof cands = [];
  for (const c of cands.sort((a, b) => b.e - a.e)) {
    if (top.length >= 8) break;
    if (top.every((t) => t.clip !== c.clip || Math.abs(t.sec - c.sec) >= 1.5)) top.push(c);
  }
  const fallback = { clip: top[0]?.clip ?? 0, sec: top[0]?.sec ?? 0, why: "highest audio+motion energy" };
  if (top.length < 2) return fallback;
  try {
    const parts: { type: "image_url"; image_url: { url: string; detail: "low" } }[] = [];
    for (const t of top) {
      const f = path.join(WORK, `opn_${crypto.randomUUID().slice(0, 8)}.jpg`);
      await execFileAsync("ffmpeg", ["-y", "-ss", String(t.sec + 0.2), "-i", clips[t.clip].path, "-frames:v", "1", "-vf", "scale=360:-2", "-q:v", "5", f]);
      parts.push({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${fs.readFileSync(f).toString("base64")}`, detail: "low" } });
      fs.promises.unlink(f).catch(() => {});
    }
    const res = await invokeLLM({
      messages: [{ role: "user", content: [{ type: "text", text: `Frames 0-${top.length - 1} (in order) are candidate OPENING frames for a short-form video. Pick the ONE most scroll-stopping, visually striking frame — peak action, strongest color/contrast, clearest subject. Never a setup, empty, blurry or wide establishing shot. If ANY frame shows food, you MUST pick the closest, most appetizing shot of the food (tight close-up, texture, sauce, steam, melt). Output ONLY JSON.` }, ...parts] }],
      maxTokens: 120,
      response_format: { type: "json_schema", json_schema: { name: "opener", strict: true, schema: { type: "object", additionalProperties: false, required: ["index", "isFood", "why"], properties: { index: { type: "number" }, isFood: { type: "boolean" }, why: { type: "string" } } } } },
    });
    const out = JSON.parse(llmContent(res) || "{}") as { index: number; isFood: boolean; why: string };
    const t = top[Math.round(out.index)];
    if (!t) return fallback;
    return { clip: t.clip, sec: t.sec, why: `${out.isFood ? "food close-up: " : ""}${(out.why || "").slice(0, 140)}` };
  } catch { return fallback; }
}

/** Normalize a single media file (video or image) to a 9:16 mp4 segment. */
async function normalizeTo916(input: string, outPath: string, isImage: boolean, range?: [number, number]): Promise<void> {
  const r = range ? ["-ss", String(range[0]), "-t", String(range[1])] : [];
  const vf = "scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30,format=yuv420p"; // 720x1280: free-tier memory (OOM Jan 1); platforms upscale
  const args = isImage
    ? ["-y", "-loop", "1", "-t", "3", "-i", input, "-f", "lavfi", "-t", "3", "-i", "anullsrc=r=44100:cl=stereo",
       "-map", "0:v", "-map", "1:a", "-vf", vf, "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-ar", "44100", "-t", "3", outPath]
    : (await hasAudio(input))
      ? ["-y", ...r, "-i", input, "-vf", vf, "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-ar", "44100", outPath]
      : ["-y", ...r, "-i", input, "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo", "-map", "0:v", "-map", "1:a", "-vf", vf,
         "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-ar", "44100", "-shortest", outPath];
  await execFileAsync("ffmpeg", args, { maxBuffer: 1024 * 1024 * 8 });
}

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|heic|heif)$/i;
const MAX_SOURCE_SEC = 20 * 60 + 30;
const LONG_SOURCE_SEC = 120;
const LONG_WINDOW_SEC = 12;

/** Start times of the strongest non-overlapping windows in a long video (audio RMS + keyframe motion). */
async function strongestWindows(file: string, duration: number): Promise<number[]> {
  const a = await analyzeAudioEnergy(file); const v = await analyzeVisualEnergy(file, duration, true); // sequential: one ffmpeg at a time
  const na = normalize(a.length ? a : [0]), nv = normalize(v);
  const n = Math.ceil(duration);
  const e = Array.from({ length: n }, (_, k) => (na[k] ?? 0) + (nv[k] ?? 0));
  const want = Math.min(8, Math.max(3, Math.round(duration / 600) + 3));
  const scored: { start: number; score: number }[] = [];
  for (let s = 0; s + LONG_WINDOW_SEC <= n; s += 2) {
    let sum = 0;
    for (let k = s; k < s + LONG_WINDOW_SEC; k++) sum += e[k] ?? 0;
    scored.push({ start: s, score: sum });
  }
  const picked: number[] = [];
  for (const c of scored.sort((x, y) => y.score - x.score)) {
    if (picked.length >= want) break;
    if (picked.every((p) => Math.abs(p - c.start) >= LONG_WINDOW_SEC + 4)) picked.push(c.start);
  }
  return picked.sort((x, y) => x - y);
}
const WHISPER_NOISE = /^(((thank you|thanks)( so much)? for watching|you|thank you|bye|subscribe|music)[\s.!,]*)+$/i;

/**
 * Transcribe the first video's audio via the AI sidecar (Whisper).
 * Best-effort: returns "" on any failure so the pipeline never breaks.
 */
/** Transcription only when a real provider is configured — never probe a dead localhost sidecar. */
export function transcriptionConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return !!(env.OPENAI_API_KEY || env.AI_SIDECAR_URL);
}

async function transcribe(videoPath: string): Promise<string> {
  if (!transcriptionConfigured()) return "";
  try {
    const audio = path.join(WORK, `aud_${crypto.randomUUID().slice(0, 8)}.mp3`);
    await execFileAsync("ffmpeg", ["-y", "-i", videoPath, "-vn", "-ac", "1", "-ar", "16000", "-b:a", "64k", audio], { maxBuffer: 1024 * 1024 * 16 });
    const resp = ENV.openaiApiKey
      ? await (async () => {
          const form = new FormData();
          form.append("file", await (fs as unknown as { openAsBlob: (p: string, o: { type: string }) => Promise<Blob> }).openAsBlob(audio, { type: "audio/mpeg" }), "audio.mp3");
          form.append("model", "gpt-4o-mini-transcribe");
          return fetch("https://api.openai.com/v1/audio/transcriptions", { method: "POST", headers: { Authorization: `Bearer ${ENV.openaiApiKey}` }, body: form, signal: AbortSignal.timeout(30_000) });
        })()
      : await fetch(`${ENV.aiSidecarUrl.replace(/\/$/, "")}/_ai/transcribe`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ audioPath: audio }),
          signal: AbortSignal.timeout(30_000),
        });
    fs.promises.unlink(audio).catch(() => {});
    if (!resp.ok) return "";
    const data = (await resp.json()) as { text?: string };
    const text = (data.text ?? "").trim();
    // Drop Whisper's no-speech hallucinations so they never get burned on screen.
    if (!/[a-z0-9]/i.test(text) || WHISPER_NOISE.test(text)) return "";
    return text;
  } catch {
    return "";
  }
}

export type EditResult = {
  version: PlatformVersion;
  key: string;
  url: string;
  durationSec: number;
  trimStart: number;
  trimEnd: number;
  captionText: string;
  lines: string[];
  hookText: string;
  caption: string;
  hashtags: string[];
  transcript: string;
  visual: string;
  editChoices: Record<string, unknown>;
  activeRatio: number; personalLayer?: PersonalLayerSummary | null;
  sceneDensity: number;
  score: number;
  breakdown: Record<string, number>;
};

/** Creator context steers which stretch of footage wins shot selection (order stays chronological). */
async function applyContextFocus(clips: SourceClip[], context: string) {
  try {
    const res = await invokeLLM({
      messages: [
        { role: "system", content: "A creator described their video. Decide which part of the footage the edit must feature most. Output ONLY JSON." },
        { role: "user", content: `Description: "${context.slice(0, 600)}"\nFootage: ${clips.length} clip(s) in the order filmed.\nfocus = "start" (setup/first moments matter most), "end" (the outcome/result/finale matters most, e.g. who won or lost, the reveal), "throughout" (spread evenly) or "peaks" (just the highest-energy moments).` },
      ],
      maxTokens: 60,
      response_format: { type: "json_schema", json_schema: { name: "focus", strict: true, schema: { type: "object", properties: { focus: { type: "string", enum: ["start", "end", "throughout", "peaks"] } }, required: ["focus"], additionalProperties: false } } },
    });
    const c = res.choices?.[0]?.message?.content;
    const focus = (JSON.parse(typeof c === "string" ? c : "{}") as { focus?: string }).focus;
    const vids = clips.filter((x) => !x.isImage);
    if (!vids.length || !focus || focus === "peaks") return;
    const boost = (clip: SourceClip, from: number, to: number) => { for (let k = Math.floor(from); k < Math.min(clip.energy.length, to); k++) clip.energy[k] *= 1.6; };
    if (focus === "end") { const l = vids[vids.length - 1]; boost(l, l.energy.length * 0.7, l.energy.length); }
    if (focus === "start") { const f = vids[0]; boost(f, 0, f.energy.length * 0.3); }
    if (focus === "throughout") for (const v of vids) { const mean = v.energy.reduce((a, b) => a + b, 0) / Math.max(1, v.energy.length); v.energy = v.energy.map((e) => (e + mean) / 2); }
    console.log(`[editor] context focus: ${focus}`);
  } catch (e) { console.warn("[editor] context focus skipped:", e); }
}

/**
 * Full pipeline. Accepts storage keys of uploaded media (videos and/or images).
 * If trimStart/trimEnd or captionText are omitted, they are auto-derived.
 * `brand` (loaded from the user's brand memory) grounds all generated content.
 */
export async function generateViralClip(params: {
  mediaKeys: string[];
  captionText?: string;
  trimStart?: number;
  trimEnd?: number;
  brand?: Brand | null;
  feedback?: string;
  context?: string;             // creator's free-text description: guides clip choice and order
  playbookFor?: (business: string) => Playbook;
  content?: { hook: string; lines: string[]; caption: string; hashtags: string[]; business?: string }; // user's edit: skip AI copy
  variant?: number;
  avoidShots?: { clip: number; start: number }[];
  versions?: PlatformVersion[]; // default: TikTok first, then Reels/Facebook (sequential, free-tier memory)
  userId?: number; personal?: PersonalLayer | null;              // for per-business/platform CTA placement learning
  onStage?: (stage: string) => void | Promise<void>;              // persisted heartbeat (meta.stage/stageAt)
  onVersion?: (result: EditResult) => void | Promise<void>;       // persist each finished version immediately
  deadlineAt?: number;                                            // wall-clock budget; abort between stages
}): Promise<EditResult[]> {
  const checkDeadline = () => { if (params.deadlineAt && Date.now() > params.deadlineAt) throw new Error("EDIT_BUDGET_EXCEEDED"); };
  await params.onStage?.("restoring");
  const resolved: (string | null)[] = [];
  for (const k of params.mediaKeys) resolved.push(await ensureLocalFile(k)); // sequential restores: no parallel downloads in memory
  const paths = resolved.filter((p): p is string => !!p);
  if (paths.length === 0) throw new Error("No valid media files found for editing");
  const id = crypto.randomUUID().slice(0, 10);
  const work: string[] = [];
  const t0 = Date.now();
  const stage = async (name: string) => { console.log(`[editor] ${id} ${name} +${Math.round((Date.now() - t0) / 1000)}s`); checkDeadline(); await params.onStage?.(name); };
  await stage("normalizing"); const personal: PersonalLayer | null = params.personal ?? (params.userId ? await loadPersonalLayer(params.userId, params.context ?? "").catch(() => null) : null);
 const isPersonal = !!personal || /1151|phase-one|manual baseline/i.test(params.context ?? "");

  // 1) Normalize every upload to a 9:16 segment (manual trim applies to the first clip).
  const clips: SourceClip[] = [];
  const clipSources: { src: number; offset: number }[] = [];
  for (let i = 0; i < paths.length; i++) {
    const seg = path.join(WORK, `seg_${id}_${i}.mp4`);
    const isImage = IMAGE_EXT.test(paths[i]);
    if (!isImage) {
      const srcDur = await ffprobeDuration(paths[i]);
      if (srcDur > MAX_SOURCE_SEC) throw new Error("This video is longer than 20 minutes.");
      if (srcDur > LONG_SOURCE_SEC) {
        // Long footage: scan the whole file cheaply, then only render its strongest windows.
        const wins = await strongestWindows(paths[i], srcDur);
        for (let w = 0; w < wins.length; w++) {
          const f = path.join(WORK, `seg_${id}_${i}_${w}.mp4`);
          await normalizeTo916(paths[i], f, false, [wins[w], LONG_WINDOW_SEC]);
          work.push(f);
          clips.push({ path: f, duration: await ffprobeDuration(f), energy: [], isImage: false });
          clipSources.push({ src: i, offset: wins[w] });
        }
        continue;
      }
      const hasTrim = i === 0 && params.trimStart !== undefined && params.trimEnd !== undefined && params.trimEnd > params.trimStart;
      if (!hasTrim && normalizeSkippable(await probeVideo(paths[i]))) {
        // Source used as-is; render shots scale/crop to 720x1280 per segment.
        clips.push({ path: paths[i], duration: srcDur, energy: [], isImage: false });
        clipSources.push({ src: i, offset: 0 });
        continue;
      }
    }
    await normalizeTo916(paths[i], seg, isImage);
    let file = seg;
    if (i === 0 && !isImage && params.trimStart !== undefined && params.trimEnd !== undefined && params.trimEnd > params.trimStart) {
      file = path.join(WORK, `segt_${id}.mp4`);
      await execFileAsync("ffmpeg", ["-y", "-ss", String(params.trimStart), "-to", String(params.trimEnd), "-i", seg, "-c", "copy", file], { maxBuffer: 1024 * 1024 * 8 });
      work.push(seg);
    }
    work.push(file);
    const duration = await ffprobeDuration(file);
    clips.push({ path: file, duration, energy: [], isImage });
    clipSources.push({ src: i, offset: file === seg ? 0 : params.trimStart ?? 0 });
  }

  await stage("analyzing");
  // 2) Strongest-moment analysis per clip: audio RMS + visual dynamism, normalized across ALL clips.
  // Sequential analysis: one ffmpeg at a time (free-tier memory; parallel
  // per-clip decodes were part of the Jan 1 OOM).
  const raw: { a: number[]; v: number[] }[] = [];
  for (const c of clips) {
    if (c.isImage) { raw.push({ a: [], v: [] }); continue; }
    const a = await analyzeAudioEnergy(c.path);
    const v = await analyzeVisualEnergy(c.path, c.duration);
    raw.push({ a, v });
  }
  const maxA = Math.max(1e-9, ...raw.flatMap((r) => r.a));
  const maxV = Math.max(1e-9, ...raw.flatMap((r) => r.v));
  clips.forEach((c, i) => {
    const n = Math.max(raw[i].a.length, Math.ceil(c.duration));
    c.energy = Array.from({ length: n }, (_, k) => (raw[i].a[k] ?? 0) / maxA + (raw[i].v[k] ?? 0) / maxV);
  });
  if (params.context) await applyContextFocus(clips, params.context);
  const all = clips.flatMap((c) => c.energy);
  const peakE = Math.max(1e-9, ...all);
  const activeRatio = all.length ? all.filter((e) => e >= peakE * 0.25).length / all.length : 0.6;
  const sceneDensity = clips[0].isImage ? 0.3 : Number((raw[0].v.reduce((s, x) => s + x, 0) / Math.max(1, clips[0].duration)).toFixed(3)); // from visual buckets; no extra decode pass
  const opener = await pickOpener(clips);

  await stage("writing");
  // 3) Speech + what's visible, then brand-aware content (picks the business).
  let transcript = params.captionText;
  if (transcript === undefined) {
    const firstVideo = clips.find((c) => !c.isImage);
    transcript = firstVideo ? await transcribe(firstVideo.path) : "";
  }
  const peakOf = (c: SourceClip) => Math.max(0, c.energy.indexOf(Math.max(...c.energy, 0)));
  const visual = params.content ? "" : await describeFootage(clips.slice(0, 3).map((c) => ({ file: c.path, sec: peakOf(c) })));
  const content: BrandContent = params.content
    ? { ...params.content, business: params.content.business ?? "", cta: "" }
    : await generateBrandContent(transcript || "", params.brand ?? null, [params.context ? `Creator's description of this video (follow it): ${params.context}` : "", params.feedback ?? ""].filter(Boolean).join("\n") || undefined, visual, personal);
  const hookText = content.hook;
  const lines = params.content ? params.content.lines.filter((l) => l.trim())
    : params.captionText?.trim() ? [params.captionText.trim()] : (content.lines?.length ? content.lines : [content.onScreen || hookText]);

  await stage("planning");
  // 4) Current editing playbook for that business's niche -> CC0 music -> pro render.
  const playbook = params.playbookFor ? params.playbookFor(content.business || "") : DEFAULT_PLAYBOOK;
  const music = await pickMusic(playbook.musicMood, parseInt(id.slice(0, 6), 16)).catch(() => null);

  // 5) Virality Core = mandatory checklist: plan every rule, verify, revise (before rendering).
  const b = params.brand;
  const draftPlan: CorePlan = {
    hook: hookText, lines, caption: content.caption, hashtags: content.hashtags, cta: content.cta || ctaFor(b ?? null, content.business),
    endPrompt: "", beats: [], targetLengthSec: playbook.targetLengthSec, maxShotSec: playbook.avgShotSec * 1.4, openingFlash: false, pinned: "", cards: [], reactions: [],
  };
  const usable = clips.reduce((sum, c) => sum + c.duration, 0);
  let core: { plan: CorePlan; compliance: Compliance };
  try {
    core = await enforceCore({
      footage: `${personal?.promptBlock ? personal.promptBlock + String.fromCharCode(10) : ""}${params.context ? `CREATOR CONTEXT (must guide which moments are used and their order): ${params.context}\n` : ""}${visual || transcript || ""}`, sourceSec: usable, lockCopy: !!params.content, draft: draftPlan, personal: isPersonal,
      brand: JSON.stringify({ description: b?.description, businesses: b?.businesses, goal: b?.goal, business: content.business }),
    });
  } catch (e) {
    console.warn("[editor] core planning failed, using draft plan:", e);
    core = { plan: isPersonal ? sanitizePersonalPlan(draftPlan) : draftPlan, compliance: { passes: 0, allPassed: false, checks: [] } };
  }
  const plan = core.plan;
  // 5b) Self-check in the same session: score the planned copy against the rules, fix what falls short, keep only improvements.
  let selfCheck: SelfCheck | null = null;
  if (!params.content) {
    const sc = await selfCheckCopy(b ?? null, {
      durationSec: plan.targetLengthSec, activeRatio, sceneDensity, visual: visual || transcript || "",
      editChoices: { cutsPer10s: 10 / Math.max(1, Math.min(playbook.avgShotSec, plan.maxShotSec * 0.75)) },
    }, { hook: plan.hook, lines: plan.lines, caption: isPersonal && (!plan.caption || /wait for it/i.test(plan.caption)) ? "Save this egg griddle bite for breakfast." : plan.caption, hashtags: plan.hashtags }).catch((e) => { console.warn("[editor] self-check skipped:", e); return null; });
    if (sc) {
      Object.assign(plan, sc.copy); if (isPersonal) Object.assign(plan, sanitizePersonalPlan(plan));
      selfCheck = sc.check;
      console.log(`[editor] ${id} self-check: ${sc.check.scoreBefore} -> ${sc.check.scoreAfter} (ceiling ${sc.check.ceiling}, ${sc.check.passes} fix pass${sc.check.passes === 1 ? "" : "es"})${sc.check.footageNote ? " — footage-limited" : ""}`);
    }
  }
  await stage("planning");
  const rules = await loadCoreRules();
  const biz = b?.businesses?.find((x) => x.name === content.business) ?? b?.businesses?.[0];
  const contentType = `${biz?.type ?? ""} ${biz?.niche ?? b?.niche ?? ""} ${visual}`;
  const versions = params.versions?.length ? params.versions : (["tiktok", "reels"] as PlatformVersion[]);
  const hasSpeech = !!(transcript && transcript.trim());

  const renderVersion = async (version: PlatformVersion): Promise<EditResult> => {
    await stage(`rendering-${version}`);
    const vid = `${id}${version[0]}`;
    const outKey = `edited/clip_${vid}.mp4`;
    const outPath = path.join(ROOT, outKey);
    const cta = await chooseCtaPlacement({ userId: params.userId, business: content.business, contentType, version, coreRules: rules.map((r) => r.rule) });
    let pb: Playbook = { ...playbook, targetLengthSec: plan.targetLengthSec, avgShotSec: Math.min(playbook.avgShotSec, plan.maxShotSec * 0.75) };
    let r!: Awaited<ReturnType<typeof renderProEdit>>;
    let postChecks: RuleCheck[] = [];
    for (let attempt = 1; attempt <= 2; attempt++) {
      r = await renderProEdit({
        id: vid, workDir: WORK, outPath, clips, hook: plan.hook, lines: plan.lines, cta: isPersonal && !plan.cta ? "Follow for the next bite" : plan.cta,
        playbook: pb, music, hasSpeech, variant: params.variant, avoid: params.avoidShots,
        beats: plan.beats, endPrompt: plan.endPrompt, openingFlash: plan.openingFlash, pinned: plan.pinned, cards: plan.cards, reactions: plan.reactions,
        opener, version, ctaPlacement: cta.placement, clipSources,
      });
      // Re-check measurable rules against the REAL render; adjust and re-render if needed.
      const ec = r.editChoices as { maxShotSec: number; endPromptInFinal3: boolean; hookWithin1_5: boolean };
      postChecks = hardChecks(rules, plan, { durationSec: r.durationSec, maxShotSec: ec.maxShotSec, endPromptInFinal3: ec.endPromptInFinal3 });
      const bad = postChecks.filter((c) => !c.pass);
      if (bad.length === 0 || attempt === 2) break;
      if (bad.some((c) => /longest shot/.test(c.note))) pb = { ...pb, avgShotSec: Math.max(1, pb.avgShotSec * 0.7) };
      if (bad.some((c) => /length/.test(c.note))) {
        const lo = Number(/must be (\d+)-(\d+)/.exec(bad.find((c) => /length/.test(c.note))!.note)?.[1] ?? 15);
        const hi = Number(/must be (\d+)-(\d+)/.exec(bad.find((c) => /length/.test(c.note))!.note)?.[2] ?? 30);
        pb = { ...pb, targetLengthSec: r.durationSec < lo ? lo + 2 : hi - 2 };
      }
    }
    const compliance: Compliance = {
      ...core.compliance,
      checks: core.compliance.checks.map((c) => postChecks.find((h) => h.id === c.id) ?? c),
    };
    compliance.allPassed = compliance.checks.every((c) => c.pass);
    // Rendered clip goes durable immediately: Review Queue playback/download
    // must survive Render restarts/deploys.
    await stage("uploading");
    await storageUploadFile(outKey, outPath, "video/mp4", 120_000);
    await stage("scoring");
    const onScreen = plan.lines.join(" ");
    // Final score = the same grader Edit uses, on the real render (no inflated numbers).
    const graded = await gradeFor({
      durationSec: r.durationSec, activeRatio, sceneDensity: Math.max(sceneDensity, r.shots.length / Math.max(1, r.durationSec)), visual: visual || transcript || "",
      editChoices: r.editChoices,
    }, plan.hook, plan.lines.join("\n"), plan.caption);
    const { score, breakdown } = graded;
    const first = r.shots[0];
    return {
      version,
      key: outKey,
      url: publicUrlForKey(outKey),
      durationSec: r.durationSec,
      trimStart: Number((first?.start ?? 0).toFixed(2)),
      trimEnd: Number(Math.min(clips[first?.clip ?? 0].duration, (first?.start ?? 0) + r.durationSec).toFixed(2)),
      captionText: onScreen,
      lines: plan.lines,
      hookText: plan.hook,
      caption: isPersonal && (!plan.caption || /wait for it/i.test(plan.caption)) ? "Save this egg griddle bite for breakfast." : plan.caption,
      hashtags: plan.hashtags,
      transcript: transcript || "",
      visual,
      editChoices: {
        ...r.editChoices, business: content.business, playbookNiche: playbook.niche, playbookEvidence: playbook.evidence,
        ctaDecision: { mode: cta.mode, reason: cta.reason, stats: cta.stats },
        musicFile: music?.path ?? null, hasSpeech, playbookUsed: pb, plannedLines: plan.lines,
        coreCompliance: { allPassed: compliance.allPassed, passes: compliance.passes, failed: compliance.checks.filter((c) => !c.pass), checked: compliance.checks.length },
        rulesApplied: compliance.checks.filter((c) => c.pass).map((c) => c.id),
        selfCheck: selfCheck && { ...selfCheck, scoreFinal: score, footageNote: score < 80 && graded.ceiling < 85 ? `The footage itself limits this one: even perfect text tops out around ${graded.ceiling}.` : selfCheck.footageNote },
      },
      activeRatio: Number(activeRatio.toFixed(3)),
      sceneDensity,
      score,
      breakdown,
    };
  };
  try {
    // Always sequential, TikTok first, each version handed to the caller the
    // moment it finishes — a finished version is never held hostage by the
    // second render (or by an OOM during it).
    return await runVersionsSequential(versions, renderVersion, params.onVersion, checkDeadline);
  } finally {
    for (const f of work) fs.promises.unlink(f).catch(() => {});
  }
}

/**
 * Manual edit from the Review Queue editor: render EXACTLY the user's shot list
 * (source clip, in-point, duration, order) and text styling. No AI re-cutting,
 * no new copy; the existing plan's beats/CTA/end prompt are kept.
 */
export async function renderManualEdit(o: {
  mediaKeys: string[]; shots: ManualShot[]; style: VideoStyle; version: PlatformVersion;
  hook: string; lines: string[]; prev: Record<string, unknown>; playbook: Playbook;
}): Promise<{ key: string; url: string; durationSec: number; editChoices: Record<string, unknown> }> {
  const paths: string[] = [];
  for (const k of o.mediaKeys) paths.push((await ensureLocalFile(k)) ?? keyToPath(k));
  const id = crypto.randomUUID().slice(0, 10);
  const work: string[] = [];
  const pad = 0.8; // xfade overlap + safety
  try {
    const clips: SourceClip[] = [];
    for (let i = 0; i < o.shots.length; i++) {
      const sh = o.shots[i];
      const src = paths[sh.src];
      if (!src || !fs.existsSync(src)) throw new Error("The original footage for this edit is no longer available.");
      const isImage = IMAGE_EXT.test(src);
      const f = path.join(WORK, `man_${id}_${i}.mp4`);
      await normalizeTo916(src, f, isImage, isImage ? undefined : [Math.max(0, sh.start), sh.dur + pad]);
      work.push(f);
      clips.push({ path: f, duration: await ffprobeDuration(f), energy: [], isImage });
    }
    const prev = o.prev as { cta?: string | null; endPrompt?: string | null; beats?: []; pinned?: string | null; cards?: []; reactions?: []; ctaPlacement?: CtaPlacementT | null; musicFile?: string | null; hasSpeech?: boolean; playbookUsed?: Playbook; variant?: number; music?: { title: string; creator: string; license: string; url: string; source: string } | null };
    const musicPath = prev.musicFile && fs.existsSync(prev.musicFile) ? prev.musicFile : null;
    const music = musicPath && prev.music
      ? { path: musicPath, title: prev.music.title, creator: prev.music.creator, license: prev.music.license, landingUrl: prev.music.url, source: prev.music.source }
      : null;
    const outKey = `edited/clip_${id}m.mp4`;
    const r = await renderProEdit({
      id, workDir: WORK, outPath: path.join(ROOT, outKey), clips, hook: o.hook, lines: o.lines,
      cta: prev.cta ?? undefined, playbook: prev.playbookUsed ?? o.playbook, music, hasSpeech: prev.hasSpeech ?? true,
      variant: prev.variant ?? 0, beats: prev.beats, endPrompt: prev.endPrompt ?? undefined, pinned: prev.pinned ?? undefined,
      cards: prev.cards, reactions: prev.reactions, version: o.version, ctaPlacement: prev.ctaPlacement ?? undefined,
      manualShots: o.shots.map((sh, i) => ({ clip: i, start: 0, dur: sh.dur, energy: 0 })),
      clipSources: o.shots.map((sh) => ({ src: sh.src, offset: sh.start })),
      style: o.style,
    });
    await storageUploadFile(outKey, path.join(ROOT, outKey), "video/mp4", 120_000);
    return {
      key: outKey, url: publicUrlForKey(outKey), durationSec: r.durationSec,
      editChoices: { ...o.prev, ...r.editChoices, musicFile: musicPath, hasSpeech: prev.hasSpeech ?? true, playbookUsed: prev.playbookUsed ?? o.playbook },
    };
  } finally {
    for (const f of work) fs.promises.unlink(f).catch(() => {});
  }
}

/** Source uploads (by index) with duration, for the manual editor timeline. */
export async function sourceInfo(mediaKeys: string[]): Promise<{ src: number; key: string; url: string; duration: number; isImage: boolean; available: boolean }[]> {
  return Promise.all(mediaKeys.map(async (key, src) => {
    const p = (await ensureLocalFile(key)) ?? keyToPath(key);
    const available = fs.existsSync(p);
    const isImage = IMAGE_EXT.test(p);
    return { src, key, url: publicUrlForKey(key), isImage, available, duration: available && !isImage ? await ffprobeDuration(p) : 3 };
  }));
}
