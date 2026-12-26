import fs from "node:fs";
import os from "node:os";

/** Real CPU allowance (container quota), not the host's core count ffmpeg would otherwise see. */
function cpuQuota(): number {
  try {
    const [q, p] = fs.readFileSync("/sys/fs/cgroup/cpu.max", "utf8").trim().split(/\s+/);
    if (q !== "max") return Math.max(1, Math.floor(Number(q) / Number(p)));
  } catch { /* not a cgroup v2 host */ }
  return Math.max(1, os.availableParallelism?.() ?? os.cpus().length);
}

const T = String(Math.min(4, cpuQuota()));

/** Cap ffmpeg threads: per-thread frame buffers otherwise blow past the memory limit on 1080p renders. */
export function ffArgs(args: string[]): string[] {
  if (args.includes("-threads")) return args;
  // Every input gets its own decoder (default = one thread per host core), so cap each one plus the encoder.
  const out: string[] = ["-filter_threads", T];
  for (let i = 0; i < args.length - 1; i++) { if (args[i] === "-i") out.push("-threads", T); out.push(args[i]); }
  return [...out, "-threads", T, args[args.length - 1]];
}

type Opts = { maxBuffer?: number; timeout?: number; encoding?: string };
/** execFile (promise) that caps ffmpeg threads automatically. */
export function execFfmpegSafe(run: (cmd: string, args: string[], o?: Opts) => Promise<{ stdout: string | Buffer; stderr: string | Buffer }>) {
  return (cmd: string, args: string[], o?: Opts) => run(cmd, cmd === "ffmpeg" ? ffArgs(args) : args, o);
}

/** Container memory limit in bytes (Infinity when unlimited / unknown). */
export function memLimit(): number {
  try { const v = fs.readFileSync("/sys/fs/cgroup/memory.max", "utf8").trim(); return v === "max" ? Infinity : Number(v); } catch { return Infinity; }
}
