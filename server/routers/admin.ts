import { z } from "zod";
import { getAllUsers, getSecurityAuditLogs, getBlockedEntities, unblockEntity } from "../db";
import { adminProcedure, router, superAdminProcedure } from "../_core/trpc";

export const adminRouter = router({
  listUsers: adminProcedure.query(async () => {
    return getAllUsers();
  }),

  // ── Security Panel — super_admin only ─────────────────────────────────────
  getSecurityLogs: superAdminProcedure
    .input(z.object({ limit: z.number().min(1).max(500).default(100) }))
    .query(async ({ input }) => {
      return getSecurityAuditLogs(input.limit);
    }),

  getBlockedEntities: superAdminProcedure.query(async () => {
    return getBlockedEntities();
  }),

  unblockEntity: superAdminProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      await unblockEntity(input.id);
      return { success: true };
    }),
});
