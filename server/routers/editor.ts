import { requireFeature, consumeEdit } from "../billing";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure, router } from "../_core/trpc";
import { generateViralClip, computeViralityScore, loadBrand, generateBrandContent, renderManualEdit, sourceInfo } from "../editor";
import { DEFAULT_VIDEO_STYLE, MAX_SHOT_SEC, MIN_SHOT_SEC, VIDEO_FONTS, type ManualShot, type VideoStyle } from "@shared/videoStyle";
import { createVideoDraft, deleteVideoDraft, getVideoDraft, updateVideoDraft } from "../db";
import { storageDelete } from "../storage";
import { notifyUser, friendlyProcessingError } from "../notify";
import { parseParts, splitIntoParts } from "../parts";
import { invokeLLM } from "../_core/llm";
import { loadIntel, playbookPicker } from "../brandIntel";
import { formatHashtags } from "@shared/hashtags";
import { VERSION_PLATFORMS, type PlatformVersion } from "../ctaPlacement";
import { gradeFor, enhanceCopy, weakReasons } from "../viralityGrade";
import { loadPersonalLayer } from "../personalLayer";
import { EDIT_BUDGET_MS, EDIT_TIMEOUT_ERROR, beginRunMeta, failedTimeoutMeta, freshRunMeta, resumeVerdict, stageLabel, stageMeta, startKeepAlive } from "../editGuard";
import { ENV } from "../_core/env";
import { summarizePersonal } from "../editor";

/**
 * Video editing flow (upload -> AUTO-EDIT (async) -> score -> approve/edit/reject -> post).
 *
 * Rendering runs in the BACKGROUND: `startEdit` returns a draftId immediately
 * (so the request never hits the ~60s ingress timeout on real footage) and the
 * client polls `getStatus` until the render is ready. Status lives on the draft
 * row (status = generating | pending_review | failed; meta.processing/error).
 */

type Meta = Record<string, unknown>;
function parseMeta(draft: { generationMetadata?: unknown }): Meta {
  const m = draft.generationMetadata;
  if (typeof m === "string") { try { return JSON.parse(m); } catch { return {}; } }
  return (m as Meta) ?? {};
}

// Processing time limits by source type. Exceeding => Processing Failed (no retry).
const PROCESSING_LIMITS_MS: Record<string, number> = {
  upload: EDIT_BUDGET_MS,     // 20-min wall-clock budget per run (free-tier hang guard)
  livestream: EDIT_BUDGET_MS,
  security: EDIT_BUDGET_MS,
};

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  if (!isFinite(ms)) return p;
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error("PROCESSING_TIMEOUT")), ms); });
  try { return await Promise.race([p, timeout]); } finally { clearTimeout(timer!); }
}

type EditParams = { mediaKeys: string[]; context?: string; captionText?: string; trimStart?: number; trimEnd?: number; feedback?: string; content?: { hook: string; lines: string[]; caption: string; hashtags: string[]; business?: string }; variant?: number; avoidShots?: { clip: number; start: number }[] };

/** Turn a fresh draft into the TikTok half of a TikTok + Reels/Facebook pair (one edit = both versions). */
export async function pairUp(draftId: number, userId: number): Promise<number> {
  const d = await getVideoDraft(draftId, userId);
  if (!d) throw new Error("Draft not found");
  if (d.pairDraftId) return d.pairDraftId;
  const meta = parseMeta(d);
  const reelsId = await createVideoDraft({
    userId, title: d.title, status: "generating", targetPlatforms: VERSION_PLATFORMS.reels, platformVersion: "reels", pairDraftId: draftId,
    generationMetadata: { ...meta, pairPending: false },
  });
  await updateVideoDraft(draftId, userId, { platformVersion: "tiktok", pairDraftId: reelsId, targetPlatforms: VERSION_PLATFORMS.tiktok, generationMetadata: { ...meta, pairPending: true } });
  return reelsId;
}

/** Live Capture: compiled event segments -> TikTok + Reels pair -> review queue (+ push when ready). */
export async function startLiveEdit(userId: number, mediaKeys: string[], title: string, liveSessionId: number): Promise<number> {
  const draftId = await createVideoDraft({
    userId, title, status: "generating", targetPlatforms: ["tiktok", "instagram"],
    generationMetadata: freshRunMeta({ type: "viral_clip", mediaKeys, liveSessionId }),
  });
  await pairUp(draftId, userId);
  void processDraft(draftId, userId, { mediaKeys, both: true }, PROCESSING_LIMITS_MS.livestream);
  return draftId;
}

/**
 * Runs the (potentially minutes-long) ffmpeg pipeline off the request path.
 * `both`: TikTok renders first and is persisted pending_review the moment it
 * finishes; Reels follows. A finished version is never held hostage by the
 * second render, an OOM, or the budget abort.
 */
