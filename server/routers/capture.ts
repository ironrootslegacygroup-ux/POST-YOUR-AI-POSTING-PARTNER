import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { protectedProcedure, router } from "../_core/trpc";
import { getDb } from "../db";
import { captureSessions, captureSources } from "../../drizzle/schema";
import { requireFeature } from "../billing";
import {
  buildOriginal, finishSession, isIngesting, openSession, parseData, probeStream, purgeSession, resumeSource,
  startUrlIngest, stopUrlIngest, validateStreamUrl,
} from "../live";

const TYPES = ["gopro", "glasses", "ip_camera", "livestream", "security", "phone_camera", "webcam", "other"] as const;
const live = protectedProcedure.use(async ({ ctx, next }) => { await requireFeature(ctx.user, "live"); return next(); });

async function db() { const d = await getDb(); if (!d) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "DB unavailable" }); return d; }
async function ownSource(userId: number, id: number) {
  const s = (await (await db()).select().from(captureSources).where(and(eq(captureSources.id, id), eq(captureSources.userId, userId))).limit(1))[0];
  if (!s) throw new TRPCError({ code: "NOT_FOUND", message: "Source not found" });
  return s;
}
async function ownSession(userId: number, id: number) {
  const s = (await (await db()).select().from(captureSessions).where(and(eq(captureSessions.id, id), eq(captureSessions.userId, userId))).limit(1))[0];
  if (!s) throw new TRPCError({ code: "NOT_FOUND", message: "Session not found" });
  return s;
}
const bad = (e: unknown) => new TRPCError({ code: "BAD_REQUEST", message: e instanceof Error ? e.message : String(e) });

