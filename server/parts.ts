import { execFfmpegSafe } from "./ffmpegLimits";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";
import { ffprobeDuration } from "./editor";
import { getUploadRoot, ensureLocalFile, storageUploadFile, storageDelete } from "./storage";

const run = execFfmpegSafe(promisify(execFile) as never);
const WORDS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6 };
const IMAGE = /\.(png|jpe?g|webp|gif|heic|heif)$/i;

/** "camping trip, split into 4 parts" -> 4. Anything else -> 1. Max 6. */
export function parseParts(context?: string): number {
  const m = context?.toLowerCase().match(/\b(\d{1,2}|two|three|four|five|six)[\s-]*(?:part|episode)s?\b/);
  if (!m) return 1;
  const n = WORDS[m[1]] ?? Number(m[1]);
  return Math.max(1, Math.min(6, n || 1));
}

/** Cut one video into k sequential pieces (stream copy, no re-encode). */
async function cut(key: string, k: number): Promise<string[]> {
  const src = (await ensureLocalFile(key)) ?? path.join(getUploadRoot(), key);
  const dur = await ffprobeDuration(src);
  if (!(dur > k * 4)) return [key];
  const step = dur / k;
  const out: string[] = [];
  for (let i = 0; i < k; i++) {
    const pk = key.replace(/(\.[a-z0-9]+)$/i, `_p${i + 1}$1`);
    await run("ffmpeg", ["-y", "-ss", String(i * step), "-i", src, "-t", String(step), "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy", "-avoid_negative_ts", "make_zero", path.join(getUploadRoot(), pk)], { maxBuffer: 1024 * 1024 * 16 });
    await storageUploadFile(pk, path.join(getUploadRoot(), pk));
    out.push(pk);
  }
  await storageDelete(key).catch(() => {});
  return out;
}

/** Sequential footage -> n groups (one per part). Files are grouped in order; short batches are cut. */
export async function splitIntoParts(keys: string[], n: number): Promise<string[][]> {
  let pieces = keys;
  if (keys.length < n) {
    const vids = keys.filter((k) => !IMAGE.test(k)).length;
    if (vids === 0) return [keys];
    const per = Math.ceil(n / vids);
    pieces = [];
    for (const k of keys) pieces.push(...(IMAGE.test(k) ? [k] : await cut(k, per)));
  }
  if (pieces.length < n) return [pieces];
  const groups: string[][] = Array.from({ length: n }, () => []);
  pieces.forEach((p, i) => groups[Math.floor((i * n) / pieces.length)].push(p));
  return groups;
}
