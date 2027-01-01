/**
 * Weekly metrics scan -> Virality Core self-rewrite.
 * 1) Refresh real metrics for every connected TikTok/Instagram account (permitted access only).
 * 2) For each Core rule, compare measured performance of POST videos that applied it vs. the rest.
 * 3) Rewrite the Core (replace, not append): keep + sharpen strong rules, refine/replace weak ones,
 *    merge duplicates. Performance-driven changes only where there is enough evidence.
 * Results go to engine_reports (visible only on the owner's Virality Engine page).
 */
import { eq, sql } from "drizzle-orm";
import { getDb } from "./db";
import { postPerformance, socialConnections, viralityCoreRules } from "../drizzle/schema";
import { refreshPerformance, engagementOf } from "./performance";
import { invokeLLM } from "./_core/llm";
import { recordChange } from "./engineChanges";

const MIN_SAMPLES = 3;      // per-rule evidence needed before performance drives a change
const MAX_RULES = 20;       // the core stays lean

export async function saveReport(kind: "weekly_metrics" | "daily_niche", summary: unknown) {
  const db = await getDb();
  await db?.execute(sql`insert into engine_reports (kind, summary) values (${kind}, ${JSON.stringify(summary)})`);
}

export async function latestReports(): Promise<{ kind: string; summary: unknown; createdAt: number }[]> {
  const db = await getDb();
  if (!db) return [];
  const { rows } = (await db.execute(sql`select kind, summary, "createdAt" from engine_reports where id in (select max(id) from engine_reports group by kind)`)) as unknown as { rows: { kind: string; summary: unknown; createdAt: Date }[] };
  return rows.map((r) => ({ kind: r.kind, summary: (typeof r.summary === "string" ? JSON.parse(r.summary) : r.summary), createdAt: new Date(r.createdAt).getTime() }));
}

type RuleStat = { id: number; rule: string; samples: number; lift: number | null; verdict: "strong" | "weak" | "neutral" | "insufficient" };

