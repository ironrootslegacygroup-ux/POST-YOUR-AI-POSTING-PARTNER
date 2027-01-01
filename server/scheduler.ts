/**
 * Real best-time slot picker (Joseph's design, Jan 1 2027).
 *
 * When an account hits the 2-posts/day cap on a platform, POST schedules the
 * overflow for the best upcoming day/time instead of a fixed clock slot:
 * candidate slots are ranked by the creator's OWN past engagement
 * (post_performance views/likes/comments/shares by weekday + hour in their
 * timezone), the picker works around everything already posted/scheduled
 * that day, and it never puts more than MAX_PER_DAY on one platform/account
 * in one local day, nor two posts in the same slot.
 *
 * Honesty rules: engagement is only ever measured data passed in by the
 * caller — unavailable metrics are excluded, never guessed. With too little
 * history the picker falls back to the personal-layer best time, then to
 * sensible defaults, and labels the source so the UI can say "estimated".
 */
export const MAX_POSTS_PER_DAY = 2;
export const DEFAULT_TIME_ZONE = "America/New_York";

export interface EngagementSample {
  postedAt: Date;
  views?: number | null;
  likes?: number | null;
  comments?: number | null;
  shares?: number | null;
}

export type SlotSource = "engagement" | "personal_best" | "default";

export interface PickedSlot {
  at: Date;
  source: SlotSource;
  /** Plain-language why, safe to show the creator. */
  reason: string;
  /** Measured samples behind an engagement pick (0 for fallbacks). */
  sampleCount: number;
}

/** Parse the metrics JSON stored on post_performance; nulls stay null. */
export function sampleFromMetrics(postedAt: Date, metricsRaw: unknown): EngagementSample | null {
  let m: Record<string, unknown> | null = null;
  if (typeof metricsRaw === "string") { try { m = JSON.parse(metricsRaw); } catch { return null; } }
  else if (metricsRaw && typeof metricsRaw === "object") m = metricsRaw as Record<string, unknown>;
  if (!m) return null;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const s: EngagementSample = { postedAt, views: num(m.views), likes: num(m.likes), comments: num(m.comments), shares: num(m.shares) };
  // No measured number at all = unavailable, not zero. Exclude it.
  if (s.views == null && s.likes == null && s.comments == null && s.shares == null) return null;
  return s;
}

function engagementScore(s: EngagementSample): number {
  // Views are the headline; likes/comments/shares weigh more per unit.
  return (s.views ?? 0) + (s.likes ?? 0) * 10 + (s.comments ?? 0) * 25 + (s.shares ?? 0) * 25;
}

// ── Timezone helpers (Intl only, no deps) ────────────────────────────────────
const dtfCache = new Map<string, Intl.DateTimeFormat>();
function dtf(tz: string): Intl.DateTimeFormat {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, weekday: "short" });
    dtfCache.set(tz, f);
  }
  return f;
}
const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export interface ZonedParts { year: number; month: number; day: number; hour: number; minute: number; weekday: number }
export function zonedParts(d: Date, tz: string): ZonedParts {
  const p: Record<string, string> = {};
  for (const part of dtf(tz).formatToParts(d)) p[part.type] = part.value;
  return {
    year: Number(p.year), month: Number(p.month), day: Number(p.day),
    hour: Number(p.hour) % 24, minute: Number(p.minute),
    weekday: WEEKDAYS[p.weekday] ?? 0,
  };
}
export function localDayKey(d: Date, tz: string): string {
  const p = zonedParts(d, tz);
  return `${p.year}-${p.month}-${p.day}`;
}
/** UTC instant for a wall-clock date+hour in tz (iterative offset fix; DST-safe enough for hourly slots). */
export function zonedTimeToUtc(year: number, month: number, day: number, hour: number, tz: string): Date {
  let guess = Date.UTC(year, month - 1, day, hour, 0, 0);
  for (let i = 0; i < 3; i++) {
    const p = zonedParts(new Date(guess), tz);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, 0);
    const diff = Date.UTC(year, month - 1, day, hour, 0, 0) - asUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess);
}
function addLocalDays(p: ZonedParts, days: number): { year: number; month: number; day: number; weekday: number } {
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), weekday: (p.weekday + days) % 7 };
}

// Candidate local hours worth considering. Defaults lean into the proven
// 3–7pm ET window first (personal layer), then lunch, then morning.
const CANDIDATE_HOURS = [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22];
const DEFAULT_HOUR_RANK = [17, 16, 18, 12, 19, 15, 11, 9, 20, 13, 14, 10, 8, 21, 7, 22, 6];
const MIN_SAMPLES_FOR_ENGAGEMENT = 4;
const HORIZON_DAYS = 14;
const MIN_LEAD_MS = 15 * 60_000;

export interface PickSlotInput {
  now?: Date;
  timeZone?: string;
  samples?: EngagementSample[];
  /** Timestamps already occupying this platform/account: posted today + pending/processing scheduled. */
  occupied?: Date[];
  maxPerDay?: number;
  /** Personal-layer best local hour (e.g. 17 for the 3–7pm window), if known. */
  personalBestHour?: number | null;
}

/**
 * Pick the best upcoming slot. Queue-aware: days already at the cap are
 * skipped, an occupied hour is never reused, and a second same-day slot is
 * pushed at least 3 hours from the first when an alternative exists.
 */
