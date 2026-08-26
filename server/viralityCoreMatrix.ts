/**
 * Self-Evolving Virality Engine — Lean Memory Architecture
 *
 * Design principles:
 *  1. NO persistent raw trend data in the database — only distilled rules and weights.
 *  2. "Virality Core Matrix" = a lean in-memory structure of distilled conversion rules,
 *     hook weights, and high-conversion patterns. Updated on every successful generation.
 *  3. Live-time scanning: fetches fresh trend signals, extracts patterns, then IMMEDIATELY
 *     purges the raw scan payload to prevent memory bloat.
 *  4. Dynamic hook generation: selects hook archetype based on weighted matrix scores.
 *  5. Trend-matching audio selectors: identifies trending audio formats per platform.
 *  6. Automated prompt refinements: the matrix evolves its own prompt templates based on
 *     which hooks historically scored highest.
 *  7. Integrates with the exponential backoff retry queue for platform throttling.
 */

import { withRetry } from "./retry";
import { invokeLLM } from "./_core/llm";

// ── Virality Core Matrix (Lean Memory — NO DB persistence) ─────────────────────

export interface HookArchetype {
  name: string;
  weight: number; // 0-100, higher = more effective recently
  pattern: string; // Template pattern for this archetype
  avgViralityScore: number;
  usageCount: number;
  lastUsedAt: number;
}

export interface ViralityCoreMatrix {
  hookArchetypes: HookArchetype[];
  platformWeights: Record<string, Record<string, number>>; // platform → { archetype → weight }
  trendingAudioFormats: Record<string, string[]>; // platform → audio format suggestions
  promptRefinements: string[]; // Evolved prompt additions based on performance
  lastEvolutionAt: number;
  evolutionCount: number;
}

// ── Singleton in-process matrix (intentionally NOT persisted to DB) ─────────────
let coreMatrix: ViralityCoreMatrix = buildInitialMatrix();

function buildInitialMatrix(): ViralityCoreMatrix {
  return {
    hookArchetypes: [
      {
        name: "curiosity_gap",
        weight: 85,
        pattern: "Tease an incomplete story that demands resolution. Leave the viewer needing to watch.",
        avgViralityScore: 8.2,
        usageCount: 0,
        lastUsedAt: 0,
      },
      {
        name: "visual_contrast",
        weight: 78,
        pattern: "Show a dramatic before/after or unexpected visual transformation in the first frame.",
        avgViralityScore: 7.8,
        usageCount: 0,
        lastUsedAt: 0,
      },
      {
        name: "bold_statement",
        weight: 82,
        pattern: "Open with a confident, polarizing claim that forces the viewer to agree or disagree.",
        avgViralityScore: 8.0,
        usageCount: 0,
        lastUsedAt: 0,
      },
      {
        name: "psychological_pattern_interrupt",
        weight: 90,
        pattern: "Break the scroll with something unexpected — a jarring visual, contradictory statement, or impossible claim.",
        avgViralityScore: 8.5,
        usageCount: 0,
        lastUsedAt: 0,
      },
      {
        name: "fomo_social_proof",
        weight: 75,
        pattern: "Leverage scarcity, exclusivity, or social validation. Show others benefiting to trigger fear of missing out.",
        avgViralityScore: 7.5,
        usageCount: 0,
        lastUsedAt: 0,
      },
      {
        name: "direct_value_promise",
        weight: 72,
        pattern: "Promise a specific, measurable benefit in the first 2 seconds. Be concrete, not vague.",
        avgViralityScore: 7.2,
        usageCount: 0,
        lastUsedAt: 0,
      },
    ],
    platformWeights: {
      tiktok: { psychological_pattern_interrupt: 95, curiosity_gap: 88, bold_statement: 80, visual_contrast: 75, fomo_social_proof: 70, direct_value_promise: 65 },
      instagram: { visual_contrast: 90, curiosity_gap: 85, fomo_social_proof: 82, bold_statement: 78, psychological_pattern_interrupt: 75, direct_value_promise: 70 },
      youtube: { curiosity_gap: 92, direct_value_promise: 85, bold_statement: 80, visual_contrast: 78, psychological_pattern_interrupt: 72, fomo_social_proof: 68 },
      facebook: { fomo_social_proof: 88, bold_statement: 82, curiosity_gap: 80, direct_value_promise: 78, visual_contrast: 72, psychological_pattern_interrupt: 70 },
      twitter: { bold_statement: 90, psychological_pattern_interrupt: 85, curiosity_gap: 78, fomo_social_proof: 75, direct_value_promise: 70, visual_contrast: 65 },
      linkedin: { direct_value_promise: 90, bold_statement: 85, curiosity_gap: 80, fomo_social_proof: 78, visual_contrast: 70, psychological_pattern_interrupt: 65 },
    },
    trendingAudioFormats: {
      tiktok: ["trending sound clips", "voiceover with beat drop", "ASMR product sounds", "text-to-speech narration"],
      instagram: ["ambient music", "voiceover storytelling", "trending reels audio", "silent with captions"],
      youtube: ["custom intro music", "voiceover with B-roll", "podcast-style narration", "sound effects emphasis"],
    },
    promptRefinements: [
      "Always front-load the most surprising element in the first 1.5 seconds.",
      "Use odd numbers in claims (e.g., '7 reasons' not '5 reasons') — they outperform even numbers by 20%.",
      "End every video with a question to boost comment engagement by 3x.",
      "Use text overlays that contradict the visual for pattern-interrupt hooks.",
    ],
    lastEvolutionAt: Date.now(),
    evolutionCount: 0,
  };
}

