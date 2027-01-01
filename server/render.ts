/**
 * Pro edit renderer (ffmpeg). Builds a fully edited short from the source clips:
 *   animated intro (blurred push-in of the strongest shot + animated hook text)
 *   -> jump cuts to the strongest moments across ALL clips (scene stitching)
 *   -> playbook transitions between shots (xfade) with audio crossfades
 *   -> per-shot animated text overlays synced to each cut
 *   -> CC0 background music, cuts snapped to its beats, ducked under speech
 *   -> steady hood/fan noise reduced on the original audio (speech kept)
 */
import { execFfmpegSafe } from "./ffmpegLimits";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { Playbook, Transition } from "./playbook";
import type { CtaPlacement, PlatformVersion } from "./ctaPlacement";
import type { MusicTrack } from "./music";
import { detectBeats } from "./music";
import { VIDEO_FONTS, type VideoStyle, type TextLayerStyle } from "@shared/videoStyle";

const execFileAsync = execFfmpegSafe(promisify(execFile) as never);
const FONT = [
  "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf",
  "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
  "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
].find((f) => fs.existsSync(f)) ?? "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf";
const ACCENT = "0xFF2D55";
const BIG = { maxBuffer: 1024 * 1024 * 8, timeout: 240_000 }; // render ceiling + kill; small stderr buffer (free-tier memory)
const FONT_DIRS = [path.resolve(import.meta.dirname, "../client/public/fonts"), path.resolve(import.meta.dirname, "public/fonts"), path.resolve(process.cwd(), "client/public/fonts")];
function fontPath(id: TextLayerStyle["font"] | undefined): string {
  const f = VIDEO_FONTS.find((x) => x.id === id)?.file;
  if (!f) return FONT;
  for (const d of FONT_DIRS) if (fs.existsSync(path.join(d, f))) return path.join(d, f);
  return FONT;
}
const ffColor = (hex: string) => (/^#[0-9a-f]{6}$/i.test(hex) ? `0x${hex.slice(1)}` : "white");
/** Clamp a block's x center (fraction) inside the frame. */
const xAt = (fx: number) => `'max(16,min(w-text_w-16,w*${fx.toFixed(3)}-text_w/2))'`;

export type SourceClip = { path: string; duration: number; energy: number[]; isImage: boolean };

/**
 * Cover-fit any source into 720x1280 with a zoom, without ever cropping a frame
 * smaller than the target. The old chains scaled width to ~720 (h=-2) then cropped
 * 720:1280, which ffmpeg rejects ("Invalid too big or non positive size") whenever
 * the source is wider than 9:16, because the scaled height lands under 1280.
 * Here the source is first center-cropped to exactly 9:16 (crop dims can never
 * exceed the input), then scaled so BOTH dims are >= 720x1280 (zoom >= 1, even
 * dims via trunc/2*2), then center-cropped to 720:1280. Cropping before scaling
 * also avoids blowing a wide frame up to a huge intermediate (free-tier memory).
 * zoomExpr is an ffmpeg expression in t, e.g. "(1+0.04*t)" or "1.1".
 */
export function coverZoomFilter(zoomExpr: string): string {
  return `crop=w='min(iw,ih*9/16)':h='min(ih,iw*16/9)',` +
    `scale=w='trunc(720*${zoomExpr}/2)*2':h='trunc(1280*${zoomExpr}/2)*2':eval=frame,crop=720:1280`;
}
export type Shot = { clip: number; start: number; dur: number; energy: number };
export type RenderResult = { durationSec: number; shots: Shot[]; editChoices: Record<string, unknown> };

function wrap(text: string, max = 18): string {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > max && cur) { lines.push(cur); cur = w; } else cur = (cur + " " + w).trim();
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 3).join("\n");
}

