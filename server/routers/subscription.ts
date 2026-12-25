import { z } from "zod";
import { updateUserRole } from "../db";
import { protectedProcedure, router, superAdminProcedure } from "../_core/trpc";
import { getAccess } from "../billing";

export const subscriptionRouter = router({
  // Tier is always derived from the user's Stripe-confirmed subscription.
  getMyTier: protectedProcedure.query(({ ctx }) => getAccess(ctx.user)),

  setUserRole: superAdminProcedure
    .input(z.object({ userId: z.number(), role: z.enum(["user", "admin", "super_admin"]) }))
    .mutation(async ({ input }) => {
      await updateUserRole(input.userId, input.role);
      return { success: true };
    }),
});
