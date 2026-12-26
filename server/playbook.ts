/**
 * Editing-technique playbook (per niche / business). Refreshed by the 24h
 * benchmark cron. Values are constrained to what the renderer supports.
 * Blends niche-level guidance with the creator's OWN measured results: as
 * evidence grows, their successful editing choices get more weight.
 */
import { invokeLLM } from "./_core/llm";

export const TRANSITIONS = ["fade", "fadeblack", "slideleft", "slideup", "wipeleft", "smoothleft", "smoothup", "circleopen", "zoomin", "dissolve"] as const;
export const TEXT_ANIMS = ["pop", "slide", "fade"] as const;
export type Transition = (typeof TRANSITIONS)[number];
export type TextAnim = (typeof TEXT_ANIMS)[number];

export type Playbook = {
  niche: string;
  avgShotSec: number;        // target seconds per jump-cut shot
  transitions: Transition[]; // rotation used between scenes
  transitionSec: number;
  textAnimation: TextAnim;
  introSec: number;
  punchInZoom: boolean;      // alternate shots get a subtle punch-in (jump-cut feel)
  beatSync: boolean;         // snap cuts to music beats
  musicMood: string;         // query mood for CC0 background music
  musicLevel: number;        // 0..1 music gain under footage
  targetLengthSec: number;
  notes: string;
  evidence: { source: "niche" | "niche+own"; ownSamples: number; ownWeight: number };
  updatedAt: string;
};

export const DEFAULT_PLAYBOOK: Playbook = {
  niche: "general", avgShotSec: 2.2, transitions: ["smoothleft", "fade", "slideup", "zoomin"], transitionSec: 0.3,
  textAnimation: "pop", introSec: 1.8, punchInZoom: true, beatSync: true, musicMood: "upbeat", musicLevel: 0.55,
  targetLengthSec: 20, notes: "default", evidence: { source: "niche", ownSamples: 0, ownWeight: 0 }, updatedAt: new Date(0).toISOString(),
};

export type OwnResult = { editChoices: Partial<Playbook>; engagement: number };

function clamp(n: number, lo: number, hi: number) { return Math.max(lo, Math.min(hi, n)); }

export function sanitizePlaybook(p: Partial<Playbook>, niche: string): Playbook {
  const tr = (p.transitions ?? []).filter((t): t is Transition => (TRANSITIONS as readonly string[]).includes(t));
  return {
    ...DEFAULT_PLAYBOOK,
    niche,
    avgShotSec: clamp(Number(p.avgShotSec) || DEFAULT_PLAYBOOK.avgShotSec, 1, 4),
    transitions: tr.length ? tr.slice(0, 5) : DEFAULT_PLAYBOOK.transitions,
    transitionSec: clamp(Number(p.transitionSec) || 0.3, 0.15, 0.6),
    textAnimation: (TEXT_ANIMS as readonly string[]).includes(p.textAnimation as string) ? (p.textAnimation as TextAnim) : "pop",
    introSec: clamp(Number(p.introSec) || 1.8, 1.2, 2.5),
    punchInZoom: p.punchInZoom !== false,
    beatSync: p.beatSync !== false,
    musicMood: String(p.musicMood || "upbeat").slice(0, 40),
    musicLevel: clamp(Number(p.musicLevel) || 0.55, 0.2, 0.9),
    targetLengthSec: clamp(Number(p.targetLengthSec) || 20, 10, 45),
    notes: String(p.notes || "").slice(0, 400),
    evidence: p.evidence ?? DEFAULT_PLAYBOOK.evidence,
    updatedAt: new Date().toISOString(),
  };
}

/** Weighted blend of the niche playbook toward the creator's best-performing choices. */
export function blendWithOwn(niche: Playbook, own: OwnResult[]): Playbook {
  const n = own.length;
  if (n === 0) return niche;
  const weight = clamp(n / 20, 0, 0.7);
  const sorted = [...own].sort((a, b) => b.engagement - a.engagement);
  const top = sorted.slice(0, Math.max(1, Math.ceil(n / 3)));
  const avgShot = top.reduce((s, r) => s + (Number(r.editChoices.avgShotSec) || niche.avgShotSec), 0) / top.length;
  const best = top[0].editChoices;
  return {
    ...niche,
    avgShotSec: Number((niche.avgShotSec * (1 - weight) + avgShot * weight).toFixed(2)),
    transitions: weight >= 0.35 && best.transitions?.length ? (best.transitions as Transition[]) : niche.transitions,
    textAnimation: weight >= 0.35 && best.textAnimation ? (best.textAnimation as TextAnim) : niche.textAnimation,
    musicMood: weight >= 0.35 && best.musicMood ? best.musicMood : niche.musicMood,
    evidence: { source: "niche+own", ownSamples: n, ownWeight: Number(weight.toFixed(2)) },
  };
}

/** Niche editing-style analysis (LLM over niche trend signals), constrained to renderer techniques. */
export async function buildNichePlaybook(niche: string, trendFormats: string[]): Promise<Playbook> {
  try {
    const res = await invokeLLM({
      messages: [
        { role: "system", content: "You are a short-form video editing analyst. Describe the editing style of top-performing TikTok/Reels videos in ONE niche: pacing, cut frequency, transitions, text animation, intro, audio sync. Map it to the renderer's supported techniques only. Output ONLY JSON." },
        { role: "user", content: `Niche: "${niche}". Formats trending now: ${trendFormats.join(", ") || "n/a"}.
Supported transitions: ${TRANSITIONS.join(", ")}. Supported text animations: ${TEXT_ANIMS.join(", ")}.
Return: avgShotSec (1-4), transitions (2-4 from list), transitionSec (0.15-0.6), textAnimation, introSec (1.2-2.5), punchInZoom, beatSync, musicMood (2-3 words like "upbeat funk"), musicLevel (0.2-0.9), targetLengthSec (10-45), notes (1 sentence on this niche's editing style).` },
      ],
      maxTokens: 400,
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "playbook", strict: true,
          schema: {
            type: "object",
            properties: {
              avgShotSec: { type: "number" }, transitions: { type: "array", items: { type: "string" } }, transitionSec: { type: "number" },
              textAnimation: { type: "string" }, introSec: { type: "number" }, punchInZoom: { type: "boolean" }, beatSync: { type: "boolean" },
              musicMood: { type: "string" }, musicLevel: { type: "number" }, targetLengthSec: { type: "number" }, notes: { type: "string" },
            },
            required: ["avgShotSec", "transitions", "transitionSec", "textAnimation", "introSec", "punchInZoom", "beatSync", "musicMood", "musicLevel", "targetLengthSec", "notes"],
            additionalProperties: false,
          },
        },
      },
    });
    const c = res.choices?.[0]?.message?.content;
    return sanitizePlaybook(JSON.parse(typeof c === "string" ? c : "{}"), niche);
  } catch {
    return { ...DEFAULT_PLAYBOOK, niche };
  }
}