async function processDraft(draftId: number, userId: number, params: EditParams & { both?: boolean }, limitMs: number): Promise<void> {
  const { both, ...edit } = params;
  const lead = await getVideoDraft(draftId, userId).catch(() => undefined);
  const targets: { id: number; version: PlatformVersion }[] = [{ id: draftId, version: (lead?.platformVersion as PlatformVersion) || "tiktok" }];
  if (both && lead?.pairDraftId) targets.push({ id: lead.pairDraftId, version: "reels" });
  if (edit.context === undefined && lead) edit.context = (parseMeta(lead).context as string) || undefined;
  const { aiMeter } = await import("../_core/llm");
  const m0 = { ...aiMeter };
  const completed = new Set<number>();
  const stopKeepAlive = startKeepAlive(ENV.appBaseUrl);
  // Persist attempts+startedAt before any heavy work, so an OOM/restart
  // resume can see how many runs this edit already burned.
  for (const tg of targets) {
    const d = await getVideoDraft(tg.id, userId).catch(() => null);
    if (d && d.status === "generating") {
      await updateVideoDraft(tg.id, userId, { generationMetadata: beginRunMeta(parseMeta(d)) }).catch(() => {});
    }
  }
  const heartbeat = async (stage: string) => {
    for (const tg of targets) {
      if (completed.has(tg.id)) continue;
      const d = await getVideoDraft(tg.id, userId).catch(() => null);
      if (d && d.status === "generating") {
        await updateVideoDraft(tg.id, userId, { generationMetadata: stageMeta(parseMeta(d), stage) }).catch(() => {});
      }
    }
  };
  let personal: Awaited<ReturnType<typeof loadPersonalLayer>> | null = null;
  const persistResult = async (result: Awaited<ReturnType<typeof generateViralClip>>[number]) => {
    const tg = targets.find((x) => x.version === result.version) ?? targets[completed.size];
    if (!tg) return;
    const draft = await getVideoDraft(tg.id, userId);
    if (!draft) return; // deleted while rendering
    const meta = parseMeta(draft);
    await updateVideoDraft(tg.id, userId, {
      status: "pending_review",
      script: result.lines.join("\n"),
      caption: result.caption,
      hashtags: formatHashtags(result.hashtags),
      hookLine: result.hookText,
      thumbnailUrl: result.url,
      ...(draft.platformVersion ? { targetPlatforms: VERSION_PLATFORMS[result.version] } : {}),
      generationMetadata: {
        ...meta,
        type: "viral_clip",
        mediaKeys: edit.mediaKeys,
        videoUrl: result.url,
        videoKey: result.key,
        version: result.version,
        durationSec: result.durationSec,
        trimStart: result.trimStart,
        trimEnd: result.trimEnd,
        captionText: result.captionText,
        lines: result.lines,
        transcript: result.transcript,
        visual: result.visual || meta.visual,
        editChoices: result.editChoices,
        hookText: result.hookText,
        caption: result.caption,
        hashtags: result.hashtags,
        score: result.score,
        breakdown: result.breakdown,
        activeRatio: result.activeRatio, personalLayer: (result as any).personalLayer ?? summarizePersonal(personal),
        sceneDensity: result.sceneDensity,
        processing: false,
        pairPending: false,
        stage: "ready",
        stageAt: Date.now(),
        error: null,
      },
    });
    completed.add(tg.id);
    if (meta.videoKey && meta.videoKey !== result.key) await storageDelete(meta.videoKey as string).catch(() => {});
  };
  try {
    // Brand/intel/personal loads are INSIDE the timed budget: a hung DB read
    // can no longer park the edit forever before the pipeline even starts.
    await withTimeout((async () => {
      const brand = await loadBrand(userId);
      const playbookFor = playbookPicker(await loadIntel(userId));
      personal = await loadPersonalLayer(userId, `${edit.context ?? ""} ${lead?.title ?? ""}`).catch(() => null);
      await generateViralClip({
        ...edit, brand, playbookFor, userId, personal,
        versions: targets.map((x) => x.version),
        onStage: heartbeat,
        onVersion: persistResult,
        deadlineAt: Date.now() + limitMs,
      });
    })(), limitMs);
    console.log(`[ai] edit ${draftId}: ${aiMeter.calls - m0.calls} AI calls, ~${aiMeter.inTok - m0.inTok} input / ~${aiMeter.outTok - m0.outTok} output tokens`);
    void import("../storageSweep").then((m) => m.sweepStorage());
    void notifyUser(userId, {
      kind: "ready", title: "Ready for review",
      body: lead && parseMeta(lead).liveSessionId ? `Your live capture "${lead.title}" is edited and waiting in your Review Queue.` : targets.length > 1 ? `"${lead?.title ?? "Your video"}" is ready: TikTok and Reels versions.` : "Your POST is ready for review.",
      url: `/review/${draftId}`, tag: `clip-${draftId}`,
    });
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    const timedOut = raw === "PROCESSING_TIMEOUT" || raw === "EDIT_BUDGET_EXCEEDED";
    const friendly = timedOut ? EDIT_TIMEOUT_ERROR : friendlyProcessingError(raw);
    console.error(`[editor] processDraft ${draftId} failed:`, raw);
    // Only unfinished versions fail. A version already pending_review stays.
    for (const tg of targets) {
      if (completed.has(tg.id)) continue;
      const draft = await getVideoDraft(tg.id, userId).catch(() => null);
      if (!draft || draft.status !== "generating") continue;
      const meta = parseMeta(draft);
      await updateVideoDraft(tg.id, userId, {
        status: "failed",
        generationMetadata: { ...meta, processing: false, pairPending: false, stage: "failed", stageAt: Date.now(), error: friendly, errorDetail: raw.slice(0, 500), failed: true, failedAt: Date.now() },
      }).catch(() => {});
    }
    if (completed.size === 0) {
      void notifyUser(userId, {
        kind: "processing_failed", title: "Video couldn't be finished",
        body: `${friendly} Tap to retry.`, url: `/review/${draftId}`, tag: `clip-fail-${draftId}`,
      });
    }
  } finally {
    stopKeepAlive();
  }
}

