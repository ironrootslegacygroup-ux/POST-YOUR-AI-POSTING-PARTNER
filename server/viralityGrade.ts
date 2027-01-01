/**
 * One virality grader for the whole app: the automatic edit checks its own work with it before
 * anything reaches the Review Queue, and the hand editor in Edit uses the same score.
 * Score = 50% footage/edit signals + 50% AI-rated copy (hook, on-screen script, caption).
 */
import { invokeLLM } from "./_core/llm";
import { computeViralityScore, type Brand } from "./editor";
import { formatHashtags } from "@shared/hashtags";

type Meta = Record<string, unknown>;

// Same text -> same score (the AI's copy rating wobbles a point or two between calls).
const copyScores = new Map<string, number>();

export async function gradeFor(meta: Meta, hook: string, script: string, caption: string) {
  const dur = Number(meta.durationSec ?? 20);
  const cuts = Number((meta.editChoices as { cutsPer10s?: number } | undefined)?.cutsPer10s ?? 0) / 10;
  const base = computeViralityScore({
    start: 0, end: dur, activeRatio: Number(meta.activeRatio ?? 0.6), sceneDensity: Math.max(Number(meta.sceneDensity ?? 0.2), cuts),
    captionText: `${hook} ${script.replace(/\n/g, " ")}`.trim() || caption,
  });
  let copy = 50;
  const ck = `${String(meta.visual ?? "").slice(0, 300)}|${hook}|${script}|${caption}`;
  const cached = copyScores.get(ck);
  if (cached !== undefined) copy = cached;
  else try {
    const res = await invokeLLM({ model: "claude-haiku-4-5",
      messages: [
        { role: "system", content: "Rate short-form video copy for virality, 0-100 each. Be strict: generic or one-word text scores under 20; a specific, curiosity-driven hook scores 80+. Output ONLY JSON." },
        { role: "user", content: `Footage: "${String(meta.visual ?? "").slice(0, 300)}"\nHook: "${hook}"\nOn-screen script: "${script.slice(0, 500)}"\nCaption: "${caption.slice(0, 600)}"` },
      ],
      maxTokens: 60,
      response_format: { type: "json_schema", json_schema: { name: "rate", strict: true, schema: { type: "object", properties: { hook: { type: "number" }, script: { type: "number" }, caption: { type: "number" } }, required: ["hook", "script", "caption"], additionalProperties: false } } },
    });
    const c = res.choices?.[0]?.message?.content;
    const r = JSON.parse(typeof c === "string" ? c : "{}") as { hook: number; script: number; caption: number };
    copy = Math.round(r.hook * 0.5 + r.script * 0.3 + r.caption * 0.2);
    if (copyScores.size > 500) copyScores.clear();
    copyScores.set(ck, copy);
  } catch { /* keep neutral */ }
  const score = Math.max(0, Math.min(100, Math.round(base.score * 0.5 + copy * 0.5)));
  // Best this footage can reach with perfect copy — used to say honestly when the footage is the limit.
  const ceiling = Math.min(100, Math.round(base.score * 0.5 + 50));
  return { score, ceiling, breakdown: { ...base.breakdown, copy } };
}

