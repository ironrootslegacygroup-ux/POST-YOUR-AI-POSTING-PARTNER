import fs from "node:fs";

/**
 * Memory discipline for Render's free tier (512MB total; Jan 1 2027 OOM kill
 * 7 minutes into an edit, then a resume loop):
 *  - ffmpeg threads pinned to 1 (per-thread frame buffers multiply memory)
 *  - ONE ffmpeg/ffprobe process at a time, process-wide (queue below)
 *  - every call has a timeout and is SIGKILLed on expiry, so a hung encode
 *    can never hold the instance (or the queue) forever
 */
const T = "1";

/** Cap ffmpeg threads: per-thread frame buffers otherwise blow past the memory limit. */
export function ffArgs(args: string[]): string[] {
  if (args.includes("-threads")) return args;
  const out: string[] = ["-filter_threads", T];
  for (let i = 0; i < args.length - 1; i++) { if (args[i] === "-i") out.push("-threads", T); out.push(args[i]); }
  return [...out, "-threads", T, args[args.length - 1]];
}

type Opts = { maxBuffer?: number; timeout?: number; encoding?: string; killSignal?: string };
export const FFMPEG_TIMEOUT_MS = 240_000; // normalize/render ceiling
export const FFPROBE_TIMEOUT_MS = 60_000; // analysis/probe ceiling

// Single-flight queue: never two ffmpeg processes at once, anywhere.
let queue: Promise<unknown> = Promise.resolve();
export function serialFfmpeg<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

/** execFile (promise) that caps threads, serializes, and always times out with a kill. */
export function execFfmpegSafe(run: (cmd: string, args: string[], o?: Opts) => Promise<{ stdout: string | Buffer; stderr: string | Buffer }>) {
  return (cmd: string, args: string[], o?: Opts) => serialFfmpeg(() => run(cmd, cmd === "ffmpeg" ? ffArgs(args) : args, {
    maxBuffer: 1024 * 1024 * 8,
    ...o,
    timeout: o?.timeout ?? (cmd === "ffprobe" ? FFPROBE_TIMEOUT_MS : FFMPEG_TIMEOUT_MS),
    killSignal: "SIGKILL",
  }));
}

/** Container memory limit in bytes (Infinity when unlimited / unknown). */
export function memLimit(): number {
  try { const v = fs.readFileSync("/sys/fs/cgroup/memory.max", "utf8").trim(); return v === "max" ? Infinity : Number(v); } catch { return Infinity; }
}
