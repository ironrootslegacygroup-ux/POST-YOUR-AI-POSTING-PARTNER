import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { getBrandProfile, markOnboardingComplete, upsertBrandProfile } from "../db";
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
      await markOnboardingComplete(ctx.user.id);
      return { success: true };
    }),
});
