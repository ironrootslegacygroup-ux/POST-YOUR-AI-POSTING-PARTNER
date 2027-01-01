import { sql } from "drizzle-orm";
/**
 * Background jobs invoked by platform crons (see /app/.emergent/crons.yml):
 *  - scanAndCreateProposals: the self-evolving virality engine's scheduled scan.
 *  - purgeExpiredConversations: drop POST Coach conversation memory older than 24h.
 */
import { invokeLLM } from "./_core/llm";
import { getLiveTrends } from "./virality";
import { getDb } from "./db";
import { viralityCoreRules, viralityProposals, chatMessages } from "../drizzle/schema";
import { eq, lt } from "drizzle-orm";

function llmText(res: { choices?: Array<{ message?: { content?: unknown } }> }): string {
  const c = res.choices?.[0]?.message?.content;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((p) => (typeof p === "string" ? p : (p as { text?: string }).text ?? "")).join("");
  return "";
}

export async function scanAndCreateProposals(): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const current = await db.select({ rule: viralityCoreRules.rule }).from(viralityCoreRules).where(eq(viralityCoreRules.isActive, true));
  let trendLine = "general best practices";
  try {
    const t = await getLiveTrends("TikTok", "general");
    trendLine = `topics: ${t.trendingTopics.join(", ")} | formats: ${t.viralFormats.join(", ")}`;
  } catch { /* optional */ }
  const res = await invokeLLM({ model: "claude-haiku-4-5",
    messages: [
      { role: "system", content: "You are the POST self-evolving virality engine. Study what competing tools and creators do that outperforms the current playbook and propose upgrades. Output ONLY JSON." },
      { role: "user", content: `Current virality core:\n${current.map((r) => "- " + r.rule).join("\n")}\nTrending now: ${trendLine}.\nIdentify up to 3 NEW tactics/formats that currently outperform the core, each with a competitor signal, and propose a concrete rule upgrade. Do not repeat existing rules.` },
    ],
    maxTokens: 1000,
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "proposals", strict: true,
        schema: {
          type: "object",
          properties: {
            proposals: {
              type: "array",
              items: {
                type: "object",
                properties: { title: { type: "string" }, rationale: { type: "string" }, proposedRule: { type: "string" }, category: { type: "string" }, competitorSignal: { type: "string" } },
                required: ["title", "rationale", "proposedRule", "category", "competitorSignal"], additionalProperties: false,
              },
            },
          },
          required: ["proposals"], additionalProperties: false,
        },
      },
    },
  });
  let parsed: { proposals: { title: string; rationale: string; proposedRule: string; category: string; competitorSignal: string }[] };
  try { parsed = JSON.parse(llmText(res)); } catch { parsed = { proposals: [] }; }
  if (parsed.proposals.length > 0) {
    await db.insert(viralityProposals).values(parsed.proposals.map((p) => ({
      title: p.title, rationale: p.rationale, proposedRule: p.proposedRule, category: p.category, competitorSignal: p.competitorSignal, status: "pending" as const,
    })));
  }
  return parsed.proposals.length;
}

export async function purgeExpiredConversations(): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const r = await db.delete(chatMessages).where(lt(chatMessages.createdAt, cutoff));
  return (r as unknown as { rowCount?: number })?.rowCount ?? 0;
}

// ── Automatic refresh: first scan on first load, then every 24h (cron + self-heal) ──
let scanning = false;
export const isScanning = () => scanning;

export async function lastScanAt(): Promise<Date | null> {
  const db = await getDb();
  if (!db) return null;
  const { rows } = (await db.execute(sql`select max("ranAt") as t from virality_scans`)) as unknown as { rows: { t: Date | null }[] };
  return rows?.[0]?.t ? new Date(rows[0].t) : null;
}

/** Runs a scan in the background if none has run in the last 24h (or force). Never blocks the caller. */
export async function ensureViralityFresh(trigger: "boot" | "page" | "cron", force = false): Promise<void> {
  if (scanning) return;
  const last = await lastScanAt().catch(() => null);
  if (!force && last && Date.now() - last.getTime() < 23.5 * 3600_000) return;
  scanning = true;
  void (async () => {
    try {
      const created = await scanAndCreateProposals();
      const db = await getDb();
      await db?.execute(sql`insert into virality_scans (created, \`trigger\`) values (${created}, ${trigger})`);
    } catch (e) {
      console.warn("[virality] auto scan failed:", e);
    } finally { scanning = false; }
  })();
}
