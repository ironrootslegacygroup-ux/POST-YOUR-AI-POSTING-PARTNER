/**
 * Self-Evolving Virality Engine (P6).
 *
 * Honest, non-magical implementation:
 *  - A permanent "virality core" of rules that always work (viralityCoreRules).
 *  - A scan (LLM + live trends) that studies current winning formats / competitor
 *    tactics and produces REVIEWABLE proposed upgrades (viralityProposals).
 *  - Humans (admins) apply or dismiss proposals; applied rules join the core as
 *    `source = "evolved"`. The core never bloats — only what proves out is kept.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure, router } from "../_core/trpc";

/** The Virality Engine belongs to ONE account (by email). Everyone else gets "not found". */
export const canUseEngine = (email: string | null | undefined) => {
  const owner = (process.env.VIRALITY_ENGINE_OWNER_EMAIL ?? "").trim().toLowerCase();
  return !!owner && (email ?? "").trim().toLowerCase() === owner;
};
const engineProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (!canUseEngine(ctx.user.email)) throw new TRPCError({ code: "NOT_FOUND", message: "Not found" });
  return next();
});
import { invokeLLM } from "../_core/llm";
import { getLiveTrends } from "../virality";
import { getDb } from "../db";
import { viralityCoreRules, viralityProposals } from "../../drizzle/schema";
import { desc, eq } from "drizzle-orm";
import { isSuperAdmin } from "../_core/security";
import { scanAndCreateProposals } from "../viralityScan";
import { listChanges, recordChange, undoChange } from "../engineChanges";

function canManage(user: { role?: string }): boolean {
  return isSuperAdmin(user as never) || user.role === "admin" || user.role === "super_admin";
}

function llmText(res: { choices?: Array<{ message?: { content?: unknown } }> }): string {
  const c = res.choices?.[0]?.message?.content;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((p) => (typeof p === "string" ? p : (p as { text?: string }).text ?? "")).join("");
  return "";
}

export const viralityEngineRouter = router({
  reports: engineProcedure.query(async () => (await import("../weeklyMetrics")).latestReports()),
  ctaLearning: engineProcedure.query(async () => (await import("../ctaPlacement")).placementLearning()),

  access: protectedProcedure.query(({ ctx }) => ({ allowed: canUseEngine(ctx.user.email) })),

  // Auto-refresh status; first load seeds a scan automatically.
  status: engineProcedure.query(async () => {
    const { ensureViralityFresh, lastScanAt, isScanning } = await import("../viralityScan");
    await ensureViralityFresh("page");
    const last = await lastScanAt();
    return { lastScanAt: last ? last.getTime() : null, scanning: isScanning() };
  }),

  getCore: engineProcedure.query(async () => {
    const db = await getDb();
    if (!db) return [];
    return db.select().from(viralityCoreRules).where(eq(viralityCoreRules.isActive, true)).orderBy(desc(viralityCoreRules.weight));
  }),

  listProposals: engineProcedure.query(async () => {
    const db = await getDb();
    if (!db) return [];
    return db.select().from(viralityProposals).orderBy(desc(viralityProposals.createdAt)).limit(50);
  }),

  // Scan trending formats / competitor tactics -> produce reviewable proposals.
  runScan: engineProcedure.mutation(async ({ ctx }) => {
    if (!canManage(ctx.user)) throw new TRPCError({ code: "FORBIDDEN", message: "Admins only." });
    const created = await scanAndCreateProposals();
    return { created };
  }),

  applyProposal: engineProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      if (!canManage(ctx.user)) throw new TRPCError({ code: "FORBIDDEN", message: "Admins only." });
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "DB unavailable" });
      const rows = await db.select().from(viralityProposals).where(eq(viralityProposals.id, input.id)).limit(1);
      const p = rows[0];
      if (!p) throw new TRPCError({ code: "NOT_FOUND", message: "Proposal not found" });
      if (p.status !== "pending") throw new TRPCError({ code: "BAD_REQUEST", message: "This suggestion was already handled." });
      await recordChange("proposal", `Added: ${p.title}`, p.rationale ?? "Approved suggestion", async () => {
        await db.insert(viralityCoreRules).values({ rule: p.proposedRule, category: p.category, weight: 60, source: "evolved", isActive: false /* quarantined: scan/proposal/rewrite rules never auto-feed edits; promote to source=core with measured evidence to activate */ });
      });
      await db.update(viralityProposals).set({ status: "applied", reviewedAt: new Date() }).where(eq(viralityProposals.id, input.id));
      return { success: true };
    }),

  changes: engineProcedure.query(() => listChanges()),

  undoChange: engineProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      if (!canManage(ctx.user)) throw new TRPCError({ code: "FORBIDDEN", message: "Admins only." });
      try { await undoChange(input.id); } catch (e) { throw new TRPCError({ code: "BAD_REQUEST", message: (e as Error).message }); }
      return { success: true };
    }),

  dismissProposal: engineProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      if (!canManage(ctx.user)) throw new TRPCError({ code: "FORBIDDEN", message: "Admins only." });
      const db = await getDb();
      if (!db) return { success: false };
      await db.update(viralityProposals).set({ status: "dismissed", reviewedAt: new Date() }).where(eq(viralityProposals.id, input.id));
      return { success: true };
    }),
});