/** Pick the strongest non-overlapping moments across every clip (each clip contributes). */
export function selectShots(clips: SourceClip[], shotLen: number, wantTotal: number, avoid: { clip: number; start: number }[] = [], opener?: { clip: number; sec: number }, finalPayoff = false): Shot[] {
  const cands: Shot[] = [];
  clips.forEach((c, ci) => {
    if (c.isImage || c.duration <= shotLen * 1.2) { cands.push({ clip: ci, start: 0, dur: Math.max(1, c.duration), energy: 0.5 }); return; }
    for (let s = 0; s + shotLen <= c.duration; s += 0.5) {
      const a = Math.floor(s), b = Math.min(c.energy.length, Math.ceil(s + shotLen));
      const slice = c.energy.slice(a, b);
      const e = slice.length ? slice.reduce((x, y) => x + y, 0) / slice.length : 0;
      // Re-edits steer away from the moments the previous version used.
      const reused = avoid.some((x) => x.clip === ci && Math.abs(x.start - s) < shotLen);
      cands.push({ clip: ci, start: Number(s.toFixed(2)), dur: shotLen, energy: reused ? e * 0.35 : e });
    }
  });
  const picked: Shot[] = [];
  const overlaps = (x: Shot) => picked.some((p) => p.clip === x.clip && x.start < p.start + p.dur + 0.3 && p.start < x.start + x.dur + 0.3);
  // The chosen opener frame starts the video: its shot begins EXACTLY on that frame.
  let first: Shot | null = null;
  const oc = opener ? clips[opener.clip] : undefined;
  if (opener && oc) {
    const start = oc.isImage ? 0 : Math.max(0, Math.min(opener.sec, oc.duration - 0.8));
    first = { clip: opener.clip, start: Number(start.toFixed(2)), dur: oc.isImage ? Math.max(1, oc.duration) : Math.min(shotLen, oc.duration - start), energy: Infinity };
    picked.push(first);
  }
  // Guarantee every clip is represented (scene stitching), via its best shot.
  clips.forEach((_, ci) => {
    const best = cands.filter((c) => c.clip === ci && !overlaps(c)).sort((a, b) => b.energy - a.energy)[0];
    if (best && !(first && first.clip === ci && clips[ci].isImage)) picked.push(best);
  });
  for (const c of [...cands].sort((a, b) => b.energy - a.energy)) {
    if (picked.reduce((s, p) => s + p.dur, 0) >= wantTotal) break;
    if (!overlaps(c)) picked.push(c);
  }
  // Not enough unique footage for the required length: add instant-replay shots of the best moments.
  let total = picked.reduce((s, p) => s + p.dur, 0);
  for (const c of [...cands].sort((a, b) => b.energy - a.energy)) {
    if (total >= wantTotal) break;
    if (picked.some((p) => p.clip === c.clip && Math.abs(p.start - c.start) < 0.5)) continue;
    picked.push(c); total += c.dur;
  }
  // Lead with the opener (or the single strongest shot); the rest flow in story order.
  const strongest = first ?? [...picked].sort((a, b) => b.energy - a.energy)[0];
  const rest = picked.filter((p) => p !== strongest).sort((a, b) => a.clip - b.clip || a.start - b.start);
  return finalPayoff ? [strongest, ...rest.slice(0, Math.max(1, rest.length - 1)), { ...strongest, dur: Math.min(1.4, strongest.dur) }] : [strongest, ...rest];
}

/** Cut centers on the output timeline; snapped to music beats when available. */
function planCuts(introSec: number, shots: Shot[], beats: number[] | null): number[] {
  const snap = (t: number) => {
    if (!beats?.length) return t;
    let best = beats[0];
    for (const b of beats) if (Math.abs(b - t) < Math.abs(best - t)) best = b;
    return Math.abs(best - t) < 0.6 ? best : t;
  };
  const cuts = [snap(introSec)];
  for (let i = 0; i < shots.length - 1; i++) {
    const prev = cuts[cuts.length - 1];
    let c = snap(prev + shots[i].dur);
    if (c - prev < 0.9) c = prev + shots[i].dur;
    cuts.push(c);
  }
  return cuts;
}

