import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { getBrandProfile, getDb, markOnboardingComplete, upsertBrandProfile } from "../db";
import { creatorNiches, nicheCompetitorAccounts } from "../../drizzle/schema";
import { ensureNiche } from "./nicheScan";
import { normalizeHandle, routeCreatorNiches } from "../nicheRegistry";
import { protectedProcedure, router } from "../_core/trpc";

export const onboardingRouter = router({
  getProfile: protectedProcedure.query(async ({ ctx }) => {
    return getBrandProfile(ctx.user.id);
  }),

  saveProfile: protectedProcedure
    .input(
      z.object({
        niche: z.string().max(255),
        brandVoice: z.string().max(2000),
        targetAudience: z.string().max(2000),
        contentGoals: z.string().max(2000),
        platformPreferences: z.array(z.string()),
        styleKeywords: z.string().max(1000).optional(),
        competitorHandles: z.string().max(1000).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await upsertBrandProfile({
        userId: ctx.user.id,
        niche: input.niche,
        brandVoice: input.brandVoice,
        targetAudience: input.targetAudience,
        contentGoals: input.contentGoals,
        platformPreferences: input.platformPreferences,
        styleKeywords: input.styleKeywords,
        competitorHandles: input.competitorHandles,
      });
      // Niche-agnostic funnel: any selected niche(s) enter the registry;
      // competitor handles become that niche's watchlist (scan later, testing only).
      try { const d = await getDb(); if (d && input.niche) {
        const routed = routeCreatorNiches(input.niche.split(/[,/]/).map(x => x.trim()).filter(Boolean));
        for (const r of routed) { const n = await ensureNiche(d, r.slug);
          await d.insert(creatorNiches).values({ userId: ctx.user.id, nicheId: n.id, isPrimary: r.isPrimary });
          for (const h of input.competitorHandles ?? []) { try { await d.insert(nicheCompetitorAccounts).values({ nicheId: n.id, platform: "instagram", handle: normalizeHandle(h), addedByUserId: ctx.user.id }); } catch {} }
        } } } catch {}
      await markOnboardingComplete(ctx.user.id);
      return { success: true };
    }),
});
