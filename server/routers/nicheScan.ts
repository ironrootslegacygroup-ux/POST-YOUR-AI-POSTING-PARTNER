import { z } from "zod";
import { and, desc, eq, sql } from "drizzle-orm";
import { buildCycleReport, cycleKeyFor, discoveryGateStatus, fetchYouTubeDiscovery, previousCycleKey, selectRotationAccounts } from "../scanRotation";
import { detectOutliers, extractEyes, eyesGate, profileRollup, promotionFor, summarizeAccounts } from "../outlierTracking";
import { protectedProcedure, router } from "../_core/trpc";
import { getDb } from "../db";
import { competitorApps, competitorMediaMetrics, competitorScanRuns, creatorNiches, nicheCompetitorAccounts, nicheHashtags, niches, socialConnections, testingRuleCandidates, viralityCoreRules, eyesExtractions, profilePatternRollups } from "../../drizzle/schema";
import { SEEDED_COMPETITOR_APPS, SEEDED_NICHES, normalizeHandle, normalizeHashtag, routeCreatorNiches, slugifyNiche } from "../nicheRegistry";
import { canPromoteToCore, fetchBusinessDiscovery, fetchHashtagMedia, hashtagScanEnabled, summarizeMeasured, validateTikTokManual } from "../competitorScan";
import { buildMonthlyCoreReview, detectStyleDrop, getDueScans, resolveScanCadenceConfig, summarizeWeeklyPatterns } from "../scanCadence";

async function db() { const d = await getDb(); if (!d) throw new Error("Database unavailable"); return d; }
export async function ensureNiche(d: any, selection: string) {
  const [r] = routeCreatorNiches([selection]);
  await d.insert(niches).values({ slug: r.slug, name: r.name, isSeed: r.isSeed }).onConflictDoUpdate({ target: niches.slug, set: { name: r.name } });
  const [row] = await d.select().from(niches).where(eq(niches.slug, r.slug)).limit(1);
  return row;
}
async function seedRegistry(d: any) {
  for (const n of SEEDED_NICHES) await d.insert(niches).values({ slug: n.slug, name: n.name, description: n.description, isSeed: true }).onConflictDoUpdate({ target: niches.slug, set: { name: n.name } });
  const existing = await d.select().from(competitorApps).limit(1);
  if (!existing.length) for (const a of SEEDED_COMPETITOR_APPS) await d.insert(competitorApps).values({ name: a.name, url: a.url, notes: a.notes });
}

