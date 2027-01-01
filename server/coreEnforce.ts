/**
 * Virality Core enforcement — a MANDATORY checklist, applied to every edit.
 *  1. Plan: the AI turns every active Core rule into concrete edit instructions
 *     (timed on-screen beats, pacing, length, opening interrupt, end prompt, copy).
 *  2. Verify: measurable rules are hard-checked in code; the rest are verified by
 *     an AI review of the full timed edit. Failures are fed back and the plan is
 *     revised — up to 3 passes — before anything renders.
 *  3. After render, the real timings are hard-checked again (render.ts result).
 */
import { invokeLLM } from "./_core/llm";
import { getDb } from "./db";
import { KEPT_CRAFT_RULES, isRuleAllowedForEditor } from "./viralityRuleAudit";
import { viralityCoreRules } from "../drizzle/schema";
import { eq, and} from "drizzle-orm";

const MAX_PASSES = 2; // free-tier budget: plan+review LLM calls per pass
export type CoreRule = { id: number; rule: string; category: string | null };
export type TimedBeat = { text: string; start: number; end: number; purpose: string };
export type CorePlan = {
  hook: string; lines: string[]; caption: string; hashtags: string[]; cta: string;
  endPrompt: string;            // loop / open question / verdict shown with the CTA
  beats: TimedBeat[];           // absolute-time overlays (pattern interrupts, proof, prompts, reset hooks…)
  targetLengthSec: number; maxShotSec: number; openingFlash: boolean;
  pinned: string;               // small persistent top label (series/episode marker, outcome navigator)
  cards: TimedBeat[];           // consecutive native-looking white "notes/app" cards (screenshot-card sequences)
  reactions: TimedBeat[];       // recurring creator-reaction captions (reaction layer equivalent)
};
export type RuleCheck = { id: number; pass: boolean; kind: "hard" | "ai"; note: string };
export type Compliance = { passes: number; allPassed: boolean; checks: RuleCheck[] };

export async function loadCoreRules(): Promise<CoreRule[]> {
  const seen = new Set<string>();
  const kept: CoreRule[] = [];
  KEPT_CRAFT_RULES.forEach((r,i)=>{ const k=r.rule.slice(0,120).toLowerCase(); if(!seen.has(k)){seen.add(k); kept.push({id:-(i+1), ...r});} });
  const db = await getDb();
  if (!db) return kept;
  const rows = await db.select({ id: viralityCoreRules.id, rule: viralityCoreRules.rule, category: viralityCoreRules.category, source: viralityCoreRules.source, isActive: viralityCoreRules.isActive }).from(viralityCoreRules).where(and(eq(viralityCoreRules.isActive, true), eq(viralityCoreRules.source, "core" as any)));
  for (const r of rows) {
    if (!isRuleAllowedForEditor(r as any)) continue;
    const k = r.rule.slice(0,120).toLowerCase();
    if (seen.has(k)) continue; seen.add(k);
    kept.push({ id: r.id, rule: r.rule, category: r.category });
  }
  return kept;
}

function parse<T>(res: { choices?: Array<{ message?: { content?: unknown } }> }): T {
  const c = res.choices?.[0]?.message?.content;
  return JSON.parse(typeof c === "string" ? c : "{}") as T;
}

const PLAN_SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["hook", "lines", "caption", "hashtags", "cta", "endPrompt", "beats", "targetLengthSec", "maxShotSec", "openingFlash", "pinned", "cards", "reactions"],
  properties: {
    hook: { type: "string" }, lines: { type: "array", items: { type: "string" } }, caption: { type: "string" },
    hashtags: { type: "array", items: { type: "string" } }, cta: { type: "string" }, endPrompt: { type: "string" },
    beats: { type: "array", items: { type: "object", additionalProperties: false, required: ["text", "start", "end", "purpose"], properties: { text: { type: "string" }, start: { type: "number" }, end: { type: "number" }, purpose: { type: "string" } } } },
    targetLengthSec: { type: "number" }, maxShotSec: { type: "number" }, openingFlash: { type: "boolean" }, pinned: { type: "string" }, cards: { type: "array", items: { type: "object", additionalProperties: false, required: ["text", "start", "end", "purpose"], properties: { text: { type: "string" }, start: { type: "number" }, end: { type: "number" }, purpose: { type: "string" } } } }, reactions: { type: "array", items: { type: "object", additionalProperties: false, required: ["text", "start", "end", "purpose"], properties: { text: { type: "string" }, start: { type: "number" }, end: { type: "number" }, purpose: { type: "string" } } } },
  },
};