/** Returns a short warning if the feedback would likely hurt virality, else null. */
async function viralityRisk(feedback: string): Promise<string | null> {
  try {
    const res = await invokeLLM({
      messages: [
        { role: "system", content: "You judge whether a creator's edit request would clearly HURT a short-form video's virality (e.g. remove the hook, make it much longer, drop captions, slow intro). Most requests are fine. If it hurts, warning = one plain sentence of max 12 words; otherwise empty. Output ONLY JSON." },
        { role: "user", content: `Edit request: "${feedback.slice(0, 600)}"` },
      ],
      maxTokens: 80,
      response_format: { type: "json_schema", json_schema: { name: "risk", strict: true, schema: { type: "object", properties: { hurts: { type: "boolean" }, warning: { type: "string" } }, required: ["hurts", "warning"], additionalProperties: false } } },
    });
    const c = res.choices?.[0]?.message?.content;
    const out = JSON.parse(typeof c === "string" ? c : "{}") as { hurts?: boolean; warning?: string };
    return out.hurts ? (out.warning || "This change may lower your reach.").slice(0, 120) : null;
  } catch { return null; }
}

/** Server-side kickoff once a resumable upload batch has fully arrived. Context can ask for N parts. */
export async function startDraftProcessing(draftId: number, userId: number, mediaKeys: string[]) {
  const lead = await getVideoDraft(draftId, userId);
  const meta = lead ? parseMeta(lead) : {};
  const context = (meta.context as string) || undefined;
  const n = parseParts(context);
  let groups = [mediaKeys];
  if (n > 1) groups = await splitIntoParts(mediaKeys, n).catch((e) => { console.warn("[editor] part split failed:", e); return [mediaKeys]; });
  const total = groups.length;
  const partCtx = (i: number) => total > 1 ? `${context}\nThis is Part ${i + 1} of ${total}. Use only this part's footage, in story order; make the hook say "Part ${i + 1}"${i + 1 < total ? ` and end teasing Part ${i + 2}` : " and end as the finale"}.` : context;
  for (let i = 0; i < total; i++) {
    const title = total > 1 ? `${lead?.title ?? "Viral Clip"} — Part ${i + 1} of ${total}` : undefined;
    const id = i === 0 ? draftId : await createVideoDraft({
      userId, title, status: "generating", targetPlatforms: ["tiktok", "instagram"],
      generationMetadata: freshRunMeta({ type: "viral_clip", mediaKeys: groups[i], context, part: i + 1, parts: total }),
    });
    if (i === 0) await updateVideoDraft(draftId, userId, { ...(title ? { title } : {}), generationMetadata: { ...meta, mediaKeys: groups[0], ...(total > 1 ? { part: 1, parts: total } : {}) } });
    await pairUp(id, userId);
    void processDraft(id, userId, { mediaKeys: groups[i], context: partCtx(i), both: true }, PROCESSING_LIMITS_MS.upload);
  }
}

/** Boot recovery: a restart/OOM kills in-flight edits. Resume only edits
 *  inside their deadline + attempt cap; older/exhausted pairs are marked
 *  failed honestly ("tap Retry") instead of OOM-looping forever. */