export async function runWeeklyMetricsScan() {
  const db = await getDb();
  if (!db) return;
  // 1) Metrics refresh for every user with a connected account.
  const users = await db.selectDistinct({ userId: socialConnections.userId }).from(socialConnections);
  const access: string[] = [];
  for (const u of users) access.push(...(await refreshPerformance(u.userId).catch((e) => [`user ${u.userId}: ${e instanceof Error ? e.message : e}`])));

  // 2) Rule-level correlation on POST-created videos with real metrics.
  const rows = (await db.select().from(postPerformance).where(eq(postPerformance.metricsStatus, "ok"))).filter((r) => r.createdByPost && r.editChoices);
  const vids = rows.map((r) => {
    const ec = JSON.parse(r.editChoices as string) as { rulesApplied?: number[] };
    return { rules: new Set(ec.rulesApplied ?? []), eng: engagementOf(r.metrics) };
  }).filter((v) => v.rules.size > 0);
  const overall = vids.length ? vids.reduce((s, v) => s + v.eng, 0) / vids.length : 0;
  const rules = await db.select().from(viralityCoreRules).where(eq(viralityCoreRules.isActive, true));
  const stats: RuleStat[] = rules.map((r) => {
    const withR = vids.filter((v) => v.rules.has(r.id));
    const without = vids.filter((v) => !v.rules.has(r.id));
    if (withR.length < MIN_SAMPLES || overall === 0) return { id: r.id, rule: r.rule, samples: withR.length, lift: null, verdict: "insufficient" as const };
    const a = withR.reduce((s, v) => s + v.eng, 0) / withR.length;
    const b = without.length ? without.reduce((s, v) => s + v.eng, 0) / without.length : overall;
    const lift = b > 0 ? a / b - 1 : 0;
    return { id: r.id, rule: r.rule, samples: withR.length, lift: Number(lift.toFixed(2)), verdict: lift >= 0.15 ? "strong" as const : lift <= -0.15 ? "weak" as const : "neutral" as const };
  });

  // 3) Rewrite (replace, not append).
  let rewrite: { rules: { rule: string; category: string; from: number[]; change: string }[] } = { rules: [] };
  try {
    const res = await invokeLLM({ model: "claude-haiku-4-5",
      messages: [
        { role: "system", content: `You maintain POST's Virality Core: a LEAN mandatory editing checklist for short-form video (max ${MAX_RULES} rules). Rewrite it as a whole — never just append. Merge duplicates and near-duplicates. Rules marked "strong" stay (sharpen wording if useful). Rules marked "weak" must be refined or replaced with a better technique. "neutral"/"insufficient" rules stay unless they duplicate another. Each rule must be achievable by a renderer that supports: cuts/jump cuts, punch-in zooms, xfade transitions, beat-synced cuts, timed text beats, note-style cards, reaction captions, a pinned label, an opening flash, an end prompt in the final 3s, a CTA card whose position (opening/mid/end) POST picks automatically per business+platform (never write a rule fixing the CTA position), background music. Output ONLY JSON.` },
        { role: "user", content: `Current core with measured evidence (lift = engagement vs videos without the rule):\n${stats.map((s) => `#${s.id} [${s.verdict}${s.lift !== null ? ` lift ${s.lift}` : ""}, n=${s.samples}] ${s.rule}`).join("\n")}\n\nReturn rules: [{rule, category (hook|pacing|retention|format|captions|engagement|structure), from: [ids it came from, [] if new], change: "kept"|"sharpened"|"merged"|"refined"|"replaced"|"new"}]` },
      ],
      maxTokens: 3500,
      response_format: { type: "json_schema", json_schema: { name: "core", strict: true, schema: { type: "object", additionalProperties: false, required: ["rules"], properties: { rules: { type: "array", items: { type: "object", additionalProperties: false, required: ["rule", "category", "from", "change"], properties: { rule: { type: "string" }, category: { type: "string" }, from: { type: "array", items: { type: "number" } }, change: { type: "string" } } } } } } } },
    });
    const c = res.choices?.[0]?.message?.content;
    rewrite = JSON.parse(typeof c === "string" ? c : "{}");
  } catch (e) { console.warn("[weekly] rewrite failed:", e); }

  const next = (rewrite.rules ?? []).filter((r) => r.rule?.trim()).slice(0, MAX_RULES);
  let applied = false;
  if (next.length >= 6) {
    const counts = next.reduce<Record<string, number>>((a, r) => ({ ...a, [r.change]: (a[r.change] ?? 0) + 1 }), {});
    await recordChange("weekly_rewrite", `Weekly results review: ${rules.length} → ${next.length} rules (${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(", ")})`,
      `Measured ${vids.length} POST videos; rules with ≥${MIN_SAMPLES} samples were judged on real engagement lift.`, async () => {
        await db.update(viralityCoreRules).set({ isActive: false }).where(eq(viralityCoreRules.isActive, true));
        for (const r of next) await db.insert(viralityCoreRules).values({ rule: r.rule.trim(), category: r.category.slice(0, 32), isActive: false /* quarantined: scan/proposal/rewrite rules never auto-feed edits; promote to source=core with measured evidence to activate */, source: "evolved" });
      });
    applied = true;
  }
  const { placementLearning } = await import("./ctaPlacement");
  await saveReport("weekly_metrics", {
    ctaLearning: await placementLearning().catch(() => []),
    accountsChecked: access, measuredVideos: vids.length, minSamplesPerRule: MIN_SAMPLES,
    ruleStats: stats.map(({ id, samples, lift, verdict }) => ({ id, samples, lift, verdict })),
    rewrite: applied ? { before: rules.length, after: next.length, changes: next.map((r) => ({ change: r.change, from: r.from, rule: r.rule })) } : { skipped: "rewrite unavailable — core left unchanged" },
  });
}
