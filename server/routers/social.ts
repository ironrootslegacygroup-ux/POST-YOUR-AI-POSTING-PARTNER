import { z } from "zod";
import { deleteSocialConnection, getUserSocialConnections } from "../db";
import { protectedProcedure, router } from "../_core/trpc";
import { getSocialPlatformStatus } from "../socialOAuth";

export const PLATFORMS = ["tiktok", "instagram", "youtube", "facebook", "twitter", "linkedin"] as const;
export type Platform = (typeof PLATFORMS)[number];

export const socialRouter = router({
  listConnections: protectedProcedure.query(async ({ ctx }) => {
    return getUserSocialConnections(ctx.user.id);
  }),

  /** Returns which platforms have OAuth credentials configured on the server. */
  platformStatus: protectedProcedure.query(async () => {
    return getSocialPlatformStatus();
  }),

  disconnectPlatform: protectedProcedure
    .input(z.object({ platform: z.enum(PLATFORMS) }))
    .mutation(async ({ ctx, input }) => {
      await deleteSocialConnection(ctx.user.id, input.platform);
      return { success: true };
    }),
});
