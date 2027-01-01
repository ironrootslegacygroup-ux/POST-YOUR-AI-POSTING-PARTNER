import { requireFeature } from "../billing";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  createScheduledPost,
  deleteScheduledPost,
  getUserScheduledPosts,
  getUserVideoDrafts,
  getVideoDraft,
  updateScheduledPost,
  updateVideoDraft,
} from "../db";
import { protectedProcedure, router } from "../_core/trpc";
import { MAX_POSTS_PER_DAY, localDayKey } from "../scheduler";
import { countOnLocalDay, occupiedSlots, publishDueScheduled, scheduleOverflow } from "../autopublish";

/**
 * Scheduling API. All auto-assigned slots come from the real best-time
 * picker (past engagement + queue awareness, max 2/day/platform); due posts
 * publish for real via publishDueScheduled. No heartbeat/simulated path.
 */
export const schedulingRouter = router({
  listScheduled: protectedProcedure.query(async ({ ctx }) => {
    // Opening the queue wakes the due processor (Render free spin-down:
    // anything due while asleep goes out now, late but real).
    void publishDueScheduled().catch(() => {});
    const rows = await getUserScheduledPosts(ctx.user.id);
    const rank = (s: string) => (s === "pending" ? 0 : s === "processing" ? 1 : s === "failed" ? 2 : 3);
    return [...rows].sort((a, b) => rank(a.status) - rank(b.status) || +new Date(a.scheduledAt) - +new Date(b.scheduledAt));
  }),

  schedulePost: protectedProcedure
    .input(z.object({
      draftId: z.number(),
      platform: z.enum(["tiktok", "instagram", "youtube", "facebook", "twitter", "linkedin"]),
      scheduledAt: z.number(), // UTC timestamp ms
    }))
    .mutation(async ({ ctx, input }) => {
      await requireFeature(ctx.user, "schedule");
      const draft = await getVideoDraft(input.draftId, ctx.user.id);
      if (!draft) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
      if (draft.status !== "approved") throw new TRPCError({ code: "BAD_REQUEST", message: "Only approved drafts can be scheduled" });
      const scheduledDate = new Date(input.scheduledAt);
      if (scheduledDate.getTime() <= Date.now()) throw new TRPCError({ code: "BAD_REQUEST", message: "Pick a future time." });
      const occupied = await occupiedSlots(ctx.user.id, input.platform, null);
      if (countOnLocalDay(occupied, scheduledDate) >= MAX_POSTS_PER_DAY) {
        throw new TRPCError({ code: "BAD_REQUEST", message: `That day already has ${MAX_POSTS_PER_DAY} ${input.platform} posts (the daily max). Pick another day, or approve and POST will find your best slot.` });
      }
      const postId = await createScheduledPost({ userId: ctx.user.id, draftId: input.draftId, platform: input.platform, scheduledAt: scheduledDate, status: "pending" });
      await updateVideoDraft(input.draftId, ctx.user.id, { status: "scheduled" });
      return { success: true, postId };
    }),

  cancelScheduled: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const posts = await getUserScheduledPosts(ctx.user.id);
      const post = posts.find((p) => p.id === input.id);
      if (!post) throw new TRPCError({ code: "NOT_FOUND", message: "Scheduled post not found" });
      await deleteScheduledPost(input.id, ctx.user.id);
      return { success: true };
    }),

  /** Auto-assign drafts to best upcoming slots, queue-aware, 2/day/platform. */
  dripSchedule: protectedProcedure
    .input(z.object({
      items: z.array(z.object({
        draftId: z.number(),
        platform: z.enum(["tiktok", "instagram", "youtube", "facebook", "twitter", "linkedin"]),
      })).min(1).max(50),
      startFromNow: z.boolean().default(true),
    }))
    .mutation(async ({ ctx, input }) => {
      await requireFeature(ctx.user, "schedule");
      const results: { draftId: number; platform: string; scheduledAt: number; postId: number; slotReason: string }[] = [];
      const batchOccupied: Record<string, Date[]> = {};
      for (const item of input.items) {
        const draft = await getVideoDraft(item.draftId, ctx.user.id);
        if (!draft || draft.status !== "approved") continue;
        const before = await getUserScheduledPosts(ctx.user.id);
        const outcome = await scheduleOverflow(ctx.user, item.draftId, { platform: item.platform }, batchOccupied[item.platform] ?? []);
        const created = (await getUserScheduledPosts(ctx.user.id)).find((p) => p.draftId === item.draftId && p.platform === item.platform && p.status === "pending" && !before.some((b) => b.id === p.id));
        batchOccupied[item.platform] = [...(batchOccupied[item.platform] ?? []), new Date(outcome.at)];
        await updateVideoDraft(item.draftId, ctx.user.id, { status: "scheduled" });
        results.push({ draftId: item.draftId, platform: item.platform, scheduledAt: outcome.at, postId: created?.id ?? 0, slotReason: outcome.slotReason });
      }
      return { scheduled: results, total: results.length };
    }),

  reschedule: protectedProcedure
    .input(z.object({ id: z.number(), scheduledAt: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const posts = await getUserScheduledPosts(ctx.user.id);
      const post = posts.find((p) => p.id === input.id);
      if (!post) throw new TRPCError({ code: "NOT_FOUND", message: "Scheduled post not found" });
      if (post.status !== "pending") throw new TRPCError({ code: "BAD_REQUEST", message: "Only pending posts can be moved" });
      const d = new Date(input.scheduledAt);
      if (d.getTime() <= Date.now()) throw new TRPCError({ code: "BAD_REQUEST", message: "Pick a future time." });
      const occupied = (await occupiedSlots(ctx.user.id, post.platform, post.connectionId))
        .filter((o) => +o !== +new Date(post.scheduledAt) || localDayKey(o, "America/New_York") !== localDayKey(d, "America/New_York"));
      if (countOnLocalDay(occupied, d) >= MAX_POSTS_PER_DAY) {
        throw new TRPCError({ code: "BAD_REQUEST", message: `That day already has ${MAX_POSTS_PER_DAY} ${post.platform} posts (the daily max).` });
      }
      await updateScheduledPost(input.id, { scheduledAt: d });
      return { success: true };
    }),

  /** High-scoring approved drafts overflow into best future slots, 2/day/platform. */
  autoScheduleWinners: protectedProcedure
    .input(z.object({ minScore: z.number().min(0).max(100).default(75) }).optional())
    .mutation(async ({ ctx, input }) => {
      await requireFeature(ctx.user, "schedule");
      const minScore = input?.minScore ?? 75;
      const drafts = await getUserVideoDrafts(ctx.user.id);
      const winners = drafts.filter((d) => {
        if (d.status !== "approved") return false;
        const meta = typeof d.generationMetadata === "string" ? (() => { try { return JSON.parse(d.generationMetadata as string); } catch { return {}; } })() : (d.generationMetadata ?? {});
        return Number((meta as { score?: number }).score ?? 0) >= minScore;
      });
      if (winners.length === 0) return { scheduled: [], total: 0, message: "No approved clips at or above the score threshold yet." };
      const results: { draftId: number; platform: string; scheduledAt: number; postId: number; slotReason: string }[] = [];
      const batchOccupied: Record<string, Date[]> = {};
      for (const d of winners) {
        const platforms = (Array.isArray(d.targetPlatforms) ? d.targetPlatforms : ["tiktok", "instagram"]) as string[];
        for (const p of platforms) {
          if (p !== "tiktok" && p !== "instagram") continue;
          const before = await getUserScheduledPosts(ctx.user.id);
          const outcome = await scheduleOverflow(ctx.user, d.id, { platform: p }, batchOccupied[p] ?? []);
          const created = (await getUserScheduledPosts(ctx.user.id)).find((x) => x.draftId === d.id && x.platform === p && x.status === "pending" && !before.some((b) => b.id === x.id));
          batchOccupied[p] = [...(batchOccupied[p] ?? []), new Date(outcome.at)];
          await updateVideoDraft(d.id, ctx.user.id, { status: "scheduled" });
          results.push({ draftId: d.id, platform: p, scheduledAt: outcome.at, postId: created?.id ?? 0, slotReason: outcome.slotReason });
        }
      }
      return { scheduled: results, total: results.length };
    }),
});
