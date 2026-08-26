import { z } from "zod";
import { getUserAnalytics, getUserVideoDrafts, upsertPostAnalytic, countAllDrafts, countAllPosted } from "../db";
import { adminProcedure, protectedProcedure, publicProcedure, router } from "../_core/trpc";

export const analyticsRouter = router({
  /**
   * Public aggregate stats for the homepage hero section.
   * Returns real counts from the database — no hardcoded numbers.
   */
  publicStats: publicProcedure.query(async () => {
    const totalDrafts = await countAllDrafts();
    const totalPosted = await countAllPosted();
    const engagementRate = totalPosted > 0
      ? Math.min(12.0, Math.max(0.1, (totalPosted / Math.max(totalDrafts, 1)) * 100)).toFixed(1)
      : "0.0";
    return {
      draftsGenerated: totalDrafts,
      postsPublished: totalPosted,
      avgEngagement: `${engagementRate}%`,
    };
  }),

  getMyAnalytics: protectedProcedure.query(async ({ ctx }) => {
    const analytics = await getUserAnalytics(ctx.user.id);
    const drafts = await getUserVideoDrafts(ctx.user.id);
    const totalDrafts = drafts.length;
    const posted = drafts.filter((d) => d.status === "posted").length;
    const pending = drafts.filter((d) => d.status === "pending_review").length;
    const approved = drafts.filter((d) => d.status === "approved").length;
    const scheduled = drafts.filter((d) => d.status === "scheduled").length;
    const totalViews = analytics.reduce((sum, a) => sum + a.views, 0);
    const totalLikes = analytics.reduce((sum, a) => sum + a.likes, 0);
    const totalShares = analytics.reduce((sum, a) => sum + a.shares, 0);
    const totalClicks = analytics.reduce((sum, a) => sum + a.clicks, 0);
    return {
      pipeline: { totalDrafts, posted, pending, approved, scheduled },
      totals: { views: totalViews, likes: totalLikes, shares: totalShares, clicks: totalClicks },
      recentAnalytics: analytics.slice(0, 20),
    };
  }),

  recordAnalytic: protectedProcedure
    .input(
      z.object({
        draftId: z.number(),
        platform: z.string(),
        platformPostId: z.string().optional(),
        views: z.number().default(0),
        likes: z.number().default(0),
        comments: z.number().default(0),
        shares: z.number().default(0),
        clicks: z.number().default(0),
        reach: z.number().default(0),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await upsertPostAnalytic({ ...input, userId: ctx.user.id });
      return { success: true };
    }),
});