export async function resumeInterruptedEdits(): Promise<number> {
  const { getDb } = await import("../db");
  const { videoDrafts } = await import("../../drizzle/schema");
  const { eq } = await import("drizzle-orm");
  const db = await getDb();
  if (!db) throw new Error("db not ready");
  const rows = await db.select().from(videoDrafts).where(eq(videoDrafts.status, "generating"));
  let n = 0;
  const handled = new Set<number>();
  for (const d of rows) {
    if (handled.has(d.id)) continue;
    const meta = parseMeta(d);
    const keys = (meta.mediaKeys as string[]) ?? [];
    if (meta.stage === "uploading" || keys.length === 0) continue;
    if (d.platformVersion === "reels" && d.pairDraftId && rows.some((x) => x.id === d.pairDraftId && parseMeta(x).pairPending)) continue;
    if (resumeVerdict(meta) === "fail") {
      // Fail BOTH halves of the pair; media stays in durable storage for Retry.
      const ids = [d.id, ...(d.pairDraftId ? [d.pairDraftId] : [])];
      for (const id of ids) {
        handled.add(id);
        const row = rows.find((x) => x.id === id) ?? (await getVideoDraft(id, d.userId).catch(() => null));
        if (row && row.status === "generating") {
          await updateVideoDraft(id, d.userId, { status: "failed", generationMetadata: failedTimeoutMeta(parseMeta(row)) }).catch(() => {});
        }
      }
      console.log(`[editor] edit ${d.id} exceeded deadline/attempts — marked failed for Retry`);
      continue;
    }
    handled.add(d.id);
    if (d.pairDraftId) handled.add(d.pairDraftId);
    void processDraft(d.id, d.userId, { mediaKeys: keys, feedback: (meta.lastFeedback as string) || undefined, both: meta.pairPending === true }, PROCESSING_LIMITS_MS.upload);
    n++;
  }
  return n;
}

/** The other platform version still needs the shared source footage? */
async function siblingNeedsSources(userId: number, draftId: number): Promise<boolean> {
  const d = await getVideoDraft(draftId, userId);
  if (!d?.pairDraftId) return false;
  const sib = await getVideoDraft(d.pairDraftId, userId);
  return !!sib && !parseMeta(sib).cleanedUp;
}

async function deleteDraftAndFiles(userId: number, draftId: number, meta: Record<string, unknown>) {
  const draft = await getVideoDraft(draftId, userId);
  const keepSources = await siblingNeedsSources(userId, draftId);
  const keys = [meta.videoKey as string | undefined, ...(keepSources ? [] : ((meta.mediaKeys as string[]) ?? []))].filter(Boolean) as string[];
  for (const k of keys) await storageDelete(k).catch(() => {});
  await deleteVideoDraft(draftId, userId);
  if (draft?.pairDraftId) await updateVideoDraft(draft.pairDraftId, userId, { pairDraftId: null }).catch(() => {});
}

const band = (score: number) => (score >= 80 ? "top" : score >= 60 ? "mid" : "low") as "top" | "mid" | "low";

/** Short, human feedback on an edit's score (never generic praise). */
async function gradeMessage(score: number, b: "top" | "mid" | "low", breakdown: Record<string, number>, hook: string, script: string): Promise<string> {
  const ask = b === "top"
    ? "Write ONE genuinely encouraging sentence (max 22 words) that names what specifically makes this edit strong. Never say 'good job' or 'great job'."
    : b === "mid"
      ? "Write ONE motivating sentence (max 24 words): what's working, plus the single change that would push it higher."
      : "In ONE or TWO plain sentences (max 35 words), explain the specific risk to reach. No jargon, no scolding.";
  try {
    const res = await invokeLLM({
      messages: [
        { role: "system", content: "You are POST, a warm, sharp short-form video coach. Output plain text only." },
        { role: "user", content: `Virality score ${score}/100. Breakdown: ${JSON.stringify(breakdown)}. Hook: "${hook}". On-screen script: "${script.slice(0, 300)}". ${ask}` },
      ],
      maxTokens: 90,
    });
    const c = res.choices?.[0]?.message?.content;
    return (typeof c === "string" ? c : "").trim().replace(/^"|"$/g, "");
  } catch {
    return b === "top" ? "That hook lands fast and the pacing keeps eyes on screen — this one is ready." : b === "mid" ? "Solid base — a sharper first line would push this into top territory." : "The opening may not stop the scroll, so fewer people will see it.";
  }
}

