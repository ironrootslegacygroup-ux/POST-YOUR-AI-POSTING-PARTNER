import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { parse as parseCookie } from "cookie";
import { COOKIE_NAME } from "@shared/const";
import {
  createScheduledPost,
  deleteScheduledPost,
  getScheduledPostByTaskUid,
  getUserScheduledPosts,
  getVideoDraft,
  updateScheduledPost,
  updateVideoDraft,
} from "../db";
import { countScheduledPostsForPlatformOnDate } from "../db";
import { protectedProcedure, router } from "../_core/trpc";
import { isSuperAdmin } from "../_core/security";
import { createHeartbeatJob, deleteHeartbeatJob } from "../_core/heartbeat";
import { notifyOwner } from "../_core/notification";

export const schedulingRouter = router({
  listScheduled: protectedProcedure.query(async ({ ctx }) => {
    return getUserScheduledPosts(ctx.user.id);
  }),

  schedulePost: protectedProcedure
    .input(
      z.object({
        draftId: z.number(),
        platform: z.enum(["tiktok", "instagram", "youtube", "facebook", "twitter", "linkedin"]),
        scheduledAt: z.number(), // UTC timestamp ms
      })
    )
    .mutation(async ({ ctx, input }) => {
      // Tier check: Pro and Top Tier only
      if (!isSuperAdmin(ctx.user) && ctx.user.tier === "starter") {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Scheduling requires Pro or Top Tier subscription.",
        });
      }

      const draft = await getVideoDraft(input.draftId, ctx.user.id);
      if (!draft) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
      if (draft.status !== "approved") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Only approved drafts can be scheduled" });
      }

      const scheduledDate = new Date(input.scheduledAt);
      const postId = await createScheduledPost({
        userId: ctx.user.id,
        draftId: input.draftId,
        platform: input.platform,
        scheduledAt: scheduledDate,
        status: "pending",
      });

      // Create Heartbeat cron job — fires once at scheduled time
      // Convert to 6-field cron: "sec min hour dom mon dow"
      const sec = scheduledDate.getUTCSeconds();
      const min = scheduledDate.getUTCMinutes();
      const hour = scheduledDate.getUTCHours();
      const dom = scheduledDate.getUTCDate();
      const mon = scheduledDate.getUTCMonth() + 1;
      const cronExpr = `${sec} ${min} ${hour} ${dom} ${mon} *`;

      const sessionToken = parseCookie(ctx.req.headers.cookie ?? "")[COOKIE_NAME] ?? "";

      try {
        const job = await createHeartbeatJob(
          {
            name: `post-${postId}-${ctx.user.id}`,
            cron: cronExpr,
            path: "/api/scheduled/post-video",
            payload: { scheduledPostId: postId },
            description: `Post draft ${input.draftId} to ${input.platform} at ${scheduledDate.toISOString()}`,
          },
          sessionToken
        );
        await updateScheduledPost(postId, { scheduleCronTaskUid: job.taskUid });
      } catch (err) {
        console.warn("[Scheduling] Heartbeat job creation failed:", err);
        // Still save the scheduled post — can be manually triggered
      }

      await updateVideoDraft(input.draftId, ctx.user.id, { status: "scheduled" });
      return { success: true, postId };
    }),

  cancelScheduled: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const posts = await getUserScheduledPosts(ctx.user.id);
      const post = posts.find((p) => p.id === input.id);
      if (!post) throw new TRPCError({ code: "NOT_FOUND", message: "Scheduled post not found" });

      if (post.scheduleCronTaskUid) {
        const sessionToken = parseCookie(ctx.req.headers.cookie ?? "")[COOKIE_NAME] ?? "";
        try {
          await deleteHeartbeatJob(post.scheduleCronTaskUid, sessionToken);
        } catch { /* best effort */ }
      }

      await deleteScheduledPost(input.id, ctx.user.id);
      return { success: true };
    }),

  /**
   * dripSchedule: takes an array of draftId+platform pairs and auto-assigns
   * them across future days, capped at MAX_POSTS_PER_DAY_PER_PLATFORM per day.
   * Returns the list of created scheduled post IDs and their assigned times.
   */
  dripSchedule: protectedProcedure
    .input(
      z.object({
        items: z.array(
          z.object({
            draftId: z.number(),
            platform: z.enum(["tiktok", "instagram", "youtube", "facebook", "twitter", "linkedin"]),
          })
        ).min(1).max(50),
        startFromNow: z.boolean().default(true),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (!isSuperAdmin(ctx.user) && ctx.user.tier === "starter") {
        throw new TRPCError({ code: "FORBIDDEN", message: "Scheduling requires Pro or Top Tier subscription." });
      }

      const MAX_PER_DAY = 2;
      // Optimal posting hours (UTC) — morning and evening peaks
      const OPTIMAL_HOURS = [14, 20]; // 9am and 3pm EST

      const sessionToken = parseCookie(ctx.req.headers.cookie ?? "")[COOKIE_NAME] ?? "";
      const results: { draftId: number; platform: string; scheduledAt: number; postId: number }[] = [];

      // Track per-platform slot allocation across this batch
      const slotCursor: Record<string, { date: Date; hourIndex: number }> = {};

      for (const item of input.items) {
        const draft = await getVideoDraft(item.draftId, ctx.user.id);
        if (!draft) continue;
        if (draft.status !== "approved") continue;

        const key = item.platform;
        if (!slotCursor[key]) {
          // Start from tomorrow 00:00 UTC (or today if startFromNow and it's early enough)
          const base = new Date();
          base.setUTCHours(0, 0, 0, 0);
          if (!input.startFromNow) base.setUTCDate(base.getUTCDate() + 1);
          slotCursor[key] = { date: base, hourIndex: 0 };
        }

        // Find the next available slot that respects the daily cap
        let found = false;
        for (let attempt = 0; attempt < 60; attempt++) {
          const cursor = slotCursor[key];
          const count = await countScheduledPostsForPlatformOnDate(ctx.user.id, key, cursor.date);
          const batchCountThisDay = results.filter(
            (r) => r.platform === key && new Date(r.scheduledAt).toDateString() === cursor.date.toDateString()
          ).length;
          const totalThisDay = count + batchCountThisDay;

          if (totalThisDay < MAX_PER_DAY) {
            // Assign this slot
            const slotTime = new Date(cursor.date);
            slotTime.setUTCHours(OPTIMAL_HOURS[cursor.hourIndex % OPTIMAL_HOURS.length], 0, 0, 0);
            // Advance cursor
            cursor.hourIndex++;
            if (cursor.hourIndex >= OPTIMAL_HOURS.length || totalThisDay + 1 >= MAX_PER_DAY) {
              // Move to next day
              const nextDay = new Date(cursor.date);
              nextDay.setUTCDate(nextDay.getUTCDate() + 1);
              slotCursor[key] = { date: nextDay, hourIndex: 0 };
            }

            const postId = await createScheduledPost({
              userId: ctx.user.id,
              draftId: item.draftId,
              platform: item.platform,
              scheduledAt: slotTime,
              status: "pending",
            });

            // Create heartbeat job
            const sec = slotTime.getUTCSeconds();
            const min = slotTime.getUTCMinutes();
            const hour = slotTime.getUTCHours();
            const dom = slotTime.getUTCDate();
            const mon = slotTime.getUTCMonth() + 1;
            const cronExpr = `${sec} ${min} ${hour} ${dom} ${mon} *`;
            try {
              const job = await createHeartbeatJob(
                {
                  name: `post-${postId}-${ctx.user.id}`,
                  cron: cronExpr,
                  path: "/api/scheduled/post-video",
                  payload: { scheduledPostId: postId },
                  description: `Drip post draft ${item.draftId} to ${item.platform} at ${slotTime.toISOString()}`,
                },
                sessionToken
              );
              await updateScheduledPost(postId, { scheduleCronTaskUid: job.taskUid });
            } catch { /* best effort */ }

            await updateVideoDraft(item.draftId, ctx.user.id, { status: "scheduled" });
            results.push({ draftId: item.draftId, platform: item.platform, scheduledAt: slotTime.getTime(), postId });
            found = true;
            break;
          } else {
            // Day is full — advance to next day
            const nextDay = new Date(cursor.date);
            nextDay.setUTCDate(nextDay.getUTCDate() + 1);
            slotCursor[key] = { date: nextDay, hourIndex: 0 };
          }
        }
        if (!found) {
          console.warn(`[DripSchedule] Could not find slot for draft ${item.draftId} on ${key} within 60 days`);
        }
      }

      return { scheduled: results, total: results.length };
    }),
});
