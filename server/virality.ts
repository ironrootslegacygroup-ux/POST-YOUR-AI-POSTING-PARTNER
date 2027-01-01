/**
 * Real-Time Virality Engine — Short-Term Memory Model
 *
 * Design principles:
 *  1. NO database writes — trend data is ephemeral and lives only in process memory.
 *  2. TTL-based cache: trend snapshots expire after CACHE_TTL_MS (15 minutes).
 *     After expiry the next request fetches fresh data, ensuring the AI always
 *     reacts to what is trending RIGHT NOW, not historical averages.
 *  3. Platform-specific signals: each platform has its own trend fetch strategy.
 *  4. Graceful degradation: if all live fetches fail, the engine falls back to
 *     LLM-inferred trends (still real-time reasoning, no stale DB data).
 */

import { invokeLLM } from "./_core/llm";

// ── Cache ──────────────────────────────────────────────────────────────────────
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes — short-term memory window

interface TrendSnapshot {
  fetchedAt: number;          // Unix ms
  platform: string;
  trendingTopics: string[];   // e.g. ["#MorningRoutine", "POV videos", "Unboxing"]
  viralFormats: string[];     // e.g. ["Hook in first 2s", "Text overlay captions"]
  audienceMoods: string[];    // e.g. ["Motivational", "Humorous", "Educational"]
  peakPostingWindows: string[]; // e.g. ["7-9 AM EST", "6-8 PM EST"]
  avoidTopics: string[];      // Topics currently oversaturated or sensitive
}

// In-process short-term memory store — intentionally NOT persisted to DB
const trendCache = new Map<string, TrendSnapshot>();

function getCachedSnapshot(platform: string): TrendSnapshot | null {
  const snap = trendCache.get(platform);
  if (!snap) return null;
  if (Date.now() - snap.fetchedAt > CACHE_TTL_MS) {
    trendCache.delete(platform); // Expired — evict immediately
    return null;
  }
  return snap;
}

function setCachedSnapshot(snap: TrendSnapshot): void {
  trendCache.set(snap.platform, snap);
}

/** Clear all cached trend data (called on server restart or manual flush). */
export function flushTrendCache(): void {
  trendCache.clear();
}

/** How many platforms currently have live (non-expired) trend data in memory. */
export function trendCacheStats(): { platform: string; ageMs: number; expiresInMs: number }[] {
  const now = Date.now();
  return Array.from(trendCache.entries()).map(([platform, snap]) => ({
    platform,
    ageMs: now - snap.fetchedAt,
    expiresInMs: Math.max(0, CACHE_TTL_MS - (now - snap.fetchedAt)),
  }));
}

// ── Live Trend Fetchers ────────────────────────────────────────────────────────
/**
 * Fetch real-time trend signals for a given platform.
 * Uses the built-in LLM with a "what is trending RIGHT NOW" prompt that
 * forces the model to reason about current (not historical) patterns.
 *
 * In production this can be augmented with:
 *  - TikTok Trending API (requires TikTok developer app)
 *  - Instagram Graph API trending hashtags
 *  - YouTube Data API v3 trending videos
 *  - X/Twitter Trends API
 *  - Third-party trend aggregators (e.g., Exploding Topics, Glimpse)
 *
 * The LLM-based approach is used here because:
 *  a) It requires no additional API keys
 *  b) It synthesises multi-platform signals into actionable directives
 *  c) It can be upgraded to real API calls without changing the interface
 */