const editInput = z.object({ draftId: z.number(), hook: z.string().max(120), script: z.string().max(1500), caption: z.string().max(2200), hashtags: z.string().max(600) });

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const layer = z.object({ font: z.enum(VIDEO_FONTS.map((f) => f.id) as [string, ...string[]]), color: hex, box: z.boolean(), x: z.number().min(0).max(1), y: z.number().min(0.03).max(0.97) });
const videoEditInput = z.object({
  shots: z.array(z.object({ src: z.number().int().min(0), start: z.number().min(0), dur: z.number().min(MIN_SHOT_SEC).max(MAX_SHOT_SEC) })).min(1).max(30),
  style: z.object({ hook: layer, lines: layer }),
});

/** Current cut as an editable shot list in SOURCE time (falls back to the auto plan for older drafts). */
function currentShots(meta: Record<string, unknown>): ManualShot[] {
  const ec = (meta.editChoices ?? {}) as { shots?: { clip: number; start: number; dur?: number; src?: number; srcStart?: number }[]; avgShotSec?: number };
  return (ec.shots ?? []).map((x) => ({ src: x.src ?? x.clip, start: Number((x.srcStart ?? x.start).toFixed(2)), dur: Number((x.dur ?? ec.avgShotSec ?? 2).toFixed(2)) }));
}

/** Exact manual render in the background (only this version). */
async function processManual(draftId: number, userId: number, edit: { shots: ManualShot[]; style: VideoStyle; hook: string; lines: string[] }) {
  try {
    const draft = await getVideoDraft(draftId, userId);
    if (!draft) return;
    const meta = parseMeta(draft);
    const playbookFor = playbookPicker(await loadIntel(userId));
    const ec = (meta.editChoices ?? {}) as Record<string, unknown>;
    const r = await withTimeout(renderManualEdit({
      mediaKeys: (meta.mediaKeys as string[]) ?? [], shots: edit.shots, style: edit.style,
      version: (draft.platformVersion as PlatformVersion) || "tiktok", hook: edit.hook, lines: edit.lines, prev: ec,
      playbook: playbookFor(String(ec.business ?? "")),
    }), PROCESSING_LIMITS_MS.upload);
    const fresh = await getVideoDraft(draftId, userId);
    if (!fresh) return;
    const m = parseMeta(fresh);
    if (m.videoKey && m.videoKey !== r.key) await storageDelete(m.videoKey as string).catch(() => {});
    await updateVideoDraft(draftId, userId, {
      status: "pending_review", thumbnailUrl: r.url,
      generationMetadata: { ...m, videoUrl: r.url, videoKey: r.key, durationSec: r.durationSec, lines: edit.lines, hookText: edit.hook, editChoices: r.editChoices, processing: false, error: null },
    });
  } catch (err) {
    const msg = `Processing Failed — ${err instanceof Error ? err.message : "unknown error"}`;
    console.error(`[editor] manual render ${draftId} failed:`, msg);
    const d = await getVideoDraft(draftId, userId).catch(() => null);
    // Keep the previous render: the draft returns to review with the error noted.
    if (d) await updateVideoDraft(draftId, userId, { status: "pending_review", generationMetadata: { ...parseMeta(d), processing: false, manualError: msg } }).catch(() => {});
  }
}

