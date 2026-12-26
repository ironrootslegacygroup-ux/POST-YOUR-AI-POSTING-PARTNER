/**
 * Brand Intelligence (smart onboarding + content intelligence).
 *
 * Brand memory holds three layers:
 *   - businesses[]       : the creator's business(es), parsed from their own words.
 *   - historicalBest     : what has worked for this creator / this type of creator.
 *   - viralBenchmark     : today's viral benchmarks for each niche (refreshed every 24h).
 *   - contentGap         : the hidden delta between the two (NEVER shown to the user).
 *
 * Guided Capture suggestions are generated from these layers so they're always
 * niche-specific and never generic — and content for different businesses is
 * kept strictly separate (a food-truck video never becomes a product video).
 */
import { invokeLLM } from "./_core/llm";
import { getLiveTrends } from "./virality";
import { getDb } from "./db";
import { coreMemories, socialConnections } from "../drizzle/schema";
import { eq } from "drizzle-orm";
import { buildNichePlaybook, blendWithOwn, DEFAULT_PLAYBOOK, type Playbook } from "./playbook";
import { ownResults, refreshPerformance } from "./performance";

export type Business = { name: string; type: string; niche: string; voice: string; audience: string; sells: string; goals: string };
export type ViralBenchmark = { niche: string; hooks: string[]; formats: string[]; topics: string[] };
export type BrandIntelligence = {
  businesses: Business[];
  historicalBest: { business: string; themes: string[]; bestHooks: string[] }[];
  viralBenchmark: ViralBenchmark[];
  contentGap: { business: string; gap: string }[]; // hidden from UI
  benchmarkUpdatedAt: string;
  handles: string[];
  description?: string;
  socialHandle?: string;
  goal?: string;
  editingPlaybooks?: Playbook[]; // one per business niche, refreshed with benchmarks
  metricsStatus?: string[];      // honest report of what performance data was accessible
};

function llmText(res: { choices?: Array<{ message?: { content?: unknown } }> }): string {
  const c = res.choices?.[0]?.message?.content;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((p) => (typeof p === "string" ? p : (p as { text?: string }).text ?? "")).join("");
  return "";
}

/** Parse the user's free-form self-description into one or more businesses. */
export async function parseDescription(description: string): Promise<Business[]> {
  try {
    const res = await invokeLLM({
      messages: [
        { role: "system", content: "You turn a creator's self-description into structured business profiles. A person may run MULTIPLE distinct businesses — list each one separately so their content never gets mixed. Output ONLY JSON." },
        { role: "user", content: `Creator's description: "${description.slice(0, 2000)}"\nExtract every distinct business/brand they operate.` },
      ],
      maxTokens: 900,
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "businesses", strict: true,
          schema: {
            type: "object",
            properties: {
              businesses: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    name: { type: "string" }, type: { type: "string" }, niche: { type: "string" },
                    voice: { type: "string" }, audience: { type: "string" }, sells: { type: "string" }, goals: { type: "string" },
                  },
                  required: ["name", "type", "niche", "voice", "audience", "sells", "goals"], additionalProperties: false,
                },
              },
            },
            required: ["businesses"], additionalProperties: false,
          },
        },
      },
    });
    const parsed = JSON.parse(llmText(res)) as { businesses: Business[] };
    return parsed.businesses ?? [];
  } catch { return []; }
}

/** Today's viral benchmarks per niche (uses the virality engine / live trends). */
export async function buildViralBenchmark(businesses: Business[]): Promise<ViralBenchmark[]> {
  const niches = Array.from(new Set(businesses.map((b) => b.niche).filter(Boolean)));
  const out: ViralBenchmark[] = [];
  for (const niche of niches) {
    try {
      const t = await getLiveTrends("TikTok", niche);
      out.push({ niche, hooks: t.viralFormats.slice(0, 5), formats: t.viralFormats, topics: t.trendingTopics });
    } catch {
      out.push({ niche, hooks: [], formats: [], topics: [] });
    }
  }
  return out;
}

/**
 * Historical best performers. Preferred source: the creator's PUBLIC profile
 * posts (view/like/comment counts need no special scope). When that data isn't
 * available (private profile / no connected handle), we infer the likely best
 * performers for this creator type from their description + niche.
 */