export const nicheScanRouter = router({
  listNiches: protectedProcedure.query(async () => { const d = await db(); await seedRegistry(d); return d.select().from(niches); }),
  myNiches: protectedProcedure.query(async ({ ctx }) => { const d = await db();
    return d.select({ id: niches.id, slug: niches.slug, name: niches.name, isPrimary: creatorNiches.isPrimary })
      .from(creatorNiches).innerJoin(niches, eq(creatorNiches.nicheId, niches.id)).where(eq(creatorNiches.userId, ctx.user.id)); }),
  // Creator selects niche(s) on connect/onboarding; unknown niches are created.
  selectNiches: protectedProcedure.input(z.object({ niches: z.array(z.string().min(1)).min(1).max(8) }))
    .mutation(async ({ ctx, input }) => { const d = await db(); await seedRegistry(d);
      const routed = routeCreatorNiches(input.niches); const out = [];
      await d.delete(creatorNiches).where(eq(creatorNiches.userId, ctx.user.id));
      for (const r of routed) { const n = await ensureNiche(d, r.slug);
        await d.insert(creatorNiches).values({ userId: ctx.user.id, nicheId: n.id, isPrimary: r.isPrimary }); out.push(n); }
      return out; }),
  addCompetitorAccount: protectedProcedure.input(z.object({ niche: z.string(), platform: z.enum(["instagram","tiktok","youtube","manual"]), handle: z.string(), url: z.string().optional(), origin: z.enum(["seed","discovered","manual"]).optional(), discoverySource: z.enum(["starter","youtube_search","youtube_trending","instagram_hashtag","manual"]).optional() }))
    .mutation(async ({ ctx, input }) => { const d = await db(); const n = await ensureNiche(d, input.niche);
      const handle = normalizeHandle(input.handle); const cycleKind = input.cycleKind || "daily"; const cycleKey = cycleKeyFor(cycleKind); const prevRuns = await d.select().from(competitorScanRuns).where(and(eq(competitorScanRuns.nicheId, n.id), eq(competitorScanRuns.cycleKind, cycleKind), eq(competitorScanRuns.cycleKey, previousCycleKey(cycleKind)))); const isRepeat = prevRuns.some((r: any) => r.accountHandle.toLowerCase() === handle.toLowerCase()); const [acct] = await d.select().from(nicheCompetitorAccounts).where(and(eq(nicheCompetitorAccounts.nicheId, n.id), eq(nicheCompetitorAccounts.handle, handle))).limit(1);
      await d.insert(nicheCompetitorAccounts).values({ nicheId: n.id, platform: input.platform, handle, url: input.url, addedByUserId: ctx.user.id, origin: input.origin || "manual", discoverySource: input.discoverySource || "manual" });
      return { niche: n.slug, handle, origin: input.origin || "manual", discoverySource: input.discoverySource || "manual" }; }),
  addHashtag: protectedProcedure.input(z.object({ niche: z.string(), hashtag: z.string() }))
    .mutation(async ({ ctx, input }) => { const d = await db(); const n = await ensureNiche(d, input.niche);
      const hashtag = normalizeHashtag(input.hashtag);
      await d.insert(nicheHashtags).values({ nicheId: n.id, hashtag, addedByUserId: ctx.user.id });
      return { niche: n.slug, hashtag, hashtagScanEnabled: hashtagScanEnabled() }; }),
  watchlist: protectedProcedure.input(z.object({ niche: z.string() })).query(async ({ input }) => { const d = await db();
    const n = await ensureNiche(d, input.niche);
    const accounts = await d.select().from(nicheCompetitorAccounts).where(eq(nicheCompetitorAccounts.nicheId, n.id));
    const hashtags = await d.select().from(nicheHashtags).where(eq(nicheHashtags.nicheId, n.id));
    return { niche: n, accounts, hashtags, hashtagScanEnabled: hashtagScanEnabled() }; }),
  competitorApps: protectedProcedure.query(async () => { const d = await db(); await seedRegistry(d); return d.select().from(competitorApps); }),
  addCompetitorApp: protectedProcedure.input(z.object({ name: z.string().min(1), url: z.string().optional(), niche: z.string().optional(), notes: z.string().optional() }))
    .mutation(async ({ input }) => { const d = await db(); const n = input.niche ? await ensureNiche(d, input.niche) : null;
      await d.insert(competitorApps).values({ name: input.name, url: input.url, nicheId: n?.id ?? null, notes: input.notes }); return { ok: true }; }),
  // First real scan: uses the creator's connected IG Business id + token.
  discoveryStatus: protectedProcedure.query(async () => discoveryGateStatus()),  rotationPlan: protectedProcedure.input(z.object({ niche: z.string(), cycleKind: z.enum(["daily","weekly","monthly"]).default("daily"), cap: z.number().int().min(1).max(100).optional() })).query(async ({ input }) => { const d = await db(); const n = await ensureNiche(d, input.niche); const accounts = await d.select().from(nicheCompetitorAccounts).where(eq(nicheCompetitorAccounts.nicheId, n.id)); const prevKey = previousCycleKey(input.cycleKind); const prevRuns = await d.select().from(competitorScanRuns).where(and(eq(competitorScanRuns.nicheId, n.id), eq(competitorScanRuns.cycleKind, input.cycleKind), eq(competitorScanRuns.cycleKey, prevKey))); const selected = selectRotationAccounts(accounts, { kind: input.cycleKind, cap: input.cap, previousCycleHandles: prevRuns.map((r: any) => r.accountHandle) }); return { niche: n.slug, discovery: discoveryGateStatus(), report: buildCycleReport(input.cycleKind, selected) }; }),  discoverYouTube: protectedProcedure.input(z.object({ niche: z.string(), query: z.string().optional(), mode: z.enum(["search","trending"]).default("search") })).mutation(async ({ ctx, input }) => { const d = await db(); const n = await ensureNiche(d, input.niche); const found = await fetchYouTubeDiscovery({ niche: input.niche, query: input.query, mode: input.mode }); if (found.gated) return { gated: true, reason: found.reason, added: 0, accounts: [] }; let added = 0; for (const a of found.accounts) { const existing = await d.select().from(nicheCompetitorAccounts).where(and(eq(nicheCompetitorAccounts.nicheId, n.id), eq(nicheCompetitorAccounts.platform, "youtube"), eq(nicheCompetitorAccounts.handle, a.handle))).limit(1); if (!existing.length) { await d.insert(nicheCompetitorAccounts).values({ nicheId: n.id, platform: "youtube", handle: a.handle, url: a.url, addedByUserId: ctx.user.id, origin: "discovered", discoverySource: a.discoverySource }); added++; } } return { gated: false, reason: null, added, accounts: found.accounts }; }),  eyesStatus: protectedProcedure.query(async () => eyesGate()),  analyzeOutliers: protectedProcedure.input(z.object({ niche: z.string(), multiplier: z.number().positive().optional(), strongMultiplier: z.number().positive().optional() })).mutation(async ({ input }) => { const d = await db(); const n = await ensureNiche(d, input.niche); const media = await d.select().from(competitorMediaMetrics).where(eq(competitorMediaMetrics.nicheId, n.id)); const analyzed = detectOutliers(media, { multiplier: input.multiplier, strongMultiplier: input.strongMultiplier }); for (const a of analyzed) { if (a.media.id) await d.update(competitorMediaMetrics).set({ engagementScore: a.engagement, accountMedianEngagement: Math.round(a.accountMedian), nicheMedianEngagement: Math.round(a.nicheMedian), accountMultiplierX100: Math.round(a.accountMultiplier * 100), nicheMultiplierX100: Math.round(a.nicheMultiplier * 100), isOutlier: a.isOutlier, isStrong: a.isStrong }).where(eq(competitorMediaMetrics.id, a.media.id)); } const accounts = summarizeAccounts(analyzed); for (const s of accounts) { const [acct] = await d.select().from(nicheCompetitorAccounts).where(and(eq(nicheCompetitorAccounts.nicheId, n.id), eq(nicheCompetitorAccounts.handle, s.handle))).limit(1); if (acct) { const promo = promotionFor(s, acct.trackingTier || "daily"); await d.update(nicheCompetitorAccounts).set({ outlierCount: s.outlierCount, repeatStrongCount: s.repeatStrongCount, trackingTier: promo.tier, promotedAt: promo.promoted ? new Date() : acct.promotedAt }).where(eq(nicheCompetitorAccounts.id, acct.id)); s.promotion = promo; } } const outliers = analyzed.filter((a) => a.isOutlier); let eyesCreated = 0; for (const a of outliers) { const existing = await d.select().from(eyesExtractions).where(eq(eyesExtractions.mediaMetricId, a.media.id)).limit(1); if (!existing.length) { const ex = await extractEyes(a.media); await d.insert(eyesExtractions).values({ mediaMetricId: a.media.id, nicheId: n.id, accountHandle: a.media.accountHandle, permalink: a.media.permalink, status: ex.status, hookFirst3s: ex.extraction?.hookFirst3s || null, pacing: ex.extraction?.pacing || null, captions: ex.extraction?.captions || null, payoff: ex.extraction?.payoff || null, editingMechanics: ex.extraction?.editingMechanics || null, model: ex.model, error: ex.reason, layer: "testing" }); eyesCreated++; } } return { niche: n.slug, layer: "testing" as const, multiplier: input.multiplier ?? 3, strongMultiplier: input.strongMultiplier ?? 1.5, mediaCount: media.length, nicheMedian: analyzed[0]?.nicheMedian || 0, outlierCount: outliers.length, strongCount: analyzed.filter((a) => a.isStrong).length, eyes: { ...eyesGate(), created: eyesCreated }, accounts, outliers: outliers.sort((x, y) => y.accountMultiplier - x.accountMultiplier).map((a) => ({ handle: a.media.accountHandle, permalink: a.media.permalink, caption: a.media.caption, likes: a.media.likeCount, comments: a.media.commentsCount, engagement: a.engagement, accountMedian: a.accountMedian, nicheMedian: a.nicheMedian, accountMultiplier: Number(a.accountMultiplier.toFixed(2)), nicheMultiplier: Number(a.nicheMultiplier.toFixed(2)), isNicheOutlier: a.isNicheOutlier })) }; }),  profileRollup: protectedProcedure.input(z.object({ niche: z.string(), periodKind: z.enum(["weekly", "monthly"]), multiplier: z.number().positive().optional() })).mutation(async ({ input }) => { const d = await db(); const n = await ensureNiche(d, input.niche); const media = await d.select().from(competitorMediaMetrics).where(eq(competitorMediaMetrics.nicheId, n.id)); const analyzed = detectOutliers(media, { multiplier: input.multiplier }); const periodKey = cycleKeyFor(input.periodKind); const rollups = profileRollup(analyzed, input.periodKind, periodKey); for (const r of rollups) await d.insert(profilePatternRollups).values({ nicheId: n.id, accountHandle: r.handle, periodKind: r.periodKind, periodKey: r.periodKey, mediaCount: r.mediaCount, outlierCount: r.outlierCount, strongCount: r.strongCount, avgLikes: r.avgLikes, avgComments: r.avgComments, medianEngagement: Math.round(r.medianEngagement), followers: r.followers, topPermalink: r.topPermalink, pattern: r.pattern, layer: "testing" }); return { niche: n.slug, layer: "testing" as const, periodKind: input.periodKind, periodKey, rollups }; }),  runInstagramScan: protectedProcedure.input(z.object({ niche: z.string(), handle: z.string(), cycleKind: z.enum(["daily","weekly","monthly"]).optional() }))
    .mutation(async ({ ctx, input }) => { const d = await db(); const n = await ensureNiche(d, input.niche);
      const handle = normalizeHandle(input.handle); const cycleKind = input.cycleKind || "daily"; const cycleKey = cycleKeyFor(cycleKind); const prevRuns = await d.select().from(competitorScanRuns).where(and(eq(competitorScanRuns.nicheId, n.id), eq(competitorScanRuns.cycleKind, cycleKind), eq(competitorScanRuns.cycleKey, previousCycleKey(cycleKind)))); const isRepeat = prevRuns.some((r: any) => r.accountHandle.toLowerCase() === handle.toLowerCase()); const [acct] = await d.select().from(nicheCompetitorAccounts).where(and(eq(nicheCompetitorAccounts.nicheId, n.id), eq(nicheCompetitorAccounts.handle, handle))).limit(1);
      const [conn] = await d.select().from(socialConnections)
        .where(and(eq(socialConnections.userId, ctx.user.id), eq(socialConnections.platform, "instagram"))).limit(1);
      if (!conn?.externalId || !conn?.accessToken) throw new Error("Connect Instagram Business/Creator first; Business Discovery needs your IG business id + token");
      const [run] = await d.insert(competitorScanRuns).values({ nicheId: n.id, source: "ig_business_discovery", accountHandle: handle, requestedByUserId: ctx.user.id, status: "running", cycleKind, cycleKey, origin: acct?.origin || null, isRepeatFromPreviousCycle: isRepeat }).returning({ id: competitorScanRuns.id });
      try {
        const rows = await fetchBusinessDiscovery({ igBusinessId: conn.externalId, username: handle, accessToken: conn.accessToken });
        for (const r of rows) await d.insert(competitorMediaMetrics).values({ runId: run.id, nicheId: n.id, platform: r.platform, accountHandle: r.accountHandle, mediaId: r.mediaId, permalink: r.permalink, mediaType: r.mediaType, caption: r.caption, postedAt: r.postedAt, likeCount: r.likeCount, commentsCount: r.commentsCount, viewCount: r.viewCount, followersCount: r.followersCount, source: r.source, scannedAt: r.scannedAt });
        await d.update(competitorScanRuns).set({ status: "complete", mediaCount: rows.length, finishedAt: new Date() }).where(eq(competitorScanRuns.id, run.id));
        await d.update(nicheCompetitorAccounts).set({ lastScannedAt: new Date(), scanCount: sql`${nicheCompetitorAccounts.scanCount} + 1` }).where(and(eq(nicheCompetitorAccounts.nicheId, n.id), eq(nicheCompetitorAccounts.handle, handle)));
        return { runId: run.id, niche: n.slug, handle, ...summarizeMeasured(rows), layer: "testing" as const, cycleKind, cycleKey, origin: acct?.origin || null, isRepeatFromPreviousCycle: isRepeat, repeatFlag: isRepeat ? "REPEAT_FROM_PREVIOUS_CYCLE" : null };
      } catch (e: any) {
        await d.update(competitorScanRuns).set({ status: "failed", error: String(e?.message ?? e).slice(0, 500), finishedAt: new Date() }).where(eq(competitorScanRuns.id, run.id));
        throw e;
      } }),
  runHashtagScan: protectedProcedure.input(z.object({ niche: z.string(), hashtag: z.string() }))
    .mutation(async ({ input }) => { await fetchHashtagMedia({ hashtag: input.hashtag }); return { ok: true }; }),
  addTikTokManual: protectedProcedure.input(z.object({ niche: z.string(), url: z.string().optional(), screenshotNote: z.string().optional(), handle: z.string().optional(), likeCount: z.number().int().nonnegative().optional(), commentsCount: z.number().int().nonnegative().optional(), viewCount: z.number().int().nonnegative().optional() }))
    .mutation(async ({ ctx, input }) => { const d = await db(); const n = await ensureNiche(d, input.niche);
      const r = validateTikTokManual(input);
      const [run] = await d.insert(competitorScanRuns).values({ nicheId: n.id, source: "tiktok_manual", accountHandle: r.accountHandle, requestedByUserId: ctx.user.id, status: "complete", mediaCount: 1, finishedAt: new Date() }).returning({ id: competitorScanRuns.id });
      await d.insert(competitorMediaMetrics).values({ runId: run.id, nicheId: n.id, platform: r.platform, accountHandle: r.accountHandle, permalink: r.permalink, mediaType: r.mediaType, caption: r.caption, likeCount: r.likeCount, commentsCount: r.commentsCount, viewCount: r.viewCount, source: r.source, scannedAt: r.scannedAt });
      return { runId: run.id, niche: n.slug, layer: "testing" as const }; }),
  // Scan-derived rules enter TESTING only; never auto-activate.
  createTestingCandidate: protectedProcedure.input(z.object({ niche: z.string().nullable().optional(), rule: z.string().min(8), category: z.string().optional(), evidence: z.object({ mediaCount: z.number(), accountCount: z.number(), nicheCount: z.number(), runIds: z.array(z.number()).optional(), source: z.string().optional(), measuredAt: z.string().optional(), metricSummary: z.string().optional() }) }))
    .mutation(async ({ input }) => { const d = await db(); const n = input.niche ? await ensureNiche(d, input.niche) : null;
      const [row] = await d.insert(testingRuleCandidates).values({ nicheId: n?.id ?? null, rule: input.rule, category: input.category ?? "format", evidence: input.evidence, status: "testing" }).returning({ id: testingRuleCandidates.id });
      return { id: row.id, status: "testing" as const, pooled: !n }; }),
  testingCandidates: protectedProcedure.query(async () => { const d = await db();
    return d.select().from(testingRuleCandidates).orderBy(desc(testingRuleCandidates.id)).limit(100); }),
  promoteCandidate: protectedProcedure.input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => { const d = await db();
      const [c] = await d.select().from(testingRuleCandidates).where(eq(testingRuleCandidates.id, input.id)).limit(1);
      if (!c) throw new Error("Candidate not found");
      const gate = canPromoteToCore({ rule: c.rule, category: c.category, nicheId: c.nicheId, status: c.status, evidence: c.evidence as any });
      if (!gate.ok) throw new Error(`Promotion blocked: ${gate.reasons.join("; ")}`);
      const [rule] = await d.insert(viralityCoreRules).values({ rule: c.rule, category: c.category, source: "core" as any, isActive: true }).returning({ id: viralityCoreRules.id });
      await d.update(testingRuleCandidates).set({ status: "promoted", promotedRuleId: rule.id }).where(eq(testingRuleCandidates.id, c.id));
      return { promotedRuleId: rule.id }; }),
  // Scan cadence (Dec 23): daily competitor+own, weekly rollup, monthly core review.
  scanCadence: protectedProcedure
    .input(z.object({ lastRunAt: z.object({ daily: z.string().nullable().optional(), weekly: z.string().nullable().optional(), monthly: z.string().nullable().optional() }).optional() }).optional())
    .query(({ input }) => ({
      config: resolveScanCadenceConfig({}, process.env),
      due: getDueScans(new Date(), input?.lastRunAt ?? {}, {}, process.env),
      coreRulesChanged: false as const,
    })),
  evaluateStyleDrop: protectedProcedure
    .input(z.object({
      posts: z.array(z.object({ id: z.union([z.string(), z.number()]), styleKey: z.string().nullable().optional(), editingStyle: z.string().nullable().optional(), views: z.number().min(0), postedAt: z.union([z.string(), z.number()]), platform: z.string().nullable().optional() })).max(200),
      nicheId: z.number().int().positive().nullable().optional(),
      createCandidate: z.boolean().default(false),
      dropPercentThreshold: z.number().min(0).max(100).optional(),
      dropViewsThreshold: z.number().min(0).optional(),
    }))
    .mutation(async ({ input }) => {
      const result = detectStyleDrop(input.posts, { dropPercentThreshold: input.dropPercentThreshold, dropViewsThreshold: input.dropViewsThreshold }, process.env);
      let candidateCreated = false;
      if (result.flagged && result.testingCandidate && input.createCandidate) {
        const db = await getDb();
        if (db) {
          await db.insert(testingRuleCandidates).values({ nicheId: input.nicheId ?? null, rule: result.testingCandidate.rule, category: result.testingCandidate.category, evidence: result.testingCandidate.evidence, status: "testing" });
          candidateCreated = true;
        }
      }
      return { ...result, candidateCreated };
    }),
  weeklyPatternRollup: protectedProcedure
    .input(z.object({ posts: z.array(z.object({ id: z.union([z.string(), z.number()]), styleKey: z.string().nullable().optional(), views: z.number().min(0), postedAt: z.union([z.string(), z.number()]) })).max(500) }))
    .query(({ input }) => summarizeWeeklyPatterns(input.posts)),
  monthlyCoreReview: protectedProcedure
    .input(z.object({ coreRules: z.array(z.object({ id: z.union([z.string(), z.number()]).optional(), rule: z.string() })).optional(), candidates: z.array(z.object({ id: z.union([z.string(), z.number()]).optional(), rule: z.string(), status: z.string().optional() })).optional() }).optional())
    .query(({ input }) => buildMonthlyCoreReview(input ?? {})),
});
export { slugifyNiche };
