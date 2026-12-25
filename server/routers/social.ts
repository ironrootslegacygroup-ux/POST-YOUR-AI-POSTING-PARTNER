import { z } from "zod";
import { deleteSocialConnection, deleteSocialConnectionById, getUserSocialConnections } from "../db";
import { protectedProcedure, router } from "../_core/trpc";
import { getSocialPlatformStatus } from "../socialOAuth";

export const PLATFORMS = ["tiktok", "instagram", "youtube", "facebook", "twitter", "linkedin"] as const;
export type Platform = (typeof PLATFORMS)[number];

export const socialRouter = router({
  listConnections: protectedProcedure.query(async ({ ctx }) => {
    const rows = await getUserSocialConnections(ctx.user.id);
    // Never ship tokens to the client.
    return rows.map(({ accessToken: _a, refreshToken: _r, ...rest }) => rest);
  }),

  disconnectAccount: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      await deleteSocialConnectionById(ctx.user.id, input.id);
      return { success: true };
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