export const editorRouter = router({
  /** Manual editor timeline: source clips + current shot list + text style. */
  getTimeline: protectedProcedure.input(z.object({ draftId: z.number() })).query(async ({ ctx, input }) => {
    const draft = await getVideoDraft(input.draftId, ctx.user.id);
    if (!draft) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
    const meta = parseMeta(draft);
    const sources = await sourceInfo((meta.mediaKeys as string[]) ?? []);
    const ec = (meta.editChoices ?? {}) as { style?: VideoStyle; introSec?: number };
    return {
      sources: sources.map(({ key: _k, ...s }) => s),
      shots: currentShots(meta).filter((s) => sources[s.src]?.available),
      style: ec.style ?? DEFAULT_VIDEO_STYLE,
      introSec: ec.introSec ?? 1.5,
      version: draft.platformVersion ?? null,
      editable: sources.some((s) => s.available),
    };
  }),

  /** Hand edit finished: grade it and return a band + message (the score lives only in Edit). */
  gradeEdit: protectedProcedure.input(editInput).mutation(async ({ ctx, input }) => {
    const draft = await getVideoDraft(input.draftId, ctx.user.id);
    if (!draft) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
    const { score, breakdown } = await gradeFor(parseMeta(draft), input.hook, input.script, input.caption);
    const b = band(score);
    return { score, band: b, breakdown, message: await gradeMessage(score, b, breakdown, input.hook, input.script) };
  }),

  /** "Optimize for me" on a hand edit under 80: fix its specific weaknesses, keep the best of up to 2 passes. */
  enhanceEdit: protectedProcedure.input(editInput).mutation(async ({ ctx, input }) => {
    await requireFeature(ctx.user, "edit");
    const draft = await getVideoDraft(input.draftId, ctx.user.id);
    if (!draft) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
    const meta = parseMeta(draft);
    const g0 = await gradeFor(meta, input.hook, input.script, input.caption);
    const brand = await loadBrand(ctx.user.id);
    const issues = await weakReasons(meta, g0.breakdown, input.hook, input.script, input.caption);
    let better = await enhanceCopy(brand, meta, input, issues);
    let g = await gradeFor(meta, better.hook, better.script, better.caption);
    if (g.score < 80) {
      const again = await enhanceCopy(brand, meta, better, issues);
      const g2 = await gradeFor(meta, again.hook, again.script, again.caption);
      if (g2.score > g.score) { better = again; g = g2; }
    }
    const b = band(g.score);
    return { ...better, score: g.score, band: b, breakdown: g.breakdown, message: await gradeMessage(g.score, b, g.breakdown, better.hook, better.script) };
  }),

  /** Save the edit. If on-screen text changed, re-render the video with it (async; poll getStatus). */
  applyEdit: protectedProcedure.input(editInput.extend({ video: videoEditInput.optional() })).mutation(async ({ ctx, input }) => {
      await requireFeature(ctx.user, "edit");
    const draft = await getVideoDraft(input.draftId, ctx.user.id);
    if (!draft) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
    const meta = parseMeta(draft);
    const lines = input.script.split("\n").map((l) => l.trim()).filter(Boolean);
    const tags = formatHashtags(input.hashtags).split(" ").map((h) => h.replace("#", "")).filter(Boolean);
    const textChanged = input.hook.trim() !== (draft.hookLine ?? "").trim() || lines.join("\n") !== ((meta.lines as string[]) ?? []).join("\n");
    const mediaKeys = (meta.mediaKeys as string[]) ?? [];
    await updateVideoDraft(input.draftId, ctx.user.id, {
      hookLine: input.hook, script: lines.join("\n"), caption: input.caption, hashtags: formatHashtags(input.hashtags),
    });
    // Video edits (or text on a cut we can reproduce) -> exact manual render of THIS version only.
    const shots = input.video?.shots ?? (textChanged ? currentShots(meta) : []);
    if ((input.video || textChanged) && mediaKeys.length && shots.length) {
      const sources = await sourceInfo(mediaKeys);
      const clean = shots.filter((sh) => sources[sh.src]?.available).map((sh) => {
        const d = sources[sh.src].isImage ? MAX_SHOT_SEC : sources[sh.src].duration;
        const start = Math.min(sh.start, Math.max(0, d - MIN_SHOT_SEC));
        return { src: sh.src, start, dur: Math.max(MIN_SHOT_SEC, Math.min(sh.dur, d - start)) };
      });
      if (!clean.length) throw new TRPCError({ code: "BAD_REQUEST", message: "The original footage for this edit is no longer available." });
      const style = (input.video?.style ?? (meta.editChoices as { style?: VideoStyle } | undefined)?.style ?? undefined) as VideoStyle | undefined;
      await updateVideoDraft(input.draftId, ctx.user.id, { status: "generating", generationMetadata: { ...freshRunMeta(meta), manualError: null } });
      void processManual(input.draftId, ctx.user.id, { shots: clean, style: style ?? DEFAULT_VIDEO_STYLE, hook: input.hook, lines });
      return { rerendering: true };
    }
    if (textChanged && mediaKeys.length) {
      const business = (meta.editChoices as { business?: string } | undefined)?.business;
      void processDraft(input.draftId, ctx.user.id, { mediaKeys, content: { hook: input.hook, lines, caption: input.caption, hashtags: tags, business } }, PROCESSING_LIMITS_MS.upload);
      return { rerendering: true };
    }
    return { rerendering: false };
  }),

  /**
   * Kick off an edit in the background. Returns immediately with a draftId.
   *  - New clip: pass mediaKeys (+ optional title).
   *  - Manual re-edit: pass draftId + trimStart/trimEnd/captionText.
   *  - Reject/regenerate: pass draftId + regenerate:true (fresh auto window).
   */
  startEdit: protectedProcedure
    .input(z.object({
      mediaKeys: z.array(z.string().min(1)).max(10).optional(),
      title: z.string().max(200).optional(),
      draftId: z.number().optional(),
      captionText: z.string().max(2000).optional(),
      trimStart: z.number().min(0).optional(),
      trimEnd: z.number().min(0).optional(),
      regenerate: z.boolean().optional(),
      feedback: z.string().max(1000).optional(),
      sourceKind: z.enum(["upload", "livestream", "security"]).default("upload"),
    }))
    .mutation(async ({ ctx, input }) => {
      if (input.draftId) await requireFeature(ctx.user, "edit"); else await consumeEdit(ctx.user);
      let draftId = input.draftId;
      let mediaKeys = input.mediaKeys ?? [];

      if (draftId) {
        const draft = await getVideoDraft(draftId, ctx.user.id);
        if (!draft) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
        const meta = parseMeta(draft);
        if (mediaKeys.length === 0) mediaKeys = (meta.mediaKeys as string[]) ?? [];
        if (mediaKeys.length === 0) throw new TRPCError({ code: "BAD_REQUEST", message: "Original media is no longer available" });
        await updateVideoDraft(draftId, ctx.user.id, {
          status: "generating",
          generationMetadata: freshRunMeta({ ...meta, ...(input.feedback ? { lastFeedback: input.feedback } : {}) }),
        });
      } else {
        if (mediaKeys.length === 0) throw new TRPCError({ code: "BAD_REQUEST", message: "Select at least one photo or video" });
        draftId = await createVideoDraft({
          userId: ctx.user.id,
          title: input.title ?? "Viral Clip",
          status: "generating",
          targetPlatforms: ["tiktok", "instagram"],
          generationMetadata: freshRunMeta({ type: "viral_clip", mediaKeys }),
        });
        await pairUp(draftId, ctx.user.id);
      }

      const params = input.regenerate
        ? { mediaKeys, feedback: input.feedback }
        : { mediaKeys, captionText: input.captionText, trimStart: input.trimStart, trimEnd: input.trimEnd };
      const limitMs = PROCESSING_LIMITS_MS[input.sourceKind] ?? PROCESSING_LIMITS_MS.upload;
      // Fire-and-forget — do NOT await; the client polls getStatus. Never auto-retry.
      void processDraft(draftId, ctx.user.id, { ...params, both: !input.draftId }, limitMs);
      return { draftId };
    }),

  /**
   * Review Queue reject: one feedback line -> silent re-edit back to pending_review.
   * Empty feedback defaults to "optimize". If feedback would hurt virality and the
   * user hasn't chosen yet, return a single short warning instead.
   */
  rejectWithFeedback: protectedProcedure
    .input(z.object({ draftId: z.number(), feedback: z.string().max(1000).default(""), mode: z.enum(["check", "anyway", "optimize"]).default("check") }))
    .mutation(async ({ ctx, input }) => {
      await requireFeature(ctx.user, "edit");
      const draft = await getVideoDraft(input.draftId, ctx.user.id);
      if (!draft) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
      const meta = parseMeta(draft);
      const mediaKeys = (meta.mediaKeys as string[]) ?? [];
      if (mediaKeys.length === 0) throw new TRPCError({ code: "BAD_REQUEST", message: "Original footage is no longer available for this draft." });
      const fb = input.feedback.trim();
      const mode = fb ? input.mode : "optimize";
      // Third strike: clear it and send the creator back with fresh footage ideas.
      const rejectCount = Number(meta.rejectCount ?? 0) + 1;
      if (rejectCount >= 3) {
        await deleteDraftAndFiles(ctx.user.id, draft.id, meta);
        return { needsConfirm: false as const, deleted: true as const, draftId: input.draftId };
      }
      if (mode === "check") {
        const warning = await viralityRisk(fb);
        if (warning) return { needsConfirm: true as const, warning };
      }
      const feedback = mode === "optimize"
        ? (fb ? `Keep the creator's intent ("${fb}") but adjust it so the clip performs as well as possible.` : "Make this clip more viral: stronger scroll-stopping hook, punchier caption.")
        : fb;
      await updateVideoDraft(input.draftId, ctx.user.id, {
        status: "generating",
        rejectionReason: fb || "Optimize my way",
        generationMetadata: freshRunMeta({ ...meta, lastFeedback: feedback, rejectCount }),
      });
      const prev = meta.editChoices as { shots?: { clip: number; start: number }[] } | undefined;
      const different = `${feedback}\nThe previous version's hook was "${draft.hookLine ?? ""}" and its on-screen lines were "${((meta.lines as string[]) ?? []).join(" / ")}". Write a clearly DIFFERENT hook, lines and caption.`;
      void processDraft(input.draftId, ctx.user.id, { mediaKeys, feedback: different, variant: rejectCount, avoidShots: prev?.shots }, PROCESSING_LIMITS_MS.upload);
      return { needsConfirm: false as const, deleted: false as const, draftId: input.draftId, rejectCount };
    }),

  /** Retry a failed edit exactly as requested (both versions of a pair if both failed). */
  retryFailed: protectedProcedure
    .input(z.object({ draftId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      await requireFeature(ctx.user, "edit");
      const draft = await getVideoDraft(input.draftId, ctx.user.id);
      if (!draft) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
      if (draft.status !== "failed") throw new TRPCError({ code: "BAD_REQUEST", message: "This video isn't in a failed state." });
      const meta = parseMeta(draft);
      const { ensureLocalFile } = await import("../storage");
      const keys = (meta.mediaKeys as string[]) ?? [];
      const restored = await Promise.all(keys.map((k) => ensureLocalFile(k)));
      const mediaKeys = keys.filter((_, i) => !!restored[i]);
      if (mediaKeys.length === 0) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The original video is no longer on our servers. Please upload it again." });
      const sib = draft.pairDraftId ? await getVideoDraft(draft.pairDraftId, ctx.user.id) : undefined;
      const both = sib?.status === "failed";
      // The TikTok version leads a pair render.
      const leadId = both && draft.platformVersion === "reels" && sib ? sib.id : draft.id;
      const reset = async (id: number) => {
        const d = await getVideoDraft(id, ctx.user.id);
        if (d) await updateVideoDraft(id, ctx.user.id, { status: "generating", generationMetadata: { ...freshRunMeta(parseMeta(d)), pairPending: both && id === leadId } });
      };
      await reset(draft.id);
      if (both && sib) await reset(sib.id);
      void processDraft(leadId, ctx.user.id, { mediaKeys, feedback: (meta.lastFeedback as string) || undefined, both }, PROCESSING_LIMITS_MS.upload);
      return { draftId: leadId };
    }),

  /** Poll an edit's progress. */
  getStatus: protectedProcedure
    .input(z.object({ draftId: z.number() }))
    .query(async ({ ctx, input }) => {
      const draft = await getVideoDraft(input.draftId, ctx.user.id);
      if (!draft) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
      const meta = parseMeta(draft);
      const ready = draft.status === "pending_review" && !!meta.videoUrl;
      return {
        status: draft.status,
        processing: meta.processing === true,
        stage: (meta.stage as string) ?? null,
        stageLabel: stageLabel(meta.stage),
        stageAt: (meta.stageAt as number) ?? null,
        attempts: Number(meta.attempts ?? 0),
        error: (meta.error as string) ?? null,
        ready,
        clip: ready ? {
          draftId: draft.id,
          version: draft.platformVersion ?? null,
          pairDraftId: draft.pairDraftId ?? null,
          url: meta.videoUrl as string,
          durationSec: (meta.durationSec as number) ?? 0,
          trimStart: (meta.trimStart as number) ?? 0,
          trimEnd: (meta.trimEnd as number) ?? 0,
          captionText: (meta.captionText as string) ?? "",
          hookText: (meta.hookText as string) ?? "",
          caption: (meta.caption as string) ?? "",
          hashtags: (meta.hashtags as string[]) ?? [],
          activeRatio: (meta.activeRatio as number) ?? 0.6,
          sceneDensity: (meta.sceneDensity as number) ?? 0.1,
          score: (meta.score as number) ?? 0,
          breakdown: (meta.breakdown as Record<string, number>) ?? {},
        } : null,
      };
    }),

  /** Live score recompute for Edit Mode (no re-render). */
  liveScore: protectedProcedure
    .input(z.object({
      trimStart: z.number().min(0),
      trimEnd: z.number().min(0),
      captionText: z.string().max(2000).default(""),
      activeRatio: z.number().min(0).max(1).default(0.6),
      sceneDensity: z.number().min(0).default(0.1),
    }))
    .query(({ input }) => computeViralityScore({
      start: input.trimStart, end: input.trimEnd, activeRatio: input.activeRatio, sceneDensity: input.sceneDensity, captionText: input.captionText,
    })),

  /**
   * After posting: save-to-device happens client-side, then we delete every
   * temporary file from the server — no permanent storage, ever.
   */
  cleanup: protectedProcedure
    .input(z.object({ draftId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const draft = await getVideoDraft(input.draftId, ctx.user.id);
      if (!draft) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
      const meta = parseMeta(draft);
      const keys: string[] = [];
      if (meta.videoKey) keys.push(meta.videoKey as string);
      const keepSources = await siblingNeedsSources(ctx.user.id, input.draftId);
      if (!keepSources) for (const k of ((meta.mediaKeys as string[]) ?? [])) keys.push(k);
      await Promise.all(keys.map((k) => storageDelete(k).catch(() => {})));
      await updateVideoDraft(input.draftId, ctx.user.id, {
        status: "posted",
        thumbnailUrl: null,
        generationMetadata: { ...meta, videoUrl: null, videoKey: null, mediaKeys: keepSources ? meta.mediaKeys : [], cleanedUp: true },
      });
      return { success: true, deleted: keys.length };
    }),
});
