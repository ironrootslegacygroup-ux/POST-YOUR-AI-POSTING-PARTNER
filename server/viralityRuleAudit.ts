// Virality Engine cleanup (2026-12-22).
// The 129 DB rules active at audit time were all source="evolved": they came
// from AI scan/proposal/weekly-rewrite flows, not from real competitor scans
// or measured POST metrics. They are quarantined in the DB (isActive=false,
// reversible) and, defence-in-depth, this module prevents trend/evolved
// rules from feeding the editor even if one is re-activated by hand.
// Only the canonical craft rules below, the personal layer, and future
// source="core" rules that pass classifyViralityRule may feed edits.
// Real metrics override later only by promoting a rule to source="core"
// with measured evidence recorded in the audit doc / engine change log;
// a scan or proposal alone never activates a rule.

export interface AuditableRule { rule: string; category?: string | null; source?: string | null; isActive?: boolean | number | null; }
export interface RuleClassification { verdict: "keep" | "quarantine"; reasons: string[]; }

export const KEPT_CRAFT_RULES: ReadonlyArray<{ rule: string; category: string }> = [
  { category: "hook", rule: "Hook in the first 2 seconds: open on the most interesting moment or a clear promise, no slow intro." },
  { category: "pacing", rule: "Fast pace: cut dead parts, pauses and repetition; every second must earn its place." },
  { category: "caption", rule: "One caption line at a time, readable, synced to speech; no stacked labels or pinned clutter." },
  { category: "structure", rule: "One clear idea per video with a payoff; end on the payoff or a single simple CTA, not both stacked." },
  { category: "cadence", rule: "Post at most 2 videos per day; quality and consistency over volume." },
  { category: "authenticity", rule: "No fake beats: no search fakeout, HOOK LAB, stitch bait, WAIT FOR IT or pinned-label gimmicks." },
  { category: "personal", rule: "Personal layer wins: Joseph's own voice, corrections and manual baseline (~1151) override generic advice." },
];

const CLUTTER = /search fakeout|hook lab|stitch|wait for it|pinned (label|comment|text)|comment bait|like (and|&) follow|follow for part/i;
const FAKE_SIGNAL = /competitor|trending|trend(ing)? (audio|sound|format)|viral (benchmark|format)|algorithm (rewards|boosts|favou?rs)|niche (trend|benchmark)|top[- ]performing (accounts|creators|videos) (show|prove)/i;
const INVENTED_METRIC = /(\d+(\.\d+)?\s*(%|x\b|times\b)|\b\d[\d,]*\+?\s*(views|likes|shares|saves|followers)\b|retention (rate|of)\s*\d|watch[- ]time (of|at)\s*\d)/i;
const OVERFIT_BEAT = /retention beat|pattern interrupt (at|every)|re-?hook (at|every)|open loop (at|every)|beat (at|every) \d|\bat \d+(\.\d+)?\s*(s|sec|seconds)\b.*\b(zoom|cut|text|label|hook|beat)\b/i;

export function classifyViralityRule(r: AuditableRule): RuleClassification {
  const text = `${r.category ?? ""} ${r.rule ?? ""}`;
  const reasons: string[] = [];
  if (CLUTTER.test(text)) reasons.push("generic clutter beat (search fakeout/HOOK LAB/stitch/WAIT FOR IT/pinned label or bait)");
  if (FAKE_SIGNAL.test(text)) reasons.push("fake scan/trend/competitor claim with no real scan behind it");
  if (INVENTED_METRIC.test(text)) reasons.push("invented metric presented as data (no measured evidence)");
  if (OVERFIT_BEAT.test(text)) reasons.push("over-specific retention/timestamp beat with no measured evidence");
  if ((r.source ?? "") !== "core") reasons.push(`provenance source="${r.source ?? "unknown"}" is AI scan/proposal/rewrite output, not Joseph correction or measured data`);
  if (reasons.length) return { verdict: "quarantine", reasons };
  return { verdict: "keep", reasons: ["source=core editing craft with no fake-signal, clutter or invented-metric claim"] };
}

export function isRuleAllowedForEditor(r: AuditableRule): boolean {
  return !!r.isActive && classifyViralityRule(r).verdict === "keep";
}