export async function enhanceCopy(brand: Brand | null, meta: Meta, input: { hook: string; script: string; caption: string; hashtags: string }, issues: string[] = []) {
  const res = await invokeLLM({ model: "claude-haiku-4-5",
    messages: [
      { role: "system", content: "You improve a creator's short-form video edit for virality while keeping their intent, facts and brand voice. Output ONLY JSON." },
      { role: "user", content: `Brand: ${JSON.stringify({ niche: brand?.niche, voice: brand?.brandVoice, businesses: brand?.businesses })}
Visible in footage: "${(meta.visual as string) ?? ""}"
Their edit — hook: "${input.hook}" | on-screen script (one line per cut): "${input.script}" | caption: "${input.caption}" | hashtags: "${input.hashtags}"
${issues.length ? `Fix these specific weaknesses: ${issues.map((x, i) => `${i + 1}) ${x}`).join(" ")}\n` : ""}Return: hook (3-7 words, scroll-stopping, ALL CAPS ok), script (4-6 short on-screen lines separated by \n, 3-7 words each), caption (2-4 sentence post description with a CTA, different from the script), hashtags (5-8, space-separated with #).` },
    ],
    maxTokens: 500,
    response_format: { type: "json_schema", json_schema: { name: "enh", strict: true, schema: { type: "object", properties: { hook: { type: "string" }, script: { type: "string" }, caption: { type: "string" }, hashtags: { type: "string" } }, required: ["hook", "script", "caption", "hashtags"], additionalProperties: false } } },
  });
  const c = res.choices?.[0]?.message?.content;
  const out = JSON.parse(typeof c === "string" ? c : "{}") as { hook: string; script: string; caption: string; hashtags: string };
  const hook = out.hook.replace(/["\n]/g, " ").replace(/'/g, "’").trim().slice(0, 60);
  const script = out.script.split("\n").map((l) => l.replace(/["]/g, "").replace(/'/g, "’").trim()).filter(Boolean).slice(0, 6).join("\n");
  return { hook, script, caption: out.caption.trim(), hashtags: formatHashtags(out.hashtags) };
}

/** 2–3 specific, plain-language reasons a draft may underperform. */
export async function weakReasons(meta: Meta, breakdown: Record<string, number>, hook: string, script: string, caption: string): Promise<string[]> {
  const ec = (meta.editChoices ?? {}) as Record<string, unknown>;
  try {
    const res = await invokeLLM({ model: "claude-haiku-4-5",
      messages: [
        { role: "system", content: "You are POST, a sharp short-form video coach. Give 2 or 3 SPECIFIC reasons this video may underperform, each max 16 words, referencing the actual hook/text/footage/pacing (e.g. 'Hook doesn't name the dish until 2s in'). No generic advice, no fixes, no scolding. Output ONLY JSON." },
        { role: "user", content: `Score breakdown (0-100 each): ${JSON.stringify(breakdown)}
Footage: "${String(meta.visual ?? "").slice(0, 300)}"
Hook: "${hook}" (fully on screen at ${ec.hookOnSec ?? "?"}s)
On-screen script: "${script.slice(0, 400)}"
Caption: "${caption.slice(0, 400)}"
Length ${meta.durationSec ?? "?"}s, ${ec.cutsPer10s ?? "?"} cuts per 10s, CTA ${ec.ctaPlacement ?? "none"}, music ${ec.music ? "yes" : "no"}.` },
      ],
      maxTokens: 160,
      response_format: { type: "json_schema", json_schema: { name: "why", strict: true, schema: { type: "object", additionalProperties: false, required: ["reasons"], properties: { reasons: { type: "array", items: { type: "string" } } } } } },
    });
    const c = res.choices?.[0]?.message?.content;
    const r = (JSON.parse(typeof c === "string" ? c : "{}") as { reasons?: string[] }).reasons ?? [];
    const clean = r.map((x) => x.trim().replace(/^[-•\d.\s]+/, "")).filter(Boolean).slice(0, 3);
    if (clean.length >= 2) return clean;
  } catch { /* fall through to measured reasons */ }
  const weak = Object.entries(breakdown).sort((a, b) => a[1] - b[1]).slice(0, 3);
  const label: Record<string, string> = { copy: "The hook and on-screen text feel generic for this footage", pacing: "Cuts are slow for short-form — viewers may swipe mid-video", captions: "On-screen text is hard to read at scroll speed", hook: "The first 2 seconds don't give a reason to keep watching", energy: "Low-energy stretches where nothing new happens", length: "Length isn't in the sweet spot for this platform" };
  return weak.map(([k]) => label[k] ?? `Weak ${k} signal compared with your best posts`).slice(0, 3);
}

export type SelfCheck = { scoreBefore: number; scoreAfter: number; ceiling: number; fixes: string[]; passes: number; footageNote: string | null };

/** In-session self-check: score the planned copy, fix what falls short (up to 2 passes), never accept a lower score. */
export async function selfCheckCopy(brand: Brand | null, meta: Meta, copy: { hook: string; lines: string[]; caption: string; hashtags: string[] }) {
  const first = await gradeFor(meta, copy.hook, copy.lines.join("\n"), copy.caption);
  let best = { ...copy }, g = first;
  const fixes: string[] = [];
  let passes = 0;
  while (g.score < 80 && g.score < g.ceiling && passes < 1) {
    passes++;
    const reasons = await weakReasons(meta, g.breakdown, best.hook, best.lines.join("\n"), best.caption);
    const issues = [
      ...reasons,
      `The text was rated ${g.breakdown.copy}/100 by a strict grader: a hook that names something specific and visible in THIS footage and opens a curiosity gap scores 80+; generic, off-topic or invented claims score low. Only describe what is really in the footage.`,
    ];
    const out = await enhanceCopy(brand, meta, { hook: best.hook, script: best.lines.join("\n"), caption: best.caption, hashtags: best.hashtags.map((h) => `#${h.replace(/^#/, "")}`).join(" ") }, issues);
    // Keep the beat structure: same number of on-screen lines as planned.
    const nl = out.script.split("\n").filter(Boolean);
    const lines = best.lines.map((l, i) => nl[i] ?? l);
    const g2 = await gradeFor(meta, out.hook, lines.join("\n"), out.caption);
    if (g2.score <= g.score) continue; // a rewrite that doesn't score higher is thrown away
    fixes.push(...reasons);
    best = { hook: out.hook, lines, caption: out.caption, hashtags: out.hashtags.split(" ").map((h) => h.replace(/^#/, "")).filter(Boolean) };
    g = g2;
  }
  const footageNote = g.score >= 80 ? null
    : g.ceiling < 85
      ? `The footage itself limits this one: even perfect text tops out around ${g.ceiling}. Weakest footage signals: ${Object.entries(g.breakdown).filter(([k]) => k !== "copy").sort((a, b) => a[1] - b[1]).slice(0, 2).map(([k, v]) => `${k} ${v}`).join(", ")}.`
      : g.breakdown.copy < 60 && passes > 0
        ? `The footage gives the text little to hook onto — rewrites couldn't lift the copy past ${g.breakdown.copy}/100. A clip with a clear subject or moment would score higher.`
        : null;
  const check: SelfCheck = { scoreBefore: first.score, scoreAfter: g.score, ceiling: g.ceiling, fixes, passes, footageNote };
  return { copy: best, check };
}
