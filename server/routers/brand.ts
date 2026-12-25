import { VERSION_PLATFORMS, type PlatformVersion } from "../ctaPlacement";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure, router } from "../_core/trpc";
import { invokeLLM } from "../_core/llm";
import { getDb, getVideoDraft } from "../db";
import { socialConnections } from "../../drizzle/schema";
import { eq } from "drizzle-orm";
import { buildBrandIntelligence, refreshViralBenchmarks, loadIntel, setGoal } from "../brandIntel";

async function connectedCount(userId: number): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const rows = await db.select().from(socialConnections).where(eq(socialConnections.userId, userId));
  return rows.filter((r) => r.isActive !== false).length;
}

/** Uses the description + all connected handles to pick the account a video belongs to. */
export async function recommendAccount(userId: number, draftId: number) {
  const db = await getDb();
  const accountsRaw = db ? await db.select().from(socialConnections).where(eq(socialConnections.userId, userId)) : [];
  const draft = await getVideoDraft(draftId, userId);
  if (!draft) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
  // TikTok version -> TikTok accounts only; Reels version -> Instagram + Facebook accounts only.
  const allowed = draft.platformVersion ? VERSION_PLATFORMS[draft.platformVersion as PlatformVersion] : null;
  const accounts = accountsRaw.filter((a) => a.isActive !== false && (!allowed || allowed.includes(a.platform))).map((a) => ({ id: a.id, platform: a.platform, handle: (a.accountHandle ?? a.accountName ?? a.platform).replace(/^@/, "") }));
  if (accounts.length <= 1) return { accounts, recommendedIndex: 0 };
  const caption = draft.caption || draft.script || "";
  const intel = await loadIntel(userId);
  let recommendedIndex = 0;
  try {
    const res = await invokeLLM({
      messages: [
        { role: "system", content: "Pick which connected social account a video belongs to, based on the creator's businesses and the video caption. Output ONLY JSON {index:number}." },
        { role: "user", content: `Creator description: "${(intel?.description ?? "").slice(0, 800)}"\nBusinesses: ${JSON.stringify(intel?.businesses ?? [])}\nAccounts: ${accounts.map((a, i) => `${i}:${a.platform}/@${a.handle}`).join(", ")}\nVideo caption: "${caption.slice(0, 400)}"\nReturn the 0-based index of the best-matching account.` },
      ],
      maxTokens: 50,
      response_format: { type: "json_schema", json_schema: { name: "pick", strict: true, schema: { type: "object", properties: { index: { type: "number" } }, required: ["index"], additionalProperties: false } } },
    });
    const c = res.choices?.[0]?.message?.content;
    const idx = JSON.parse(typeof c === "string" ? c : "{}").index;
    if (Number.isInteger(idx) && idx >= 0 && idx < accounts.length) recommendedIndex = idx;
  } catch { /* fallback to 0 */ }
  return { accounts, recommendedIndex };
}

export const brandRouter = router({
  // Lightweight status for gating Guided Capture. Never exposes gap/score.
  status: protectedProcedure.query(async ({ ctx }) => {
    const intel = await loadIntel(ctx.user.id);
    return {
      hasBrand: !!intel && (intel.businesses.length > 0 || !!intel.description),
      businesses: intel?.businesses.map((b) => ({ name: b.name, type: b.type, niche: b.niche })) ?? [],
      connectedSocials: await connectedCount(ctx.user.id),
      benchmarkUpdatedAt: intel?.benchmarkUpdatedAt ?? null,
    };
  }),

  // Editable brand settings: description + handle + goal.
  profile: protectedProcedure.query(async ({ ctx }) => {
    const intel = await loadIntel(ctx.user.id);
    return { description: intel?.description ?? "", socialHandle: intel?.socialHandle ?? intel?.handles?.[0] ?? "", goal: intel?.goal ?? "" };
  }),

  setGoal: protectedProcedure
    .input(z.object({ goal: z.string().min(1).max(120) }))
    .mutation(async ({ ctx, input }) => { await setGoal(ctx.user.id, input.goal); return { ok: true }; }),

  // Build brand memory from the creator's free-form self-description (+ optional handle).
  buildFromDescription: protectedProcedure
    .input(z.object({ description: z.string().min(10).max(4000), socialHandle: z.string().max(120).optional() }))
    .mutation(async ({ ctx, input }) => {
      const intel = await buildBrandIntelligence(ctx.user.id, { description: input.description, socialHandle: input.socialHandle });
      return { businesses: intel.businesses.map((b) => ({ name: b.name, type: b.type, niche: b.niche })) };
    }),

  // Before publishing: use the description + all connected handles to decide
  // which account the video belongs to. Returns all accounts + a recommendation.
  matchTargetHandle: protectedProcedure
    .input(z.object({ draftId: z.number() }))
    .query(({ ctx, input }) => recommendAccount(ctx.user.id, input.draftId)),

  // Silently (re)build intelligence from connected social accounts.
  syncFromSocial: protectedProcedure.mutation(async ({ ctx }) => {
    const count = await connectedCount(ctx.user.id);
    if (count === 0) return { synced: false, reason: "no_social" };
    const existing = await loadIntel(ctx.user.id);
    if (existing && existing.businesses.length > 0) {
      await refreshViralBenchmarks(ctx.user.id);
    } else {
      await buildBrandIntelligence(ctx.user.id, {});
    }
    return { synced: true };
  }),
});