export async function inferHistoricalBest(businesses: Business[], handles: string[]): Promise<BrandIntelligence["historicalBest"]> {
  try {
    const res = await invokeLLM({
      messages: [
        { role: "system", content: "You identify what content historically performs best for a given type of creator. Output ONLY JSON." },
        { role: "user", content: `Businesses: ${JSON.stringify(businesses)}.\nConnected handles: ${handles.join(", ") || "none"}.\nFor EACH business, list the content themes and hook styles that historically perform best for that exact type of creator.` },
      ],
      maxTokens: 900,
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "historical", strict: true,
          schema: {
            type: "object",
            properties: {
              historicalBest: {
                type: "array",
                items: {
                  type: "object",
                  properties: { business: { type: "string" }, themes: { type: "array", items: { type: "string" } }, bestHooks: { type: "array", items: { type: "string" } } },
                  required: ["business", "themes", "bestHooks"], additionalProperties: false,
                },
              },
            },
            required: ["historicalBest"], additionalProperties: false,
          },
        },
      },
    });
    return (JSON.parse(llmText(res)) as { historicalBest: BrandIntelligence["historicalBest"] }).historicalBest ?? [];
  } catch { return []; }
}

/** Hidden content gap between historical best and today's viral benchmark. */
function computeGap(historical: BrandIntelligence["historicalBest"], benchmark: ViralBenchmark[], businesses: Business[]): BrandIntelligence["contentGap"] {
  return businesses.map((b) => {
    const h = historical.find((x) => x.business === b.name);
    const bm = benchmark.find((x) => x.niche === b.niche);
    const trending = bm ? bm.formats.filter((f) => !(h?.themes ?? []).some((t) => t.toLowerCase().includes(f.toLowerCase()))) : [];
    return { business: b.name, gap: trending.slice(0, 4).join("; ") };
  });
}

async function loadIntel(userId: number): Promise<BrandIntelligence | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select().from(coreMemories).where(eq(coreMemories.userId, userId)).limit(1);
  const raw = rows[0]?.brandIntelligence;
  if (!raw) return null;
  try { return JSON.parse(raw) as BrandIntelligence; } catch { return null; }
}

export { loadIntel };

async function saveIntel(userId: number, intel: BrandIntelligence): Promise<void> {
  const db = await getDb();
  if (!db) return;
  const primary = intel.businesses[0];
  const values = {
    niche: primary?.niche ?? null,
    brandVoice: primary?.voice ?? null,
    targetAudience: primary?.audience ?? null,
    contentGoals: intel.goal ?? primary?.goals ?? null,
    brandIntelligence: JSON.stringify(intel),
  };
  const existing = await db.select({ id: coreMemories.id }).from(coreMemories).where(eq(coreMemories.userId, userId)).limit(1);
  if (existing.length) await db.update(coreMemories).set(values).where(eq(coreMemories.userId, userId));
  else await db.insert(coreMemories).values({ userId, ...values });
}

async function getHandles(userId: number): Promise<string[]> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.select().from(socialConnections).where(eq(socialConnections.userId, userId));
  return rows.map((r) => r.accountHandle).filter((h): h is string => !!h);
}

/** Full build from a self-description and/or connected social handles. */
export async function buildBrandIntelligence(userId: number, opts: { description?: string; socialHandle?: string }): Promise<BrandIntelligence> {
  const connected = await getHandles(userId);
  const handles = Array.from(new Set([...(opts.socialHandle ? [opts.socialHandle.replace(/^@/, "").trim()] : []), ...connected].filter(Boolean)));
  const prev = await loadIntel(userId);
  let businesses: Business[] = [];
  if (opts.description && opts.description.trim()) businesses = await parseDescription(opts.description);
  if (businesses.length === 0 && prev) businesses = prev.businesses;
  const [viralBenchmark, historicalBest] = await Promise.all([
    buildViralBenchmark(businesses),
    inferHistoricalBest(businesses, handles),
  ]);
  const intel: BrandIntelligence = {
    businesses,
    historicalBest,
    viralBenchmark,
    contentGap: computeGap(historicalBest, viralBenchmark, businesses),
    benchmarkUpdatedAt: new Date().toISOString(),
    handles,
    description: opts.description?.trim() || prev?.description,
    socialHandle: opts.socialHandle !== undefined ? opts.socialHandle.replace(/^@/, "").trim() : prev?.socialHandle,
    goal: prev?.goal,
    editingPlaybooks: await buildPlaybooks(userId, businesses, viralBenchmark),
    metricsStatus: prev?.metricsStatus,
  };
  await saveIntel(userId, intel);
  return intel;
}

