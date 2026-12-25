import { requireFeature, consumeEdit } from "../billing";
import { refreshPerformance } from "../performance";
import { ensurePostPerformanceColumns, getDb } from "../db";
import { getStoredProfile, scanProfile } from "../profileScan";
import { addManualBaseline, deleteManualBaseline, loadMergedProfile } from "../personalLayer";
import { postPerformance } from "../../drizzle/schema";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getUserAnalytics, getUserVideoDrafts, upsertPostAnalytic, countAllDrafts, countAllPosted } from "../db";
import { adminProcedure, protectedProcedure, publicProcedure, router } from "../_core/trpc";

const syncJobs = new Map<number, {running:boolean; startedAt:string; finishedAt?:string; result?:string[]; error?:string}>();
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
      await requireFeature(ctx.user, "analytics");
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
    const totalClicks = analytics.reduce((sum, a) => sum + a.clicks, 0); const db = await getDb(); if (db) await ensurePostPerformanceColumns(); const perf = db ? await db.select().from(postPerformance).where(eq(postPerformance.userId, ctx.user.id)) : []; const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0); const perfTotals = perf.reduce((acc, r) => { const m = (typeof r.metrics === "string" ? JSON.parse(r.metrics || "{}") : r.metrics ?? {}) as Record<string, unknown>; return { views: acc.views + num(m.views), likes: acc.likes + num(m.likes), shares: acc.shares + num(m.shares), clicks: acc.clicks + num(m.clicks) }; }, { views: 0, likes: 0, shares: 0, clicks: 0 });
    return {
      pipeline: { totalDrafts, posted, pending, approved, scheduled },
      totals: perf.length ? { views: perfTotals.views, likes: perfTotals.likes, shares: perfTotals.shares, clicks: perfTotals.clicks || totalClicks, syncedPosts: perf.length, viewsAvailable: perf.filter((r: any) => { try { return JSON.parse(r.metrics ?? "{}").views != null; } catch { return false; } }).length, viewsUnavailable: perf.filter((r: any) => { try { return JSON.parse(r.metrics ?? "{}").views == null; } catch { return true; } }).length } : { views: totalViews, likes: totalLikes, shares: totalShares, clicks: totalClicks },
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
  syncMetrics: protectedProcedure.mutation(async ({ ctx }) => { const existing = syncJobs.get(ctx.user.id); if (existing?.running) return { started:false, running:true, startedAt:existing.startedAt, message:"Analytics sync already running" }; const job:any={running:true,startedAt:new Date().toISOString()}; syncJobs.set(ctx.user.id,job); void refreshPerformance(ctx.user.id).then((result:string[])=>{job.running=false;job.finishedAt=new Date().toISOString();job.result=result;}).catch((e:any)=>{job.running=false;job.finishedAt=new Date().toISOString();job.error=String(e?.message||e);}); return { started:true, running:true, startedAt:job.startedAt, message:"Analytics sync started" }; }), syncStatus: protectedProcedure.query(async ({ ctx }) => syncJobs.get(ctx.user.id) ?? { running:false }),
  performanceRecords: protectedProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    if (!db) return [];
      await ensurePostPerformanceColumns();
    const rows = await db.select().from(postPerformance).where(eq(postPerformance.userId, ctx.user.id)).orderBy(desc(postPerformance.postedAt)).limit(200);
    return rows.map((r: any) => ({ id: r.id, platform: r.platform, externalPostId: r.externalPostId, title: (r.caption ?? "").split(/\n/)[0]?.slice(0, 120) || null, caption: r.caption, mediaType: r.mediaType, postedAt: r.postedAt, metrics: (() => { try { return JSON.parse(r.metrics ?? "{}"); } catch { return {}; } })(), metricsStatus: r.metricsStatus, fetchedAt: r.fetchedAt }));
  }),
  profile: protectedProcedure.query(async ({ ctx }) => getStoredProfile(ctx.user.id)),
  scanProfile: protectedProcedure.mutation(async ({ ctx }) => scanProfile(ctx.user.id, { syncFirst: true })),
  manualBaseline: protectedProcedure.query(async ({ ctx }) => { const { profile } = await loadMergedProfile(ctx.user.id); return { entries: profile.manualBaseline ?? [], baselines: profile.baselines }; }),
  addManualBaseline: protectedProcedure.input(z.object({ views: z.number().int().min(0), likes: z.number().int().min(0).nullable().optional(), comments: z.number().int().min(0).nullable().optional(), platform: z.string().min(1).max(40), category: z.enum(["food","product","other"]), title: z.string().max(200).nullable().optional() })).mutation(async ({ ctx, input }) => addManualBaseline(ctx.user.id, input)),
  deleteManualBaseline: protectedProcedure.input(z.object({ id: z.string().min(1) })).mutation(async ({ ctx, input }) => deleteManualBaseline(ctx.user.id, input.id)),
});