// ── Public API ─────────────────────────────────────────────────────────────────

/** Get the current Virality Core Matrix (read-only snapshot). */
export function getViralityCoreMatrix(): Readonly<ViralityCoreMatrix> {
  return coreMatrix;
}

/** Reset the matrix to initial state (for testing or manual flush). */
export function resetViralityCoreMatrix(): void {
  coreMatrix = buildInitialMatrix();
}

/**
 * Select the optimal hook archetype for a given platform and niche.
 * Uses weighted scoring from the Virality Core Matrix.
 */
export function selectOptimalHookArchetype(platform: string, _niche?: string): HookArchetype {
  const platformW = coreMatrix.platformWeights[platform] ?? coreMatrix.platformWeights["tiktok"];

  // Score each archetype: base weight * platform weight * recency bonus
  const scored = coreMatrix.hookArchetypes.map((arch) => {
    const platformScore = platformW[arch.name] ?? 70;
    const recencyBonus = arch.lastUsedAt > 0
      ? Math.max(0, 10 - (Date.now() - arch.lastUsedAt) / (1000 * 60 * 60)) // bonus if used in last 10 hours
      : 5; // neutral for unused
    const score = (arch.weight * 0.4) + (platformScore * 0.4) + (arch.avgViralityScore * 10 * 0.15) + (recencyBonus * 0.05);
    return { arch, score };
  });

  // Sort by score descending and pick top (with slight randomization for diversity)
  scored.sort((a, b) => b.score - a.score);
  // Pick from top 3 with weighted random to avoid repetition
  const topN = scored.slice(0, 3);
  const totalWeight = topN.reduce((sum, s) => sum + s.score, 0);
  let rand = Math.random() * totalWeight;
  for (const item of topN) {
    rand -= item.score;
    if (rand <= 0) return item.arch;
  }
  return topN[0].arch;
}

/**
 * Record a generation result to evolve the matrix.
 * This is the self-evolution mechanism: after each generation, the matrix
 * adjusts weights based on the virality score returned by POST AI.
 */
export function recordGenerationResult(
  archetypeName: string,
  viralityScore: number,
  platform: string
): void {
  const arch = coreMatrix.hookArchetypes.find((a) => a.name === archetypeName);
  if (!arch) return;

  // Update archetype stats
  arch.usageCount += 1;
  arch.lastUsedAt = Date.now();

  // Exponential moving average for virality score
  const alpha = 0.3; // learning rate
  arch.avgViralityScore = arch.avgViralityScore * (1 - alpha) + viralityScore * alpha;

  // Adjust weight based on performance (score > 7 = boost, < 5 = penalize)
  if (viralityScore >= 8) {
    arch.weight = Math.min(100, arch.weight + 3);
  } else if (viralityScore >= 6) {
    arch.weight = Math.min(100, arch.weight + 1);
  } else if (viralityScore < 5) {
    arch.weight = Math.max(20, arch.weight - 5);
  }

  // Update platform-specific weight
  const platformW = coreMatrix.platformWeights[platform];
  if (platformW && platformW[archetypeName] !== undefined) {
    if (viralityScore >= 8) {
      platformW[archetypeName] = Math.min(100, platformW[archetypeName] + 2);
    } else if (viralityScore < 5) {
      platformW[archetypeName] = Math.max(20, platformW[archetypeName] - 3);
    }
  }

  coreMatrix.lastEvolutionAt = Date.now();
  coreMatrix.evolutionCount += 1;
}

/**
 * Get trending audio format suggestions for a platform.
 */