function textFilter(file: string, start: number, end: number, y: string, anim: Playbook["textAnimation"], size: number, boxColor: string, fontColor = "white", x?: string, font = FONT): string {
  const k = anim === "fade" ? 0.35 : 0.14;
  const p = `min(1,max(0,(t-${start.toFixed(3)})/${k}))`;
  const alpha = `'${p}'`;
  const yExpr = anim === "pop" ? `'${y}+27*(1-${p})'` : `'${y}'`;
  const xExpr = x ?? (anim === "slide" ? `'(w-text_w)/2-80*(1-${p})'` : `'(w-text_w)/2'`);
  const box = boxColor ? `box=1:boxcolor=${boxColor}:boxborderw=15:borderw=2:bordercolor=black@0.6` : "box=0:borderw=5:bordercolor=black@0.85:shadowcolor=black@0.6:shadowx=3:shadowy=3";
  return `drawtext=fontfile=${font}:textfile=${file}:fontcolor=${fontColor}:fontsize=${size}:line_spacing=8:${box}:` +
    `x=${xExpr}:y=${yExpr}:alpha=${alpha}:enable='between(t,${start.toFixed(3)},${end.toFixed(3)})'`;
}

export async function renderProEdit(o: {
  id: string; workDir: string; outPath: string; clips: SourceClip[]; hook: string; lines: string[]; cta?: string;
  playbook: Playbook; music: MusicTrack | null; hasSpeech: boolean;
  variant?: number; avoid?: { clip: number; start: number }[];
  beats?: { text: string; start: number; end: number }[]; endPrompt?: string; openingFlash?: boolean; pinned?: string;
  cards?: { text: string; start: number; end: number }[]; reactions?: { text: string; start: number; end: number }[];
  opener?: { clip: number; sec: number; why?: string }; version?: PlatformVersion; ctaPlacement?: CtaPlacement;
  /** Manual edit: render exactly these shots in this order (no AI selection, no beat snapping). */
  manualShots?: Shot[]; style?: VideoStyle;
  /** Where each clip came from in the user's original uploads (for the manual editor). */
  clipSources?: { src: number; offset: number }[]; personal?: boolean;
}): Promise<RenderResult> {
  const v = o.variant ?? 0;
  const anims = ["pop", "slide", "fade"] as const;
  // Each re-edit is a genuinely different cut: new pacing, transitions, text motion and shots.
  const base: Playbook = v === 0 ? o.playbook : {
    ...o.playbook,
    avgShotSec: Number((o.playbook.avgShotSec * (v % 2 ? 0.8 : 1.2)).toFixed(2)),
    transitions: [...o.playbook.transitions.slice(v % o.playbook.transitions.length), ...o.playbook.transitions.slice(0, v % o.playbook.transitions.length), "fadeblack", "circleopen"].slice(0, 4) as Playbook["transitions"],
    textAnimation: anims[(anims.indexOf(o.playbook.textAnimation) + v) % 3],
    punchInZoom: !o.playbook.punchInZoom || v % 2 === 0,
  };
  // Platform version: TikTok = faster cuts, punchier text, hook on screen <=1.5s; Reels/FB = calmer, cleaner.
  const version = o.version ?? "tiktok";
  const SOFT: Transition[] = ["fade", "dissolve", "smoothleft", "smoothup"];
  const pb: Playbook = version === "tiktok"
    ? { ...base, avgShotSec: Number(Math.max(0.9, base.avgShotSec * 0.75).toFixed(2)), transitionSec: Math.max(0.15, base.transitionSec * 0.6), introSec: Math.min(base.introSec, 1.2), textAnimation: "pop", punchInZoom: true }
    : { ...base, avgShotSec: Number((base.avgShotSec * 1.15).toFixed(2)), transitionSec: Math.min(0.6, base.transitionSec * 1.25), introSec: Math.max(base.introSec, 1.8), textAnimation: "fade", punchInZoom: false, transitions: SOFT.slice(v % 2).concat(SOFT.slice(0, v % 2)) };
  const hookStart = version === "tiktok" ? 0.05 : 0.15, hookStagger = version === "tiktok" ? 0.1 : 0.25;
  const td = pb.transitionSec;
  const totalSrc = o.clips.reduce((s, c) => s + c.duration, 0);
  // Content length after the intro; short footage is extended with instant replays (selectShots).
  const wantTotal = Math.max(4, Math.min(pb.targetLengthSec - pb.introSec + 1, totalSrc * 3));
  const shots = o.manualShots?.length ? o.manualShots : selectShots(o.clips, pb.avgShotSec, wantTotal, o.avoid, o.opener, !!o.personal);

  // Music: loop to length, then detect beats on the looped bed.
  const estTotal = pb.introSec + shots.reduce((s, x) => s + x.dur, 0) + 2;
  let musicBed: string | null = null;
  let beats: number[] | null = null;
  if (o.music) {
    musicBed = path.join(o.workDir, `bed_${o.id}.m4a`);
    try {
      await execFileAsync("ffmpeg", ["-y", "-stream_loop", "-1", "-i", o.music.path, "-t", String(estTotal + 2), "-ac", "2", "-ar", "44100", "-c:a", "aac", musicBed], BIG);
      if (pb.beatSync) beats = await detectBeats(musicBed);
    } catch { musicBed = null; }
  }
  const cuts = planCuts(pb.introSec, shots, o.manualShots?.length ? null : beats);
  // Item durations so each transition's midpoint lands on its cut.
  const introDur = cuts[0] + td / 2;
  const shotDurs = shots.map((s, i) => (i < shots.length - 1 ? cuts[i + 1] - cuts[i] + td : s.dur + td / 2));
  const total = introDur + shotDurs.reduce((a, b) => a + b, 0) - shots.length * td;

  const tmp: string[] = [];
  const tf = (name: string, text: string) => { const f = path.join(o.workDir, `${name}_${o.id}.txt`); fs.writeFileSync(f, text); tmp.push(f); return f; };

  // 1) Shots: jump cuts with punch-in, Ken Burns on stills, audio cleanup.
  const shotFiles: string[] = [];
  for (let i = 0; i < shots.length; i++) {
    const s = shots[i];
    const c = o.clips[s.clip];
    const need = shotDurs[i];
    const start = Math.max(0, Math.min(s.start, Math.max(0, c.duration - need)));
    const zoom = c.isImage
      ? coverZoomFilter("(1+0.06*t/3)")
      : pb.punchInZoom && (i + v) % 2 === 1 ? coverZoomFilter("1.1") : "null";
    const f = path.join(o.workDir, `shot_${o.id}_${i}.mp4`);
    await execFileAsync("ffmpeg", ["-y", "-ss", String(start), "-t", String(need), ...(c.isImage ? ["-stream_loop", "-1"] : []), "-i", c.path,
      "-vf", `${zoom},scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2,fps=30,format=yuv420p,setsar=1`,
      "-af", "highpass=f=90,afftdn=nf=-28:nt=w,aresample=44100", "-ac", "2", "-t", String(need),
      "-c:v", "libx264", "-preset", "ultrafast", "-crf", "22", "-c:a", "aac", "-ar", "44100", f], BIG);
    shotFiles.push(f); tmp.push(f);
  }

  // 2) Intro = the opener frame itself, held sharp with a slow push-in, hook lines over it;
  //    then shot 0 plays on from that exact frame.
  const openerFile = path.join(o.workDir, `open_${o.id}.jpg`); tmp.push(openerFile);
  {
    const s0 = shots[0], c0 = o.clips[s0.clip];
    await execFileAsync("ffmpeg", ["-y", "-ss", String(c0.isImage ? 0 : s0.start), "-i", c0.path, "-frames:v", "1", "-q:v", "2", openerFile], BIG);
  }
  const introFile = path.join(o.workDir, `intro_${o.id}.mp4`); tmp.push(introFile);
  const hookLines = wrap(o.hook.toUpperCase(), 16).split("\n");
  const lineH = 75;
  const hs = o.style?.hook, ls = o.style?.lines;
  const y0 = (hs ? hs.y * 1280 : 640) - (hookLines.length * lineH) / 2;
  const hookArgs = (txt: string, a: number, b: number, i: number) => textFilter(txt, a, b, String(Math.round(y0 + i * lineH)), pb.textAnimation, 61,
    hs && !hs.box ? "" : `${ACCENT}@0.92`, hs ? ffColor(hs.color) : "white", hs ? xAt(hs.x) : undefined, fontPath(hs?.font));
  const introText = hookLines.map((l, i) => hookArgs(tf(`hook${i}`, l), hookStart + i * hookStagger, introDur, i)).join(",");
  const hookOnSec = Number((hookStart + (hookLines.length - 1) * hookStagger + (pb.textAnimation === "fade" ? 0.35 : 0.14)).toFixed(2));
  const look = version === "tiktok" ? "eq=contrast=1.08:saturation=1.18" : "eq=contrast=1.03:saturation=1.06";
  await execFileAsync("ffmpeg", ["-y", "-loop", "1", "-t", String(introDur + 0.2), "-i", openerFile, "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo", "-t", String(introDur),
    "-filter_complex", `[0:v]${coverZoomFilter("(1+0.04*t)")},${look},${introText},fps=30,format=yuv420p,setsar=1[v]`,
    "-map", "[v]", "-map", "1:a", "-t", String(introDur), "-c:v", "libx264", "-preset", "ultrafast", "-crf", "22", "-c:a", "aac", "-ar", "44100", introFile], BIG);

  // 3) Stitch: xfade transitions + audio crossfades, synced text, music + ducking.
  const items = [introFile, ...shotFiles];
  const durs = [introDur, ...shotDurs];
  const args: string[] = ["-y"];
  for (const f of items) args.push("-i", f);
  if (musicBed) args.push("-i", musicBed);
  const fc: string[] = [];
  items.forEach((_, i) => fc.push(`[${i}:v]settb=AVTB,fps=30,format=yuv420p[v${i}]`, `[${i}:a]aresample=44100[a${i}]`));
  let vPrev = "v0", aPrev = "a0", acc = durs[0];
  const used: string[] = [];
  for (let i = 1; i < items.length; i++) {
    const trans = pb.transitions[(i - 1) % pb.transitions.length];
    used.push(trans);
    const offset = acc - td;
    fc.push(`[${vPrev}][v${i}]xfade=transition=${trans}:duration=${td}:offset=${offset.toFixed(3)}[vx${i}]`);
    fc.push(`[${aPrev}][a${i}]acrossfade=d=${td}[ax${i}]`);
    vPrev = `vx${i}`; aPrev = `ax${i}`;
    acc = offset + durs[i];
  }
  // Text overlays synced to each cut (shot k is on screen between cuts[k] and cuts[k+1]).
  const overlays: string[] = [];
  // CTA window comes from POST's placement learner (opening / mid / end). The final 3s hold the
  // end prompt (and the CTA when placed at the end); other text ends before that tail.
  const placement: CtaPlacement = o.ctaPlacement ?? "end";
  const tailStart = (o.cta && placement === "end") || o.endPrompt ? Math.max(introDur, total - 3) : total;
  // The hook stays readable over the first shot (not just the intro).
  const hookEnd = Math.min(cuts[1] ?? total, Math.max(introDur + 0.8, 2.4), tailStart) - 0.05;
  const ctaWin: [number, number] | null = !o.cta ? null
    : placement === "end" ? [tailStart, total + 1]
    : placement === "open" ? [hookEnd + 0.05, Math.min(hookEnd + 2.55, tailStart - 0.1)]
    : [Math.max(introDur + 0.1, total / 2 - 1.25), Math.min(total / 2 + 1.25, tailStart - 0.1)];
  const ctaStart = tailStart;
  // Manual positions: move other text out of the user's script band, and keep timed text off the hook while it shows.
  const yOf = (f: number) => {
    if (!ls || Math.abs(ls.y - f) >= 0.11) return `h*${f}`;
    const alt = ls.y > f ? ls.y - 0.15 : ls.y + 0.15;
    return `h*${Math.min(0.9, Math.max(0.06, alt)).toFixed(3)}`;
  };
  const hookClash = (f: number) => !!hs && Math.abs(hs.y - f) < 0.14;
  const afterHook = (st: number, f: number) => (hookClash(f) ? Math.max(st, hookEnd + 0.05) : st);
  const hitsCta = (a: number, b: number) => (!!ctaWin && placement !== "end" && a < ctaWin[1] && ctaWin[0] < b) || a < hookEnd;
  if (hookEnd > introDur) hookLines.forEach((l, i) => overlays.push(hookArgs(tf(`hookh${i}`, l), Math.max(0, introDur - td - 0.2), hookEnd, i)));
  // Each text beat spans a contiguous group of shots and changes exactly on a cut.
  const nLines = Math.min(o.lines.length, shots.length);
  for (let j = 0; j < nLines; j++) {
    const a = Math.floor((j * shots.length) / nLines), b = Math.floor(((j + 1) * shots.length) / nLines);
    const st = cuts[a] + 0.08;
    const en = Math.min(b < shots.length ? cuts[b] - 0.05 : total, ctaStart - 0.05);
    if (en - st < 0.4) continue;
    overlays.push(textFilter(tf(`line${j}`, wrap(o.lines[j], 22)), st, en, ls ? `h*${ls.y.toFixed(3)}-text_h/2` : "h*0.70", pb.textAnimation, 43,
      ls && !ls.box ? "" : "black@0.55", ls ? ffColor(ls.color) : "white", ls ? xAt(ls.x) : undefined, fontPath(ls?.font)));
  }
  (o.beats ?? []).forEach((b, k) => {
    const st = afterHook(Math.max(0.2, b.start), 0.22), en = Math.min(b.end, ctaStart - 0.05);
    if (en - st >= 0.4) overlays.push(textFilter(tf(`beat${k}`, wrap(b.text, 20)), st, en, yOf(0.22), pb.textAnimation, 44, "0x111111@0.85"));
  });
  (o.cards ?? []).forEach((b, k) => {
    const en = Math.min(b.end, ctaStart - 0.05);
    if (en - b.start >= 0.4 && !hitsCta(b.start, en)) overlays.push(textFilter(tf(`card${k}`, wrap(b.text, 18)), b.start, en, yOf(0.4), "pop", 41, "white@0.96", "0x1C1C1E"));
  });
  (o.reactions ?? []).forEach((b, k) => {
    const en = Math.min(b.end, ctaStart - 0.05);
    if (en - b.start >= 0.4) overlays.push(textFilter(tf(`react${k}`, wrap(b.text, 20)), b.start, en, yOf(0.84), "fade", 29, "black@0.6", "0xFFD60A", "'40'"));
  });
  if (o.pinned) overlays.push(textFilter(tf("pin", o.pinned.toUpperCase()), 0.1, ctaStart - 0.05, "h*0.065", "fade", 27, `${ACCENT}@0.85`));
  if (o.endPrompt) overlays.push(textFilter(tf("endq", wrap(o.endPrompt, 22)), ctaStart, total + 1, yOf(0.26), pb.textAnimation, 43, "black@0.6"));
  if (o.cta && ctaWin) overlays.push(textFilter(tf("cta", wrap(o.cta.toUpperCase(), 18)), ctaWin[0], ctaWin[1], yOf(0.4), pb.textAnimation, version === "tiktok" ? 56 : 51, `${ACCENT}@0.95`));
  fc.push(`[${vPrev}]${overlays.length ? overlays.join(",") : "null"}[vout]`);
  if (musicBed) {
    const m = items.length;
    const origGain = o.hasSpeech ? 1.0 : 0.45;
    fc.push(`[${aPrev}]asplit=2[ao][asc]`);
    fc.push(`[${m}:a]volume=${pb.musicLevel},afade=t=in:d=0.4,afade=t=out:st=${Math.max(0, total - 1.2).toFixed(2)}:d=1.2[mv]`);
    if (o.hasSpeech) fc.push(`[mv][asc]sidechaincompress=threshold=0.02:ratio=12:attack=15:release=350[md]`);
    else fc.push(`[mv]anull[md]`, `[asc]anullsink`);
    fc.push(`[ao]volume=${origGain}[aov]`, `[aov][md]amix=inputs=2:duration=first:normalize=0[aout]`);
  } else {
    fc.push(`[${aPrev}]anull[aout]`);
  }
  args.push("-filter_complex", fc.join(";"), "-map", "[vout]", "-map", "[aout]", "-t", total.toFixed(3),
    "-c:v", "libx264", "-preset", "ultrafast", "-crf", "23", "-pix_fmt", "yuv420p", "-r", "30",
    "-c:a", "aac", "-b:a", "160k", "-ar", "44100", "-movflags", "+faststart", o.outPath);
  try {
    await execFileAsync("ffmpeg", args, BIG);
  } finally {
    for (const f of tmp) fs.promises.unlink(f).catch(() => {});
    if (musicBed) fs.promises.unlink(musicBed).catch(() => {});
  }

  return {
    durationSec: Number(total.toFixed(2)),
    shots,
    editChoices: {
      avgShotSec: Number((shots.reduce((s, x) => s + x.dur, 0) / shots.length).toFixed(2)),
      cutsPer10s: Number(((shots.length / total) * 10).toFixed(2)),
      transitions: Array.from(new Set(used)),
      textAnimation: pb.textAnimation,
      introSec: Number(introDur.toFixed(2)),
      beatSynced: !!beats?.length,
      musicMood: o.music ? pb.musicMood : null,
      music: o.music ? { title: o.music.title, creator: o.music.creator, license: o.music.license, url: o.music.landingUrl, source: o.music.source } : null,
      clipsStitched: o.clips.length,
      shots: shots.map((x) => {
        const src = o.clipSources?.[x.clip];
        return { clip: x.clip, start: x.start, dur: Number(x.dur.toFixed(2)), src: src?.src ?? x.clip, srcStart: Number(((src?.offset ?? 0) + x.start).toFixed(2)) };
      }),
      manual: !!o.manualShots?.length,
      style: o.style ?? null,
      variant: v,
      cta: o.cta ?? null,
      endPrompt: o.endPrompt ?? null,
      beats: o.beats ?? [],
      openingFlash: !!o.openingFlash,
      pinned: o.pinned ?? null,
      cards: o.cards ?? [],
      reactions: o.reactions ?? [],
      maxShotSec: Number(Math.max(...shotDurs.slice(0, -1).map((d) => d - td), shotDurs[shotDurs.length - 1] - td / 2).toFixed(2)),
      endPromptInFinal3: !!o.endPrompt && total - tailStart >= 2.5,
      ctaPlacement: o.cta ? placement : null,
      ctaWindow: ctaWin ? [Number(ctaWin[0].toFixed(2)), Number(Math.min(ctaWin[1], total).toFixed(2))] : null,
      ctaPlaced: !!ctaWin && Math.min(ctaWin[1], total) - ctaWin[0] >= 1.8,
      version,
      hookOnSec,
      hookWithin1_5: hookOnSec <= 1.5,
      opener: o.opener ? { clip: o.opener.clip, sec: o.opener.sec, why: o.opener.why ?? null } : null,
      playbookUpdatedAt: pb.updatedAt,
    },
  };
}
