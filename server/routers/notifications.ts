import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import { protectedProcedure, router } from "../_core/trpc";
import { getDb } from "../db";
import { notifications } from "../../drizzle/schema";

export const notificationsRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    const d = await getDb();
    if (!d) return [];
    return d.select().from(notifications).where(eq(notifications.userId, ctx.user.id)).orderBy(desc(notifications.id)).limit(30);
  }),
  markAllRead: protectedProcedure.mutation(async ({ ctx }) => {
    const d = await getDb();
    await d?.update(notifications).set({ read: true }).where(and(eq(notifications.userId, ctx.user.id), eq(notifications.read, false)));
    return { success: true };
  }),
  markRead: protectedProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
    const d = await getDb();
    await d?.update(notifications).set({ read: true }).where(and(eq(notifications.id, input.id), eq(notifications.userId, ctx.user.id)));
    return { success: true };
  }),
});