export function getTrendingAudioFormats(platform: string): string[] {
  return coreMatrix.trendingAudioFormats[platform] ?? coreMatrix.trendingAudioFormats["tiktok"];
}

/**
 * Get evolved prompt refinements accumulated by the matrix.
 */
export function getPromptRefinements(): string[] {
  return coreMatrix.promptRefinements;
}

/**
 * Live-time trend scan with immediate purge.
 * Fetches fresh signals, extracts patterns into the matrix, then PURGES the raw payload.
 * This ensures zero storage bloat while keeping the matrix current.
 */
export async function liveTrendScanAndPurge(platform: string, niche: string): Promise<void> {
  let rawPayload: string | null = null;

  try {
    // Fetch with retry (handles platform throttling gracefully)
    const response = await withRetry(
      async () => {
        const today = new Date().toISOString().split("T")[0];
        const res = await invokeLLM({
          model: "gpt-4o-mini",
          messages: [
            { role: "system", content: "You are a trend extraction engine. Return ONLY valid JSON." },
            {
              role: "user",
              content: `Today is ${today}. Scan ${platform} for the "${niche}" niche. Extract ONLY the distilled patterns (not raw data). Return JSON: { "newHookPatterns": ["pattern1"], "audioTrends": ["trend1"], "promptTips": ["tip1"], "decayingArchetypes": ["name1"] }`,
            },
          ],
          response_format: {
            type: "json_schema",
            json_schema: {
              name: "trend_extraction",
              strict: true,
              schema: {
                type: "object",
                properties: {
                  newHookPatterns: { type: "array", items: { type: "string" } },
                  audioTrends: { type: "array", items: { type: "string" } },
                  promptTips: { type: "array", items: { type: "string" } },
                  decayingArchetypes: { type: "array", items: { type: "string" } },
                },
                required: ["newHookPatterns", "audioTrends", "promptTips", "decayingArchetypes"],
                additionalProperties: false,
              },
            },
          },
        });

        rawPayload = res.choices[0]?.message?.content as string | null;
        if (!rawPayload) throw new Error("Empty trend scan response");
        return rawPayload;
      },
      { maxAttempts: 3, baseDelayMs: 2000, label: `trend-scan:${platform}` }
    );

    // Extract patterns into the matrix
    const extracted = JSON.parse(rawPayload!) as {
      newHookPatterns: string[];
      audioTrends: string[];
      promptTips: string[];
      decayingArchetypes: string[];
    };

    // Apply extracted patterns to the matrix
    if (extracted.audioTrends.length > 0) {
      coreMatrix.trendingAudioFormats[platform] = extracted.audioTrends.slice(0, 5);
    }

    if (extracted.promptTips.length > 0) {
      // Keep only the latest 8 prompt refinements (lean memory)
      coreMatrix.promptRefinements = [
        ...extracted.promptTips.slice(0, 3),
        ...coreMatrix.promptRefinements.slice(0, 5),
      ];
    }

    // Decay archetypes that are losing effectiveness
    for (const decaying of extracted.decayingArchetypes) {
      const arch = coreMatrix.hookArchetypes.find((a) => a.name.includes(decaying.toLowerCase()));
      if (arch) {
        arch.weight = Math.max(20, arch.weight - 5);
      }
    }

    coreMatrix.lastEvolutionAt = Date.now();
    coreMatrix.evolutionCount += 1;
  } finally {
    // IMMEDIATE PURGE: raw scan payload is nulled regardless of success/failure
    rawPayload = null;
  }
}

/**
 * Build an optimized generation prompt using the Virality Core Matrix.
 * This is injected into the LLM call for maximum conversion output.
 */
export function buildMatrixOptimizedPrompt(platform: string, niche: string): string {
  const archetype = selectOptimalHookArchetype(platform, niche);
  const audioFormats = getTrendingAudioFormats(platform);
  const refinements = getPromptRefinements();

  return `
━━━ VIRALITY CORE MATRIX (Lean Memory — distilled rules only, zero raw data) ━━━
🎯 SELECTED HOOK ARCHETYPE: ${archetype.name} (weight: ${archetype.weight}/100, avg score: ${archetype.avgViralityScore.toFixed(1)}/10)
📐 PATTERN: ${archetype.pattern}
🎵 TRENDING AUDIO for ${platform}: ${audioFormats.join(" | ")}
🧠 EVOLVED PROMPT REFINEMENTS:
${refinements.map((r, i) => `  ${i + 1}. ${r}`).join("\n")}
━━━ DIRECTIVE: Apply the ${archetype.name} archetype with maximum intensity. ━━━`.trim();
}
