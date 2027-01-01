/**
 * Dedicated Post agent — layered memory loader (Step 1, Dec 31 2026).
 *
 * Priority order, assembled for every agent call:
 *  1. Protected core — 7 canonical craft rules + classifier-approved
 *     source="core" DB rules (via loadCoreRules; evolved/trend rules are
 *     quarantined there and never reach the agent).
 *  2. Personal layer — this creator's measured baselines/manual baseline
 *     plus brand memory. Private per user, never pooled into prompts.
 *  3. Testing layer — hypotheses only. Excluded from coach/copy/edit;
 *     surfaced only in owner Engine mode, labeled unproven.
 *  4. Session — ephemeral (today's chat/draft), supplied by the caller.
 *
 * No trend block and no hardcoded hook database: nothing here presents
 * unmeasured claims as data.
 */
import { eq } from "drizzle-orm";
import { coreMemories } from "../../drizzle/schema";
import { getDb } from "../db";
import { loadCoreRules } from "../coreEnforce";
import { loadPersonalLayer } from "../personalLayer";
import { MODE_CONTRACTS, POST_IDENTITY, type AgentMode } from "./identity";

export interface AgentContextParts {
  coreBlock: string;
  personalBlock: string;
  testingBlock: string;
  sessionBlock: string;
}

/** Pure assembly — layer order is the contract. Testing only in Engine mode. */
export function assemblePrompt(mode: AgentMode, parts: AgentContextParts): string {
  const sections = [
    POST_IDENTITY,
    parts.coreBlock,
    parts.personalBlock,
    mode === "engine" ? parts.testingBlock : "",
    parts.sessionBlock,
    mode === "edit" ? "" : MODE_CONTRACTS[mode],
  ];
  return sections.filter((s) => s && s.trim()).join("\n\n");
}

export function coreBlockFromRules(rules: { rule: string; category?: string | null }[]): string {
  if (!rules.length) return "";
  return [
    "## Protected core (craft rules — never auto-changed, evidence-backed promotion only)",
    ...rules.map((r) => `- ${r.rule}`),
  ].join("\n");
}

async function loadBrandBlock(userId: number): Promise<string> {
  const db = await getDb();
  if (!db) return "";
  const rows = await db.select().from(coreMemories).where(eq(coreMemories.userId, userId)).limit(1);
  const mem = rows[0];
  if (!mem) return "";
  let intelBlock = "";
  try {
    const intel = mem.brandIntelligence
      ? (JSON.parse(mem.brandIntelligence) as {
          description?: string;
          goal?: string;
          businesses?: { name: string; type: string; niche: string; sells: string }[];
        })
      : null;
    if (intel) {
      intelBlock = `
- In their own words: ${intel.description ?? "n/a"}
- Current goal: ${intel.goal ?? mem.contentGoals ?? "n/a"}
- Businesses (keep content for each strictly separate — never mix): ${(intel.businesses ?? []).map((b) => `${b.name} (${b.type}, ${b.niche}, sells ${b.sells})`).join("; ") || "n/a"}`;
    }
  } catch {
    intelBlock = "";
  }
  return `## Brand memory for this creator
- Niche: ${mem.niche ?? "not set"}
- Brand Voice: ${mem.brandVoice ?? "not set"}
- Target Audience: ${mem.targetAudience ?? "not set"}
- Content Goals: ${mem.contentGoals ?? "not set"}
- Preferred Formats: ${mem.preferredFormats ?? "not set"}
- Topics to Avoid: ${mem.avoidTopics ?? "none"}
- Top Performing Themes: ${mem.topPerformingThemes ?? "not yet tracked"}
- Custom Context: ${mem.customContext ?? "none"}${intelBlock}`;
}

/**
 * Load layered memory and assemble the agent system prompt for a mode.
 * Failures in any layer degrade to empty for that layer — never to
 * invented trend/hook claims.
 */
export async function buildAgentPrompt(
  userId: number,
  mode: AgentMode,
  opts: { categoryHint?: string; sessionBlock?: string } = {},
): Promise<string> {
  const [coreRules, personal, brandBlock] = await Promise.all([
    loadCoreRules().catch(() => []),
    loadPersonalLayer(userId, opts.categoryHint).catch(() => null),
    loadBrandBlock(userId).catch(() => ""),
  ]);
  const personalBlock = [brandBlock, personal?.promptBlock ?? ""].filter(Boolean).join("\n\n");
  return assemblePrompt(mode, {
    coreBlock: coreBlockFromRules(coreRules),
    personalBlock,
    testingBlock:
      "## Testing layer (hypotheses only — not proof, never feed edits directly)\n- No testing candidates loaded in Step 1.",
    sessionBlock: opts.sessionBlock ?? "",
  });
}
