import { describe, expect, it, vi } from "vitest";
import {
  EDIT_DEADLINE_MS, MAX_EDIT_ATTEMPTS, beginRunMeta, failedTimeoutMeta,
  freshRunMeta, resumeVerdict, runVersionsSequential, stageLabel, stageMeta, startKeepAlive,
} from "./editGuard";
import { execFfmpegSafe, ffArgs } from "./ffmpegLimits";
import { normalizeSkippable, transcriptionConfigured } from "./editor";

describe("edit deadline / attempt cap (OOM resume loop)", () => {
  const now = 1_800_000_000_000;
  it("resumes a fresh interrupted edit", () => {
    expect(resumeVerdict({ startedAt: now - 60_000, attempts: 1 }, now)).toBe("run");
    expect(resumeVerdict({}, now)).toBe("run"); // legacy draft, no meta yet
  });
  it("fails an edit older than the deadline instead of restarting it", () => {
    expect(resumeVerdict({ startedAt: now - EDIT_DEADLINE_MS - 1, attempts: 1 }, now)).toBe("fail");
  });
  it("fails after the attempt cap even if young (OOM loop)", () => {
    expect(resumeVerdict({ startedAt: now, attempts: MAX_EDIT_ATTEMPTS }, now)).toBe("fail");
    expect(resumeVerdict({ startedAt: now, attempts: MAX_EDIT_ATTEMPTS - 1 }, now)).toBe("run");
  });
  it("Retry reset clears attempts and clock", () => {
    const m = freshRunMeta({ attempts: 3, startedAt: now - EDIT_DEADLINE_MS * 2, error: "x" }, now);
    expect(m.attempts).toBe(0);
    expect(m.startedAt).toBe(now);
    expect(resumeVerdict(m, now)).toBe("run");
  });
  it("beginRun increments attempts and preserves startedAt across resumes", () => {
    const m1 = beginRunMeta(freshRunMeta({}, now), now);
    const m2 = beginRunMeta(m1, now + 600_000);
    expect(m1.attempts).toBe(1);
    expect(m2.attempts).toBe(2);
    expect(m2.startedAt).toBe(now);
  });
  it("timeout failure meta is honest and terminal", () => {
    const m = failedTimeoutMeta({ attempts: 3 }, now);
    expect(m.processing).toBe(false);
    expect(m.pairPending).toBe(false);
    expect(String(m.error)).toMatch(/timed out.*Retry/);
  });
});

describe("stage heartbeat", () => {
  it("persists stage + timestamp and labels it for the UI", () => {
    const m = stageMeta({}, "rendering-tiktok", 123);
    expect(m.stage).toBe("rendering-tiktok");
    expect(m.stageAt).toBe(123);
    expect(stageLabel("rendering-tiktok")).toMatch(/TikTok/);
    expect(stageLabel("rendering-reels")).toMatch(/Reels/);
    expect(stageLabel(undefined)).toMatch(/Editing/);
  });
});

describe("ffmpeg timeouts, threads, single-flight", () => {
  it("pins threads to 1 on every input and the encoder", () => {
    const args = ffArgs(["-y", "-i", "a.mp4", "-i", "b.mp4", "-c:v", "libx264", "out.mp4"]);
    expect(args.filter((a) => a === "-threads").length).toBe(3);
    expect(args).not.toContain("4");
    expect(args[args.indexOf("-filter_threads") + 1]).toBe("1");
  });
  it("injects default timeouts + SIGKILL, respects caller timeout", async () => {
    const seen: unknown[] = [];
    const run = vi.fn(async (_cmd: string, _args: string[], o?: unknown) => { seen.push(o); return { stdout: "", stderr: "" }; });
    const exec = execFfmpegSafe(run as never);
    await exec("ffmpeg", ["-i", "a.mp4", "out.mp4"]);
    await exec("ffprobe", ["a.mp4"]);
    await exec("ffmpeg", ["-i", "a.mp4", "out.mp4"], { timeout: 60_000 });
    expect(seen[0]).toMatchObject({ timeout: 240_000, killSignal: "SIGKILL" });
    expect(seen[1]).toMatchObject({ timeout: 60_000, killSignal: "SIGKILL" });
    expect(seen[2]).toMatchObject({ timeout: 60_000, killSignal: "SIGKILL" });
  });
  it("never runs two ffmpeg processes at once", async () => {
    let active = 0, peak = 0;
    const run = async () => {
      active++; peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 15));
      active--;
      return { stdout: "", stderr: "" };
    };
    const exec = execFfmpegSafe(run as never);
    await Promise.all([exec("ffmpeg", ["a"]), exec("ffmpeg", ["b"]), exec("ffprobe", ["c"])]);
    expect(peak).toBe(1);
  });
});

describe("transcription skip", () => {
  it("skips when no provider is configured", () => {
    expect(transcriptionConfigured({})).toBe(false);
    expect(transcriptionConfigured({ OPENAI_API_KEY: "k" })).toBe(true);
    expect(transcriptionConfigured({ AI_SIDECAR_URL: "https://sidecar.example" })).toBe(true);
  });
});

describe("keep-alive", () => {
  it("is a no-op for localhost/missing base URL", () => {
    expect(typeof startKeepAlive(undefined)).toBe("function");
    expect(typeof startKeepAlive("http://localhost:8080")).toBe("function");
  });
});

describe("per-version completion", () => {
  it("persists TikTok before Reels renders; Reels failure keeps TikTok", async () => {
    const persisted: string[] = [];
    const order: string[] = [];
    await expect(runVersionsSequential(
      ["tiktok", "reels"],
      async (v) => { order.push(`render:${v}`); if (v === "reels") throw new Error("EDIT_BUDGET_EXCEEDED"); return v; },
      async (r) => { persisted.push(r); order.push(`persist:${r}`); },
    )).rejects.toThrow("EDIT_BUDGET_EXCEEDED");
    expect(persisted).toEqual(["tiktok"]);
    expect(order).toEqual(["render:tiktok", "persist:tiktok", "render:reels"]);
  });
});

describe("normalize skip", () => {
  it("skips H.264 sources, normalizes exotic codecs", () => {
    expect(normalizeSkippable({ codec: "h264", width: 1080, height: 1920 })).toBe(true);
    expect(normalizeSkippable({ codec: "h264", width: 720, height: 1280 })).toBe(true);
    expect(normalizeSkippable({ codec: "hevc", width: 1080, height: 1920 })).toBe(false);
    expect(normalizeSkippable({ codec: "", width: 0, height: 0 })).toBe(false);
  });
});