/** Editing playbook per business niche: niche analysis blended with the creator's own measured wins. */
export async function buildPlaybooks(userId: number, businesses: Business[], benchmark: ViralBenchmark[]): Promise<Playbook[]> {
  const out: Playbook[] = [];
  for (const b of businesses) {
    if (out.some((p) => p.niche === b.niche)) continue;
    const bm = benchmark.find((x) => x.niche === b.niche);
    const niche = await buildNichePlaybook(b.niche || b.type, bm?.formats ?? []);
    out.push(blendWithOwn(niche, await ownResults(userId, b.name)));
  }
  return out;
}

/** The playbook for the business a clip belongs to (used automatically by every edit). */
export function playbookPicker(intel: BrandIntelligence | null): (business: string) => Playbook {
  return (business: string) => {
    const b = intel?.businesses.find((x) => x.name.toLowerCase() === business.toLowerCase()) ?? intel?.businesses[0];
    return intel?.editingPlaybooks?.find((p) => p.niche === (b?.niche || b?.type)) ?? intel?.editingPlaybooks?.[0] ?? { ...DEFAULT_PLAYBOOK, niche: b?.niche ?? "general" };
  };
}

/** Refresh ONLY the viral-benchmark + gap layers (24h cron). Keeps businesses/history. */
export async function refreshViralBenchmarks(userId: number): Promise<boolean> {
  const intel = await loadIntel(userId);
  if (!intel || intel.businesses.length === 0) return false;
  const viralBenchmark = await buildViralBenchmark(intel.businesses);
  intel.viralBenchmark = viralBenchmark;
  intel.contentGap = computeGap(intel.historicalBest, viralBenchmark, intel.businesses);
  // Same pass: refresh measured metrics, then the editing playbook that uses them.
  intel.metricsStatus = await refreshPerformance(userId).catch((e) => [`metrics refresh failed: ${e instanceof Error ? e.message : e}`]);
  intel.editingPlaybooks = await buildPlaybooks(userId, intel.businesses, viralBenchmark);
  intel.benchmarkUpdatedAt = new Date().toISOString();
  await saveIntel(userId, intel);
  return true;
}

/** Refresh benchmarks for every user whose benchmark layer is >24h old. */
export async function refreshAllStaleBenchmarks(): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const rows = await db.select().from(coreMemories);
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  let n = 0;
  const profiles: unknown[] = [];
  for (const r of rows) {
    if (!r.brandIntelligence) continue;
    try {
      const intel = JSON.parse(r.brandIntelligence) as BrandIntelligence;
      if (!intel.benchmarkUpdatedAt || new Date(intel.benchmarkUpdatedAt).getTime() < cutoff) {
        if (await refreshViralBenchmarks(r.userId)) {
          n++;
          const fresh = await loadIntel(r.userId);
          profiles.push({
            userId: r.userId,
            playbooks: (fresh?.editingPlaybooks ?? []).map((p) => ({
              niche: p.niche, avgShotSec: p.avgShotSec, transitions: p.transitions, textAnimation: p.textAnimation, introSec: p.introSec,
              beatSync: p.beatSync, musicMood: p.musicMood, targetLengthSec: p.targetLengthSec, evidence: p.evidence, notes: p.notes,
            })),
          });
        }
      }
    } catch { /* skip */ }
  }
  // Silent for users; summary goes to the owner-only engine report.
  const { saveReport } = await import("./weeklyMetrics");
  await saveReport("daily_niche", { profilesRefreshed: n, source: "AI niche trend analysis (no web-search API configured)", profiles }).catch(() => {});
  return n;
}

/** Silently update the creator's current goal (no rebuild). */
export async function setGoal(userId: number, goal: string): Promise<void> {
  const intel = await loadIntel(userId);
  if (!intel) return;
  intel.goal = goal;
  await saveIntel(userId, intel);
}