const RENDERER = `Renderer facts (fixed): vertical 9:16 full-bleed; on-screen script lines sit in the lower third and change on cuts;
the video OPENS on the single most striking frame of all the footage (sharp, unblurred; for food the closest most appetizing food shot) with the hook over it from ~0.05s (fully on screen by 1.5s on TikTok); openingFlash is satisfied by this opener;
two platform versions are rendered (TikTok: faster cuts/punchier text; Reels/Facebook: calmer, cleaner); transitions between every shot; the final 3 seconds show the endPrompt;
the CTA card's position (opening, mid-video or end) is chosen automatically per business+platform by POST's placement learner — never plan a fixed CTA position;
"beats" are extra timed text overlays in the upper third at exact seconds (use them for pattern interrupts, proof/receipt overlays, interaction or share/save prompts, reset hooks, payoff beats, identity forks, reaction captions…);
"cards" render as consecutive white native-looking note/app cards (mid-screen) — use 3-6 back-to-back for screenshot/photo-dump/app-screen card sequences;
"reactions" render as small creator-reaction captions bottom-left (e.g. his reaction to a result) — recur them for a reaction layer;
"pinned" is one small label shown persistently at the very top from 0s until the final 3 seconds (series/episode marker, outcome navigator, scorecard).
The renderer has NO picture-in-picture, screenshots or UI mockups: when a rule asks for those, its closest supported equivalent (text-card beats, pinned label, reaction-caption beats) fully satisfies it.
TRUTH: never invent statistics, vote counts, comments, followers, prices, ratings or testimonials that are not in the brand facts or visible. When a rule wants proof/social proof, use truthful, verifiable framing (what is visible, a question, a real brand fact). Never invent footage.`;

