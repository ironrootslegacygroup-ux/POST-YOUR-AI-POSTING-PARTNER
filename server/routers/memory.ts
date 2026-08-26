/**
 * Core Memory Router
 *
 * Manages the per-user AI memory profile that personalizes all AI generation.
 * The Core Memory is seeded from the onboarding interview and can be updated
 * at any time. It is injected into every AI generation call and chat session.
 */
import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { getDb } from "../db";
import { coreMemories } from "../../drizzle/schema";
import { eq } from "drizzle-orm";

export const memoryRouter = router({
  /**
   * Get the current user's Core Memory profile.
   */
  get: protectedProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    if (!db) return null;
    const rows = await db.select().from(coreMemories).where(eq(coreMemories.userId, ctx.user.id)).limit(1);
    return rows[0] ?? null;
  }),

  /**
   * Upsert the user's Core Memory profile.
   * Called after onboarding and whenever the user updates their brand profile.
   */
  upsert: protectedProcedure
    .input(z.object({
      niche: z.string().max(500).optional(),
      brandVoice: z.string().max(2000).optional(),
      targetAudience: z.string().max(1000).optional(),
      contentGoals: z.string().max(1000).optional(),
      preferredFormats: z.string().max(500).optional(),
      avoidTopics: z.string().max(500).optional(),
      topPerformingThemes: z.string().max(1000).optional(),
      customContext: z.string().max(2000).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new Error("Database unavailable");

      const existing = await db.select({ id: coreMemories.id }).from(coreMemories)
        .where(eq(coreMemories.userId, ctx.user.id)).limit(1);

      if (existing.length > 0) {
        await db.update(coreMemories).set({ ...input }).where(eq(coreMemories.userId, ctx.user.id));
      } else {
        await db.insert(coreMemories).values({ userId: ctx.user.id, ...input });
      }
      const rows = await db.select().from(coreMemories).where(eq(coreMemories.userId, ctx.user.id)).limit(1);
      return rows[0];
    }),

  /**
   * Sync Core Memory from the brand profile after onboarding completes.
   * Called automatically by the onboarding router on completion.
   */
  syncFromBrandProfile: protectedProcedure
    .input(z.object({
      niche: z.string().optional(),
      brandVoice: z.string().optional(),
      targetAudience: z.string().optional(),
      contentGoals: z.string().optional(),
      platformPreferences: z.array(z.string()).optional(),
      styleKeywords: z.string().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) return { success: false };

      const memoryData = {
        niche: input.niche,
        brandVoice: input.brandVoice,
        targetAudience: input.targetAudience,
        contentGoals: input.contentGoals,
        preferredFormats: input.platformPreferences?.join(", "),
        customContext: input.styleKeywords ? `Style keywords: ${input.styleKeywords}` : undefined,
      };

      const existing = await db.select({ id: coreMemories.id }).from(coreMemories)
        .where(eq(coreMemories.userId, ctx.user.id)).limit(1);

      if (existing.length > 0) {
        await db.update(coreMemories).set(memoryData).where(eq(coreMemories.userId, ctx.user.id));
      } else {
        await db.insert(coreMemories).values({ userId: ctx.user.id, ...memoryData });
      }
      return { success: true };
    }),
});

