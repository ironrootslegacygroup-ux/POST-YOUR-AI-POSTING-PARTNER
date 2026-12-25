/**
 * Smart CTA placement (opening / mid / end) per business + platform.
 * Prior = content type + platform + current Virality Core wording.
 * Explore every position early (min samples), then exploit the best measured one
 * while still testing another position ~1 in 5 videos. Never fixed.
 */
import { and, eq } from "drizzle-orm";
import { getDb } from "./db";
import { postPerformance, videoDrafts } from "../drizzle/schema";
import { engagementOf } from "./performance";

export type CtaPlacement = "open" | "mid" | "end";
export type PlatformVersion = "tiktok" | "reels";
export const PLACEMENTS: CtaPlacement[] = ["open", "mid", "end"];
export const VERSION_PLATFORMS: Record<PlatformVersion, string[]> = { tiktok: ["tiktok"], reels: ["instagram", "facebook"] };
const MIN_SAMPLES = 2;
const EXPLORE_RATE = 0.2;

type Stat = { n: number; mean: number };
export type CtaDecision = { placement: CtaPlacement; mode: "explore" | "exploit" | "test" | "prior"; reason: string; stats: Record<CtaPlacement, Stat> };

/** Content type + platform + core wording -> starting preference order. */
export function priorOrder(contentType: string, version: PlatformVersion, coreRules: string[]): CtaPlacement[] {
  const t = contentType.toLowerCase();
  const score: Record<CtaPlacement, number> = { open: 0, mid: 0, end: 1 };
  if (/food|truck|restaurant|cafe|bakery|taco|burger|kitchen|bbq|salsa/.test(t)) score.end += 1; // payoff first, then "come hungry"
  if (/shop|store|product|bottled|retail|ecommerce|apparel/.test(t)) score.mid += 1.2; // offer right after the product reveal
  if (/salon|studio|coach|service|clinic|fitness|gym|agency|consult|book/.test(t)) score.mid += 0.8;
  if (version === "tiktok") score.mid += 0.4; // TikTok drop-off is steep: don't make viewers wait
  else score.end += 0.3;
  for (const r of coreRules.map((x) => x.toLowerCase()).filter((x) => /\bcta\b|call to action/.test(x))) {
    if (/open|first \d|start|early/.test(r)) score.open += 1;
    if (/mid|middle|halfway/.test(r)) score.mid += 1;
    if (/final|end|last/.test(r)) score.end += 1;
  }
  return [...PLACEMENTS].sort((a, b) => score[b] - score[a]);
}

/** Measured results for this user's business on the version's platforms, grouped by placement. */
export async function placementStats(userId: number, business: string | undefined, version: PlatformVersion): Promise<Record<CtaPlacement, Stat>> {
  const out: Record<CtaPlacement, Stat> = { open: { n: 0, mean: 0 }, mid: { n: 0, mean: 0 }, end: { n: 0, mean: 0 } };
  const db = await getDb();
  if (!db) return out;
  const rows = await db.select().from(postPerformance).where(and(eq(postPerformance.userId, userId), eq(postPerformance.metricsStatus, "ok")));
  const mine = rows.filter((r) => VERSION_PLATFORMS[version].includes(r.platform));
  const all = mine.map((r) => engagementOf(r.metrics)).sort((a, b) => a - b);
  const median = all.length ? all[Math.floor(all.length / 2)] || 1 : 1;
  const sums: Record<CtaPlacement, number> = { open: 0, mid: 0, end: 0 };
  for (const r of mine) {
    if (!r.createdByPost || !r.editChoices || (business && r.business && r.business !== business)) continue;
    let p: unknown;
    try { p = (JSON.parse(r.editChoices) as { ctaPlacement?: string }).ctaPlacement; } catch { continue; }
    if (p !== "open" && p !== "mid" && p !== "end") continue;
    out[p].n++; sums[p] += engagementOf(r.metrics) / median;
  }
  for (const p of PLACEMENTS) out[p].mean = out[p].n ? Number((sums[p] / out[p].n).toFixed(3)) : 0;
  return out;
}

