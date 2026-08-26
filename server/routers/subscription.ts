import { z } from "zod";
import { updateUserTier, updateUserRole } from "../db";
import { adminProcedure, protectedProcedure, router, superAdminProcedure } from "../_core/trpc";
import { isSuperAdmin } from "../_core/security";

export const TIER_FEATURES = {
  starter: ["video_upload", "ai_generation", "hitl_review", "local_download"],
  pro: ["video_upload", "ai_generation", "hitl_review", "local_download", "social_posting", "scheduling", "analytics"],
  top_tier: [
    "video_upload",
    "ai_generation",
    "hitl_review",
    "local_download",
    "social_posting",
    "scheduling",
    "analytics",
    "shoppable_video",
    "shopify_sync",
    "product_tagging",
    "ai_thumbnails",
  ],
} as const;

export type Tier = keyof typeof TIER_FEATURES;

export const TIER_LIMITS = {
  starter: { videosPerMonth: 5, platforms: 0 },
  pro: { videosPerMonth: 50, platforms: 3 },
  top_tier: { videosPerMonth: -1, platforms: 6 },
  super_admin: { videosPerMonth: -1, platforms: 6 }, // unlimited lifetime — no gates
};

export const subscriptionRouter = router({
  getMyTier: protectedProcedure.query(({ ctx }) => {
    // super_admin always receives top_tier features + unlimited limits
    if (isSuperAdmin(ctx.user)) {
      return {
        tier: "super_admin" as const,
        features: TIER_FEATURES.top_tier,
        limits: TIER_LIMITS.super_admin,
        isSuperAdmin: true,
      };
    }
    return {
      tier: ctx.user.tier,
      features: TIER_FEATURES[ctx.user.tier as Tier] ?? TIER_FEATURES.starter,
      limits: TIER_LIMITS[ctx.user.tier as Tier] ?? TIER_LIMITS.starter,
      isSuperAdmin: false,
    };
  }),

  // Admin-only: manually set a user's tier
  setUserTier: adminProcedure
    .input(z.object({ userId: z.number(), tier: z.enum(["starter", "pro", "top_tier"]) }))
    .mutation(async ({ input }) => {
      await updateUserTier(input.userId, input.tier);
      return { success: true };
    }),

  // Super admin only: set a user's role (including promoting to admin)
  setUserRole: superAdminProcedure
    .input(z.object({ userId: z.number(), role: z.enum(["user", "admin", "super_admin"]) }))
    .mutation(async ({ input }) => {
      await updateUserRole(input.userId, input.role);
      return { success: true };
    }),

  // Request upgrade — super_admin never needs to upgrade
  requestUpgrade: protectedProcedure
    .input(z.object({ targetTier: z.enum(["pro", "top_tier"]) }))
    .mutation(async ({ ctx, input }) => {
      if (isSuperAdmin(ctx.user)) {
        return { success: true, newTier: "super_admin" as const };
      }
      // In production: integrate with Stripe/payment processor here
      await updateUserTier(ctx.user.id, input.targetTier);
      return { success: true, newTier: input.targetTier };
    }),
});