export const captureRouter = router({
  /** Device connection area + live status of every source. */
  listSources: live.query(async ({ ctx }) => {
    const d = await db();
    const sources = await d.select().from(captureSources).where(eq(captureSources.userId, ctx.user.id)).orderBy(desc(captureSources.createdAt));
    const sessions = sources.length ? await d.select().from(captureSessions).where(inArray(captureSessions.sourceId, sources.map((s) => s.id))).orderBy(desc(captureSessions.id)) : [];
    return sources.map((src) => {
      const s = sessions.find((x) => x.sourceId === src.id && ["recording", "stopped", "awaiting_save", "editing"].includes(x.status)) ?? sessions.find((x) => x.sourceId === src.id);
      const data = s ? parseData(s) : null;
      return {
        ...src, streamUrl: src.streamUrl ? src.streamUrl.replace(/\/\/[^@/]+@/, "//•••@") : null,
        session: s ? {
          id: s.id, status: s.status, mode: s.mode, startedAt: s.startedAt, endedAt: s.endedAt, segments: s.segmentCount,
          events: (data!.events ?? []).length, recorded: Math.round((data!.segs ?? []).reduce((a, x) => a + x.dur, 0)) || s.segmentCount * 10,
          compiled: data!.compiled, drafts: data!.drafts, parts: data!.parts, ingesting: isIngesting(s.id), error: s.error,
          recentEvents: (data!.events ?? []).slice(-8).map((e) => ({ n: e.n, score: e.score, at: e.at })),
        } : null,
      };
    });
  }),

  /** Connected Devices: unlimited cameras, glasses, phones and stream URLs. */
  addSource: live.input(z.object({
    label: z.string().min(1).max(80), sourceType: z.enum(TYPES), connection: z.enum(["url", "device", "upload"]),
    streamUrl: z.string().max(1000).optional(),
  })).mutation(async ({ ctx, input }) => {
    let streamUrl: string | null = null, info: string | undefined;
    if (input.connection === "url") {
      try { streamUrl = await validateStreamUrl(input.streamUrl ?? ""); } catch (e) { throw bad(e); }
      const p = await probeStream(streamUrl);
      if (!p.ok) throw bad(p.error);
      info = p.info;
    }
    const d = await db();
    const r = await d.insert(captureSources).values({ userId: ctx.user.id, label: input.label, sourceType: input.sourceType, connection: input.connection, mode: "session", streamUrl, status: "connected" }).returning({ insertId: captureSources.id });
    return { id: (r as unknown as [{ insertId: number }])[0].insertId, info };
  }),

  testSource: live.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
    const src = await ownSource(ctx.user.id, input.id);
    if (src.connection === "upload") return { ok: true, info: "Upload the recording when you're done" };
    if (src.connection !== "url" || !src.streamUrl) return { ok: true, info: "This device's camera" };
    return probeStream(src.streamUrl);
  }),

  /** Pause / resume an always-on feed. */
  setMonitoring: live.input(z.object({ id: z.number(), on: z.boolean() })).mutation(async ({ ctx, input }) => {
    const src = await ownSource(ctx.user.id, input.id);
    if (src.mode !== "continuous") throw bad("Only continuous feeds can be paused.");
    const d = await db();
    if (!input.on) {
      const s = (await d.select().from(captureSessions).where(and(eq(captureSessions.sourceId, src.id), eq(captureSessions.status, "recording"))).limit(1))[0];
      await d.update(captureSources).set({ status: "paused" }).where(eq(captureSources.id, src.id));
      if (s) await stopUrlIngest(s.id);
    } else {
      await d.update(captureSources).set({ status: "monitoring", lastError: null }).where(eq(captureSources.id, src.id));
      if (src.connection === "url") await resumeSource(src.id);
    }
    return { success: true };
  }),

  removeSource: live.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
    const src = await ownSource(ctx.user.id, input.id);
    const d = await db();
    const open = await d.select().from(captureSessions).where(and(eq(captureSessions.sourceId, src.id), inArray(captureSessions.status, ["recording", "stopped", "awaiting_save"])));
    for (const s of open) await purgeSession(s.id);
    await d.delete(captureSources).where(eq(captureSources.id, src.id));
    return { success: true };
  }),

  /** Guided (session: Start/Stop) or Passive (continuous: always watching) capture on a chosen device. */
  startSession: live.input(z.object({ sourceId: z.number(), mode: z.enum(["session", "continuous"]).optional() })).mutation(async ({ ctx, input }) => {
    let src = await ownSource(ctx.user.id, input.sourceId);
    if (src.connection === "upload") throw bad("This device uploads its recording afterwards. Use Generate Viral Clip to upload it.");
    const d = await db();
    const existing = (await d.select().from(captureSessions).where(and(eq(captureSessions.sourceId, src.id), eq(captureSessions.status, "recording"))).limit(1))[0];
    if (existing && input.mode && existing.mode !== input.mode) throw bad(`${src.label} is already busy with a ${existing.mode === "session" ? "guided" : "passive"} capture. Stop it first.`);
    if (!existing && input.mode && input.mode !== src.mode) {
      await d.update(captureSources).set({ mode: input.mode }).where(eq(captureSources.id, src.id));
      src = { ...src, mode: input.mode };
    }
    const s = existing ?? await openSession(src);
    await d.update(captureSources).set({ status: src.mode === "continuous" ? "monitoring" : "recording", lastError: null }).where(eq(captureSources.id, src.id));
    if (src.connection === "url") await startUrlIngest(s, src);
    return { sessionId: s.id, nextSegment: parseData(s).lastSeg + 1 };
  }),

  /** Stop Capture: stop recording; the client then asks "Save original and edit" or "Continue recording". */
  stopSession: live.input(z.object({ sessionId: z.number() })).mutation(async ({ ctx, input }) => {
    const s = await ownSession(ctx.user.id, input.sessionId);
    await stopUrlIngest(s.id);
    const d = await db();
    if (s.mode === "continuous") {
      // Feeds keep no raw footage: compile what's strong enough, drop the rest.
      const data = parseData((await ownSession(ctx.user.id, s.id)));
      await d.update(captureSessions).set({ status: "stopped" }).where(eq(captureSessions.id, s.id));
      await d.update(captureSources).set({ status: "paused" }).where(eq(captureSources.id, s.sourceId));
      if (data.events.length >= 3) await finishSession(s.id); else await purgeSession(s.id);
      return { recordedSec: 0, events: data.events.length };
    }
    await d.update(captureSessions).set({ status: "stopped" }).where(eq(captureSessions.id, s.id));
    await d.update(captureSources).set({ status: "connected" }).where(eq(captureSources.id, s.sourceId));
    const data = parseData((await ownSession(ctx.user.id, s.id)));
    return { recordedSec: Math.round(data.segs.reduce((a, x) => a + x.dur, 0)), events: data.events.length };
  }),

  continueSession: live.input(z.object({ sessionId: z.number() })).mutation(async ({ ctx, input }) => {
    const s = await ownSession(ctx.user.id, input.sessionId);
    if (s.status !== "stopped") throw bad("This session can't be resumed.");
    const src = await ownSource(ctx.user.id, s.sourceId);
    const d = await db();
    await d.update(captureSessions).set({ status: "recording" }).where(eq(captureSessions.id, s.id));
    await d.update(captureSources).set({ status: "recording" }).where(eq(captureSources.id, src.id));
    if (src.connection === "url") await startUrlIngest({ ...s, status: "recording" }, src);
    return { sessionId: s.id, nextSegment: parseData(s).lastSeg + 1 };
  }),

  /** "Save original and edit" step 1: assemble the full unedited session for the phone. */
  saveOriginal: live.input(z.object({ sessionId: z.number() })).mutation(async ({ ctx, input }) => {
    const s = await ownSession(ctx.user.id, input.sessionId);
    if (s.mode !== "session") throw bad("Continuous feeds don't keep raw footage.");
    if (s.status === "awaiting_save" && s.originalKey) {
      const { publicUrlForKey } = await import("../storage");
      return { url: publicUrlForKey(s.originalKey), bytes: 0 };
    }
    if (s.status !== "stopped") throw bad("Stop the capture first.");
    try { return await buildOriginal(s.id); } catch (e) { throw bad(e); }
  }),

  /** Step 2: original is on the phone → delete it server-side, compile the moments, edit, queue. */
  confirmOriginalSaved: live.input(z.object({ sessionId: z.number() })).mutation(async ({ ctx, input }) => {
    const s = await ownSession(ctx.user.id, input.sessionId);
    if (s.status !== "awaiting_save") throw bad("Save the original first.");
    const d = await finishSession(s.id);
    return { drafts: d?.drafts ?? [], parts: d?.parts ?? 0 };
  }),

  discardSession: live.input(z.object({ sessionId: z.number() })).mutation(async ({ ctx, input }) => {
    const s = await ownSession(ctx.user.id, input.sessionId);
    await purgeSession(s.id);
    await (await db()).update(captureSources).set({ status: "connected" }).where(eq(captureSources.id, s.sourceId));
    return { success: true };
  }),
});