/** How often each placement was used in this user's recent edits (measured or not) — drives early rotation. */
export async function recentUses(userId: number, business: string | undefined, version: PlatformVersion): Promise<Record<CtaPlacement, number>> {
  const out: Record<CtaPlacement, number> = { open: 0, mid: 0, end: 0 };
  const db = await getDb();
  if (!db) return out;
  const rows = await db.select({ m: videoDrafts.generationMetadata, v: videoDrafts.platformVersion }).from(videoDrafts).where(eq(videoDrafts.userId, userId));
  for (const r of rows.slice(-40)) {
    const m = (typeof r.m === "string" ? JSON.parse(r.m) : r.m ?? {}) as { editChoices?: { ctaPlacement?: string; business?: string } };
    const ec = m.editChoices;
    if (!ec?.ctaPlacement || r.v !== version || (business && ec.business && ec.business !== business)) continue;
    if (ec.ctaPlacement in out) out[ec.ctaPlacement as CtaPlacement]++;
  }
  return out;
}

export function decide(stats: Record<CtaPlacement, Stat>, prior: CtaPlacement[], rand: () => number = Math.random, recent: Record<CtaPlacement, number> = { open: 0, mid: 0, end: 0 }): CtaDecision {
  const under = prior.filter((p) => stats[p].n < MIN_SAMPLES);
  if (under.length) {
    // Fewest measured posts first, then least recently tried, then the content/platform prior.
    const pick = [...under].sort((a, b) => stats[a].n - stats[b].n || recent[a] - recent[b] || prior.indexOf(a) - prior.indexOf(b))[0];
    const any = PLACEMENTS.some((p) => stats[p].n > 0);
    const tried = PLACEMENTS.some((p) => recent[p] > 0);
    return { placement: pick, mode: any || tried ? "explore" : "prior", stats, reason: any ? `testing ${pick} (only ${stats[pick].n} measured posts)` : tried ? `no measured posts yet — rotating to ${pick} (used ${recent[pick]}x recently)` : `first edit — starting with ${pick} for this content type/platform` };
  }
  const best = [...PLACEMENTS].sort((a, b) => stats[b].mean - stats[a].mean || prior.indexOf(a) - prior.indexOf(b))[0];
  if (rand() < EXPLORE_RATE) {
    const others = PLACEMENTS.filter((p) => p !== best);
    const pick = others[Math.floor(rand() * others.length) % others.length];
    return { placement: pick, mode: "test", stats, reason: `best is ${best} (${stats[best].mean}x); re-testing ${pick}` };
  }
  return { placement: best, mode: "exploit", stats, reason: `${best} performs best (${stats[best].mean}x baseline over ${stats[best].n} posts)` };
}

export async function chooseCtaPlacement(o: { userId?: number; business?: string; contentType: string; version: PlatformVersion; coreRules: string[] }): Promise<CtaDecision> {
  const prior = priorOrder(o.contentType, o.version, o.coreRules);
  const stats = o.userId ? await placementStats(o.userId, o.business, o.version) : { open: { n: 0, mean: 0 }, mid: { n: 0, mean: 0 }, end: { n: 0, mean: 0 } };
  const recent = o.userId ? await recentUses(o.userId, o.business, o.version) : undefined;
  return decide(stats, prior, Math.random, recent);
}

/** Owner report: what POST has learned per user/business/version. */
export async function placementLearning(): Promise<{ userId: number; business: string; version: PlatformVersion; best: CtaPlacement | null; stats: Record<CtaPlacement, Stat> }[]> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.select({ userId: postPerformance.userId, business: postPerformance.business }).from(postPerformance).where(eq(postPerformance.createdByPost, true));
  const keys = Array.from(new Set(rows.map((r) => `${r.userId}|${r.business ?? ""}`)));
  const out = [];
  for (const k of keys) {
    const [uid, business] = k.split("|");
    for (const version of ["tiktok", "reels"] as PlatformVersion[]) {
      const stats = await placementStats(Number(uid), business || undefined, version);
      const measured = PLACEMENTS.filter((p) => stats[p].n > 0);
      if (!measured.length) continue;
      const best = PLACEMENTS.every((p) => stats[p].n >= MIN_SAMPLES) ? [...PLACEMENTS].sort((a, b) => stats[b].mean - stats[a].mean)[0] : null;
      out.push({ userId: Number(uid), business: business || "(all)", version, best, stats });
    }
  }
  return out;
}