export function pickBestSlot(input: PickSlotInput = {}): PickedSlot {
  const now = input.now ?? new Date();
  const tz = input.timeZone || DEFAULT_TIME_ZONE;
  const maxPerDay = input.maxPerDay ?? MAX_POSTS_PER_DAY;
  const occupied = input.occupied ?? [];
  const samples = (input.samples ?? []).filter((s) => engagementScore(s) > 0);
  const useEngagement = samples.length >= MIN_SAMPLES_FOR_ENGAGEMENT;

  // Engagement averages: exact weekday+hour, smoothed with hour-only and
  // weekday-only so sparse history still ranks sensibly.
  const bucket = new Map<string, { total: number; n: number }>();
  const add = (key: string, v: number) => { const b = bucket.get(key) ?? { total: 0, n: 0 }; b.total += v; b.n++; bucket.set(key, b); };
  for (const s of samples) {
    const p = zonedParts(s.postedAt, tz);
    const v = engagementScore(s);
    add(`wh:${p.weekday}:${p.hour}`, v); add(`h:${p.hour}`, v); add(`w:${p.weekday}`, v); add("all", v);
  }
  const avg = (key: string) => { const b = bucket.get(key); return b ? b.total / b.n : null; };
  const overall = avg("all") ?? 0;
  const engagementRank = (weekday: number, hour: number): number => {
    const wh = avg(`wh:${weekday}:${hour}`), h = avg(`h:${hour}`), w = avg(`w:${weekday}`);
    // Weighted blend; exact bucket dominates when it exists.
    let score = 0, weight = 0;
    if (wh != null) { score += wh * 4; weight += 4; }
    if (h != null) { score += h * 2; weight += 2; }
    if (w != null) { score += w * 1; weight += 1; }
    if (!weight) return overall * 0.5; // untested slot: below proven average, not zero
    // Shrink toward the overall average by evidence weight, so a proven
    // weekday+hour beats an hour-only guess on an untested day.
    return (score + overall) / (weight + 1);
  };

  const occupiedByDay = new Map<string, Date[]>();
  for (const o of occupied) {
    const k = localDayKey(o, tz);
    occupiedByDay.set(k, [...(occupiedByDay.get(k) ?? []), o]);
  }

  const today = zonedParts(now, tz);
  type Cand = { at: Date; dayOffset: number; hour: number; score: number };
  const candidates: Cand[] = [];
  for (let d = 0; d <= HORIZON_DAYS; d++) {
    const date = addLocalDays(today, d);
    const dayKey = `${date.year}-${date.month}-${date.day}`;
    const dayOccupied = occupiedByDay.get(dayKey) ?? [];
    if (dayOccupied.length >= maxPerDay) continue; // cap: full day, skip entirely
    for (const hour of CANDIDATE_HOURS) {
      const at = zonedTimeToUtc(date.year, date.month, date.day, hour, tz);
      if (at.getTime() <= now.getTime() + MIN_LEAD_MS) continue;
      // Never reuse an occupied slot hour on this platform/account.
      if (dayOccupied.some((o) => zonedParts(o, tz).hour === hour)) continue;
      let score: number;
      if (useEngagement) {
        score = engagementRank(date.weekday, hour);
      } else if (input.personalBestHour != null) {
        // Rank by distance from the personal best hour, defaults as tiebreak.
        score = 100 - Math.abs(hour - input.personalBestHour) * 10 - DEFAULT_HOUR_RANK.indexOf(hour) * 0.1;
      } else {
        score = 100 - DEFAULT_HOUR_RANK.indexOf(hour);
      }
      // Spread same-day posts: penalize slots <3h from one already that day.
      if (dayOccupied.some((o) => Math.abs(zonedParts(o, tz).hour - hour) < 3)) score *= 0.6;
      // Slight recency preference: a marginal gain two weeks out isn't worth
      // the wait, a big one is.
      score *= Math.pow(0.97, d);
      candidates.push({ at, dayOffset: d, hour, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.at.getTime() - b.at.getTime());
  const best = candidates[0];
  if (!best) {
    // Horizon fully booked (shouldn't happen at 2/day): fall back past it.
    const date = addLocalDays(today, HORIZON_DAYS + 1);
    return { at: zonedTimeToUtc(date.year, date.month, date.day, 17, tz), source: "default", reason: "Queue is full for the next two weeks; scheduled at the first open day (estimated).", sampleCount: samples.length };
  }
  const when = best.at.toLocaleString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  if (useEngagement) {
    return { at: best.at, source: "engagement", sampleCount: samples.length, reason: `Best slot from your past engagement (${samples.length} measured posts): ${when}.` };
  }
  if (input.personalBestHour != null) {
    return { at: best.at, source: "personal_best", sampleCount: samples.length, reason: `Scheduled near your best posting window: ${when} (estimated until more posts are measured).` };
  }
  return { at: best.at, source: "default", sampleCount: samples.length, reason: `Scheduled for a strong default window: ${when} (estimated until your posts build a track record).` };
}

/** Extract a best local hour from a personal-layer label like "afternoon (3-7pm ET)". */
export function personalBestHourFromLabel(label: string | null | undefined): number | null {
  if (!label) return null;
  const m = label.match(/(\d{1,2})\s*(am|pm)?\s*[-–]\s*(\d{1,2})\s*(am|pm)/i);
  if (m) {
    let start = Number(m[1]); const endMer = m[4].toLowerCase(); let end = Number(m[3]);
    if (endMer === "pm" && end < 12) end += 12;
    if ((m[2]?.toLowerCase() ?? endMer) === "pm" && start < 12) start += 12;
    return Math.round((start + end) / 2);
  }
  const single = label.match(/(\d{1,2})\s*(am|pm)/i);
  if (single) { let h = Number(single[1]); if (single[2].toLowerCase() === "pm" && h < 12) h += 12; return h; }
  if (/afternoon/i.test(label)) return 17;
  if (/evening/i.test(label)) return 19;
  if (/midday|lunch/i.test(label)) return 12;
  if (/morning/i.test(label)) return 9;
  return null;
}