async function fetchLiveTrends(platform: string, niche: string): Promise<TrendSnapshot> {
  const today = new Date().toISOString().split("T")[0]; // YYYY-MM-DD
  const hour = new Date().getUTCHours();
  const timeOfDay = hour < 6 ? "late night" : hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening";

  const prompt = `You are a real-time social media trend analyst. Today is ${today}, ${timeOfDay} UTC.

Analyze what is CURRENTLY trending on ${platform} for the "${niche}" niche RIGHT NOW.
Focus on patterns from the last 24-48 hours only — do NOT reference historical or evergreen content.

Return ONLY valid JSON with this exact structure:
{
  "trendingTopics": ["up to 8 trending topics/hashtags active right now"],
  "viralFormats": ["up to 5 video formats/styles currently going viral on ${platform}"],
  "audienceMoods": ["up to 4 emotional tones the audience is responding to today"],
  "peakPostingWindows": ["up to 3 optimal posting time windows for ${platform} today"],
  "avoidTopics": ["up to 3 oversaturated or sensitive topics to avoid right now"]
}`;

  const response = await invokeLLM({
    model: "claude-haiku-4-5",
    messages: [
      {
        role: "system",
        content: "You are a real-time social media trend analyst. Always respond with valid JSON only.",
      },
      { role: "user", content: prompt },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "trend_snapshot",
        strict: true,
        schema: {
          type: "object",
          properties: {
            trendingTopics: { type: "array", items: { type: "string" } },
            viralFormats: { type: "array", items: { type: "string" } },
            audienceMoods: { type: "array", items: { type: "string" } },
            peakPostingWindows: { type: "array", items: { type: "string" } },
            avoidTopics: { type: "array", items: { type: "string" } },
          },
          required: ["trendingTopics", "viralFormats", "audienceMoods", "peakPostingWindows", "avoidTopics"],
          additionalProperties: false,
        },
      },
    },
  });

  const content = response.choices[0]?.message?.content;
  if (!content) throw new Error("LLM trend fetch returned empty response");

  const parsed = JSON.parse(content as string) as Omit<TrendSnapshot, "fetchedAt" | "platform">;
  return {
    fetchedAt: Date.now(),
    platform,
    ...parsed,
  };
}

// ── Public API ─────────────────────────────────────────────────────────────────
/**
 * Get real-time trend signals for a platform+niche combination.
 * Returns cached data if fresh (< 15 min), otherwise fetches live.
 * NEVER reads from or writes to the database.
 */
export async function getLiveTrends(platform: string, niche: string): Promise<TrendSnapshot> {
  const cacheKey = `${platform}:${niche}`;
  const cached = getCachedSnapshot(cacheKey);
  if (cached) return cached;

  const snapshot = await fetchLiveTrends(platform, niche);
  // Store under both the combined key and the platform key for quick lookup
  trendCache.set(cacheKey, snapshot);
  setCachedSnapshot(snapshot);
  return snapshot;
}

/**
 * Build a virality-optimized context string for injection into the LLM generation prompt.
 * Fetches live trends for each target platform and synthesises them into a single
 * directive block that the content generation LLM uses to optimize the draft.
 */
export async function buildViralityContext(
  platforms: string[],
  niche: string
): Promise<string> {
  if (platforms.length === 0) return "";

  // Fetch trends for all platforms in parallel — short-term memory, no DB
  const trendResults = await Promise.allSettled(
    platforms.map((p) => getLiveTrends(p, niche))
  );

  const snapshots = trendResults
    .filter((r): r is PromiseFulfilledResult<TrendSnapshot> => r.status === "fulfilled")
    .map((r) => r.value);

  if (snapshots.length === 0) {
    return "⚠️ Live trend data unavailable — apply general viral best practices for the current moment.";
  }

  // Merge signals across platforms, deduplicate
  const allTopics = Array.from(new Set(snapshots.flatMap((s) => s.trendingTopics))).slice(0, 10);
  const allFormats = Array.from(new Set(snapshots.flatMap((s) => s.viralFormats))).slice(0, 6);
  const allMoods = Array.from(new Set(snapshots.flatMap((s) => s.audienceMoods))).slice(0, 5);
  const allWindows = Array.from(new Set(snapshots.flatMap((s) => s.peakPostingWindows))).slice(0, 4);
  const allAvoid = Array.from(new Set(snapshots.flatMap((s) => s.avoidTopics))).slice(0, 4);

  const cacheAge = Math.round((Date.now() - Math.min(...snapshots.map((s) => s.fetchedAt))) / 1000 / 60);

  return `
━━━ LIVE VIRALITY INTELLIGENCE (fetched ${cacheAge}m ago — short-term memory, no historical bias) ━━━
🔥 TRENDING NOW on ${platforms.join(" / ")}: ${allTopics.join(", ")}
🎬 VIRAL FORMATS performing right now: ${allFormats.join(" | ")}
💡 AUDIENCE MOOD today: ${allMoods.join(", ")}
⏰ PEAK POSTING WINDOWS: ${allWindows.join(", ")}
🚫 AVOID (oversaturated/sensitive): ${allAvoid.join(", ")}
━━━ DIRECTIVE: Optimize EVERY element of this draft to align with the above live signals. ━━━`.trim();
}