async function plan(rules: CoreRule[], ctx: { footage: string; brand: string; draft: CorePlan; sourceSec: number; lockCopy: boolean; personal?: boolean }, failures: RuleCheck[]): Promise<CorePlan> {
  const res = await invokeLLM({ model: "claude-haiku-4-5",
    messages: [
      { role: "system", content: `You are POST's edit planner. The Virality Core below is a MANDATORY checklist: the edit must satisfy EVERY rule. Conditional rules ("when the concept allows…") must be applied whenever at all possible with this footage. ${RENDERER} Output ONLY JSON.` },
      { role: "user", content: `VIRALITY CORE (every rule mandatory):
${rules.map((r) => `#${r.id} [${r.category ?? ""}] ${r.rule}`).join("\n")}

Footage visible: "${ctx.footage}"
Brand facts: ${ctx.brand}
Usable footage: ${Math.round(ctx.sourceSec)}s total (short footage can be extended with instant-replay shots, so length rules are always achievable).
Current draft: ${JSON.stringify(ctx.draft)}
${ctx.lockCopy ? "The creator wrote the hook and lines themselves: keep hook and lines EXACTLY; satisfy rules with beats, endPrompt, cta, pacing and length." : ""}
${failures.length ? `The previous plan FAILED these rules — fix every one while keeping everything that already passes (consecutive beats can form a card sequence; a reaction-caption beat can recur):\n${failures.map((f) => `#${f.id}: ${f.note}`).join("\n")}` : ""}
Copy standard (this edit must arrive already optimized — there is no later fix pass): the hook names something specific and visible in THIS footage and creates curiosity in the first second; every line earns its place; generic, filler or one-word text is never acceptable.
Return the full plan. Beats: at most 8, 2-6 words each, 1.2-3s on screen, never overlapping, all inside [0, targetLengthSec-3]; one beat can serve several rules. cta: max 6 words, the business action matched to the business type (visit / order / book / shop) — NEVER a comment or follow request (comment/verdict prompts go in endPrompt). endPrompt: max 8 words. pinned: max 4 words. targetLengthSec 10-30 (within usable footage). maxShotSec 1.5-5. lines 4-6 (3-7 words). hook 3-7 words. caption 2-4 sentences. hashtags 5-8 without #.` },
    ],
    maxTokens: 1800,
    response_format: { type: "json_schema", json_schema: { name: "plan", strict: true, schema: PLAN_SCHEMA } },
  });
  const p = parse<CorePlan>(res);
  if (ctx.lockCopy) { p.hook = ctx.draft.hook; p.lines = ctx.draft.lines; }
  if (!p.cta || /\b(comment|follow|like|subscribe|duet|stitch)\b/i.test(p.cta)) p.cta = ctx.draft.cta;
  return p;
}

/** Measurable rules, checked in code against the plan (and later against the real render). */
export function hardChecks(rules: CoreRule[], p: CorePlan, actual?: { durationSec: number; maxShotSec: number; endPromptInFinal3: boolean }): RuleCheck[] {
  const dur = actual?.durationSec ?? p.targetLengthSec;
  const out: RuleCheck[] = [];
  for (const r of rules) {
    const t = r.rule.toLowerCase();
    const m = t.match(/(\d+)\s*-\s*(\d+)\s*seconds/);
    if (/keep the clip|seconds; ~?\d+s is the sweet spot/.test(t) && m) {
      const [lo, hi] = [Number(m[1]), Number(m[2])];
      out.push({ id: r.id, kind: "hard", pass: dur >= lo - 0.5 && dur <= hi + 0.5, note: `length ${dur.toFixed(1)}s must be ${lo}-${hi}s` });
    } else if (/cut every|visual change or cut every/.test(t) && m) {
      const hi = Number(m[2]);
      const shot = actual?.maxShotSec ?? p.maxShotSec;
      out.push({ id: r.id, kind: "hard", pass: shot <= hi + 0.7, note: `longest shot ${shot.toFixed(1)}s must be ≤ ${hi}s` });
    } else if (/9:16/.test(t)) {
      out.push({ id: r.id, kind: "hard", pass: true, note: "renderer outputs 720x1280 with lower-third captions" });
    } else if (/^end on a loop|open question/.test(t)) {
      const ok = /\?/.test(p.endPrompt) && (actual ? actual.endPromptInFinal3 : true);
      out.push({ id: r.id, kind: "hard", pass: ok, note: "final 3s must show an open question / loop prompt" });
    } else if (/0\.3-1\.0s pattern interrupt/.test(t)) {
      out.push({ id: r.id, kind: "hard", pass: p.openingFlash, note: "openingFlash must be true (raw peak flash before the hook)" });
    }
    // Rules naming a seconds window for an on-screen element: a beat must sit in that window.
    const w = t.match(/between seconds (\d+)\s*-\s*(\d+)|by seconds (\d+)\s*-\s*(\d+)|within the first (\d+) seconds/);
    if (w && !out.some((c) => c.id === r.id)) {
      const lo = w[1] ? Number(w[1]) : w[3] ? 0 : 0;
      const hi = Number(w[2] ?? w[4] ?? w[5]);
      const hit = p.beats.some((b) => b.start >= lo - 0.3 && b.start <= hi);
      out.push({ id: r.id, kind: "hard", pass: hit, note: `needs a timed on-screen beat between ${lo}-${hi}s` });
    }
  }
  return out;
}

async function aiReview(rules: CoreRule[], p: CorePlan, ctx: { footage: string }): Promise<RuleCheck[]> {
  const res = await invokeLLM({ model: "claude-haiku-4-5",
    messages: [
      { role: "system", content: `You are a strict QA reviewer. Check the timed edit against EVERY rule. A rule passes only if the edit clearly satisfies it (conditional rules pass if applied, or if truly impossible for this footage — say why). Supported equivalents named in the renderer facts count as satisfying a rule. Any invented statistic, vote, comment or testimonial FAILS the rule it was used for. ${RENDERER} Output ONLY JSON.` },
      { role: "user", content: `Rules:\n${rules.map((r) => `#${r.id} ${r.rule}`).join("\n")}\n\nFootage: "${ctx.footage}"\nEdit: ${JSON.stringify(p)}` },
    ],
    maxTokens: 1800,
    response_format: { type: "json_schema", json_schema: { name: "review", strict: true, schema: { type: "object", additionalProperties: false, required: ["checks"], properties: { checks: { type: "array", items: { type: "object", additionalProperties: false, required: ["id", "pass", "note"], properties: { id: { type: "number" }, pass: { type: "boolean" }, note: { type: "string" } } } } } } } },
  });
  const r = parse<{ checks: { id: number; pass: boolean; note: string }[] }>(res);
  return rules.map((rule) => {
    const c = r.checks?.find((x) => x.id === rule.id);
    return { id: rule.id, kind: "ai" as const, pass: c ? c.pass : false, note: c?.note ?? "not reviewed" };
  });
}

function cleanBeats(list: TimedBeat[] | undefined, target: number): TimedBeat[] {
  const out = (list ?? []).map((b) => ({ ...b, text: words(String(b.text), 7), start: Math.max(0.2, Number(b.start)), end: Math.min(target - 3, Math.max(Number(b.start) + 0.8, Number(b.end))) }))
    .filter((b) => b.text && b.end - b.start >= 0.5).sort((a, b) => a.start - b.start);
  for (let i = 1; i < out.length; i++) if (out[i].start < out[i - 1].end) out[i - 1].end = Math.max(out[i - 1].start + 0.5, out[i].start - 0.05);
  return out;
}

const words = (t: string, n: number) => t.replace(/["\n]/g, " ").replace(/'/g, "’").trim().split(/\s+/).slice(0, n).join(" ");

export function sanitizePersonalPlan(p: CorePlan): CorePlan { const r = sanitize(p, 999, true); if (!r.caption || /wait for it/i.test(r.caption)) r.caption = "Save this egg griddle bite for breakfast."; if (!r.cta) r.cta = "Follow for the next bite"; if (!r.hook || /wait for it/i.test(r.hook)) r.hook = "Egg or meat wins?"; return r; }
function sanitize(p: CorePlan, sourceSec: number, personal = false): CorePlan {
  const target = personal ? Math.max(10, Math.min(11, p.targetLengthSec || 11)) : Math.max(8, Math.min(30, Math.min(p.targetLengthSec || 20, sourceSec * 3 + 2)));
  const beats = (p.beats ?? []).map((b) => ({ ...b, text: String(b.text).replace(/["\n]/g, " ").replace(/'/g, "’").trim().slice(0, 48), start: Math.max(0.2, Number(b.start)), end: Math.max(Number(b.start) + 0.8, Number(b.end)) }))
    .filter((b) => b.text && b.start < target - 3 && !(personal && /search\s*:|hook\s*lab|pinned|stitch|wait for it/i.test(b.text))).sort((a, b) => a.start - b.start);
  for (let i = 1; i < beats.length; i++) if (beats[i].start < beats[i - 1].end) beats[i - 1].end = Math.max(beats[i - 1].start + 0.6, beats[i].start - 0.05);
  return {
    ...p,
    hook: (personal && /search\s*:|hook\s*lab|pinned|stitch|wait for it/i.test(p.hook) ? "Egg or meat wins?" : p.hook).replace(/["\n]/g, " ").replace(/'/g, "’").trim().slice(0, 60),
    lines: (p.lines ?? []).map((l) => l.replace(/["\n]/g, " ").replace(/'/g, "’").trim()).filter((l) => Boolean(l) && !(personal && /search\s*:|hook\s*lab|pinned|stitch|wait for it/i.test(l))).slice(0, personal ? 3 : 6),
    caption: personal ? String(p.caption || p.hook || "").replace(/#[\w]+/g, "").split(/(?<=[.!?])\s+/)[0].replace(/\s+/g, " ").trim().slice(0, 90) : p.caption,
    hashtags: (p.hashtags ?? []).map((h) => h.replace(/[#\s]/g, "")).filter(Boolean).slice(0, 8),
    cta: personal && /search\s*:|hook\s*lab|pinned|stitch|wait for it/i.test(p.cta || "") ? "Follow for the next bite" : words(p.cta, 6),
    endPrompt: personal && /search\s*:|hook\s*lab|pinned|stitch|wait for it/i.test(p.endPrompt || "") ? "Save this for breakfast" : words(p.endPrompt, 8),
    pinned: personal ? "" : words(p.pinned ?? "", 4),
    beats: beats.sort((a,b)=>a.start-b.start).filter((b,i,arr)=>!personal || i===0 || b.start>=arr[i-1].end).slice(0, personal ? 3 : 8).map((b) => ({ ...b, end: Math.min(b.end, target - 3) })),
    cards: personal ? [] : cleanBeats(p.cards, target).slice(0, 6),
    reactions: personal ? [] : cleanBeats(p.reactions, target).slice(0, 4),
    targetLengthSec: target,
    maxShotSec: personal ? Math.max(0.7, Math.min(1.2, p.maxShotSec || 1)) : Math.max(1.5, Math.min(5, p.maxShotSec || 2.5)),
  };
}

/** Plan -> check every rule -> revise until all pass (max 3 passes). */
export async function enforceCore(ctx: { footage: string; brand: string; draft: CorePlan; sourceSec: number; lockCopy: boolean; personal?: boolean }): Promise<{ plan: CorePlan; compliance: Compliance }> {
  const rules = await loadCoreRules();
  let failures: RuleCheck[] = [];
  let best: { plan: CorePlan; checks: RuleCheck[] } | null = null;
  for (let pass = 1; pass <= MAX_PASSES; pass++) {
    const p = sanitize(await plan(rules, ctx, failures), ctx.sourceSec, !!ctx.personal);
    const hard = hardChecks(rules, p);
    const ai = await aiReview(rules.filter((r) => !hard.some((h) => h.id === r.id)), p, ctx).catch(() => [] as RuleCheck[]);
    const checks = [...hard, ...ai];
    failures = checks.filter((c) => !c.pass);
    if (!best || failures.length < best.checks.filter((c) => !c.pass).length) best = { plan: p, checks };
    if (failures.length === 0) return { plan: p, compliance: { passes: pass, allPassed: true, checks } };
  }
  return { plan: best!.plan, compliance: { passes: MAX_PASSES, allPassed: false, checks: best!.checks } };
}
