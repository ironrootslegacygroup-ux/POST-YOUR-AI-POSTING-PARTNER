/** Scan cadence (Joseph, Dec 23): daily + weekly + monthly scans required.
 * Daily catches a same-style view drop (e.g. ~1,000 views) the next day,
 * before posting six more in that style: tweak ONE variable, re-post, and
 * recovery identifies the likely cause. Weekly = pattern rollup. Monthly
 * = core review. Niche-agnostic; a drop only creates a TESTING candidate
 * tweak and nothing here ever auto-changes core rules. */

export type ScanCadenceKind = "daily" | "weekly" | "monthly";

export interface ScanCadenceConfig {
  daily: { enabled: boolean; intervalHours: number };
  weekly: { enabled: boolean; intervalDays: number };
  monthly: { enabled: boolean; intervalDays: number };
  dropPercentThreshold: number;
  dropViewsThreshold: number;
  baselineWindow: number;
  minBaselinePosts: number;
}

export type ScanCadenceConfigInput = {
  daily?: Partial<ScanCadenceConfig["daily"]>;
  weekly?: Partial<ScanCadenceConfig["weekly"]>;
  monthly?: Partial<ScanCadenceConfig["monthly"]>;
  dropPercentThreshold?: number;
  dropViewsThreshold?: number;
  baselineWindow?: number;
  minBaselinePosts?: number;
};

export const DEFAULT_SCAN_CADENCE_CONFIG: ScanCadenceConfig = {
  daily: { enabled: true, intervalHours: 24 },
  weekly: { enabled: true, intervalDays: 7 },
  monthly: { enabled: true, intervalDays: 30 },
  dropPercentThreshold: 30,
  dropViewsThreshold: 500,
  baselineWindow: 6,
  minBaselinePosts: 2,
};

function num(v: unknown, fallback: number, min: number, max: number): number {
  const n = typeof v === "string" ? Number(v) : (v as number);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}
function bool(v: unknown, fallback: boolean): boolean {
  if (typeof v === "boolean") return v;
  if (typeof v === "string") {
    const s = v.trim().toLowerCase();
    if (["1", "true", "yes", "on"].includes(s)) return true;
    if (["0", "false", "no", "off"].includes(s)) return false;
  }
  return fallback;
}

/** Env overrides (plain, non-secret): SCAN_DAILY_ENABLED, SCAN_WEEKLY_ENABLED,
 * SCAN_MONTHLY_ENABLED, SCAN_DROP_PERCENT_THRESHOLD,
 * SCAN_DROP_VIEWS_THRESHOLD, SCAN_BASELINE_WINDOW, SCAN_MIN_BASELINE_POSTS. */
export function resolveScanCadenceConfig(
  input: ScanCadenceConfigInput = {},
  env: Record<string, string | undefined> = {},
): ScanCadenceConfig {
  const d = DEFAULT_SCAN_CADENCE_CONFIG;
  return {
    daily: {
      enabled: bool(input.daily?.enabled ?? env.SCAN_DAILY_ENABLED, d.daily.enabled),
      intervalHours: num(input.daily?.intervalHours, d.daily.intervalHours, 1, 168),
    },
    weekly: {
      enabled: bool(input.weekly?.enabled ?? env.SCAN_WEEKLY_ENABLED, d.weekly.enabled),
      intervalDays: num(input.weekly?.intervalDays, d.weekly.intervalDays, 1, 31),
    },
    monthly: {
      enabled: bool(input.monthly?.enabled ?? env.SCAN_MONTHLY_ENABLED, d.monthly.enabled),
      intervalDays: num(input.monthly?.intervalDays, d.monthly.intervalDays, 7, 92),
    },
    dropPercentThreshold: num(input.dropPercentThreshold ?? env.SCAN_DROP_PERCENT_THRESHOLD, d.dropPercentThreshold, 0, 100),
    dropViewsThreshold: num(input.dropViewsThreshold ?? env.SCAN_DROP_VIEWS_THRESHOLD, d.dropViewsThreshold, 0, Number.MAX_SAFE_INTEGER),
    baselineWindow: Math.round(num(input.baselineWindow ?? env.SCAN_BASELINE_WINDOW, d.baselineWindow, 1, 100)),
    minBaselinePosts: Math.round(num(input.minBaselinePosts ?? env.SCAN_MIN_BASELINE_POSTS, d.minBaselinePosts, 1, 100)),
  };
}

export interface OwnPostMetric {
  id: string | number;
  styleKey?: string | null;
  editingStyle?: string | null;
  views: number;
  postedAt: Date | string | number;
  platform?: string | null;
}

const styleOf = (p: OwnPostMetric) => (p.styleKey ?? p.editingStyle ?? "").trim().toLowerCase();
const timeOf = (p: OwnPostMetric) => new Date(p.postedAt).getTime();

export function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export interface TestingCandidateTweak {
  rule: string;
  category: string;
  status: "testing";
  evidence: Record<string, unknown>;
}

export interface StyleDropResult {
  flagged: boolean;
  reason: "drop_detected" | "within_thresholds" | "insufficient_baseline" | "no_posts";
  latestPostId: string | number | null;
  styleKey: string | null;
  latestViews: number | null;
  baselineViews: number | null;
  baselineSource: "same_style" | "personal" | null;
  baselinePostIds: Array<string | number>;
  dropViews: number;
  dropPercent: number;
  thresholds: { dropPercent: number; dropViews: number };
  testingCandidate: TestingCandidateTweak | null;
  coreRulesChanged: false;
  nextAction: string;
}

export function buildTestingCandidate(args: {
  styleKey: string | null; latestPostId: string | number; latestViews: number;
  baselineViews: number; dropViews: number; dropPercent: number;
  baselineSource: "same_style" | "personal";
  baselinePostIds: Array<string | number>;
}): TestingCandidateTweak {
  const style = args.styleKey || "current";
  const base = Math.round(args.baselineViews);
  return {
    rule: "TESTING tweak for \"" + style + "\" style: change exactly one editing variable (hook, pacing, captions, cover, or length) on the next post and compare against the " + base + "-view baseline before posting more in this style.",
    category: "format",
    status: "testing",
    evidence: {
      source: "daily_scan_style_drop", styleKey: args.styleKey,
      latestPostId: args.latestPostId, latestViews: args.latestViews,
      baselineViews: args.baselineViews, baselineSource: args.baselineSource,
      baselinePostIds: args.baselinePostIds, dropViews: args.dropViews,
      dropPercent: Math.round(args.dropPercent * 10) / 10,
      mediaCount: 1 + args.baselinePostIds.length, accountCount: 1, nicheCount: 0,
      metricSummary: "Latest post " + args.latestViews + " views vs " + base + " baseline (-" + Math.round(args.dropViews) + ", -" + args.dropPercent.toFixed(1) + "%).",
    },
  };
}

/** Latest post vs recent same-style posts (preferred) or personal baseline.
 * Flag >30% OR >500-view drop by default; thresholds configurable. */
export function detectStyleDrop(
  posts: OwnPostMetric[],
  configInput: ScanCadenceConfigInput = {},
  env: Record<string, string | undefined> = {},
): StyleDropResult {
  const cfg = resolveScanCadenceConfig(configInput, env);
  const thresholds = { dropPercent: cfg.dropPercentThreshold, dropViews: cfg.dropViewsThreshold };
  const valid = posts
    .filter((p) => Number.isFinite(p.views) && p.views >= 0 && Number.isFinite(timeOf(p)))
    .sort((a, b) => timeOf(b) - timeOf(a));
  const base: StyleDropResult = {
    flagged: false, reason: "no_posts", latestPostId: null, styleKey: null,
    latestViews: null, baselineViews: null, baselineSource: null,
    baselinePostIds: [], dropViews: 0, dropPercent: 0, thresholds,
    testingCandidate: null, coreRulesChanged: false,
    nextAction: "No own-post metrics yet; run the daily own-analytics scan.",
  };
  if (!valid.length) return base;
  const latest = valid[0];
  const prior = valid.slice(1);
  const style = styleOf(latest);
  const sameStyle = style ? prior.filter((p) => styleOf(p) === style).slice(0, cfg.baselineWindow) : [];
  const useSame = sameStyle.length >= cfg.minBaselinePosts;
  const comparison = useSame ? sameStyle : prior.slice(0, cfg.baselineWindow);
  if (comparison.length < cfg.minBaselinePosts) {
    return { ...base, reason: "insufficient_baseline", latestPostId: latest.id,
      styleKey: style || null, latestViews: latest.views,
      nextAction: "Need " + cfg.minBaselinePosts + " prior posts for a baseline; keep scanning daily." };
  }
  const baselineViews = median(comparison.map((p) => p.views));
  const dropViews = baselineViews - latest.views;
  const dropPercent = baselineViews > 0 ? (dropViews / baselineViews) * 100 : 0;
  const flagged = dropViews > cfg.dropViewsThreshold || dropPercent > cfg.dropPercentThreshold;
  const baselineSource = useSame ? "same_style" as const : "personal" as const;
  return {
    flagged, reason: flagged ? "drop_detected" : "within_thresholds",
    latestPostId: latest.id, styleKey: style || null, latestViews: latest.views,
    baselineViews, baselineSource, baselinePostIds: comparison.map((p) => p.id),
    dropViews, dropPercent, thresholds,
    testingCandidate: flagged ? buildTestingCandidate({
      styleKey: style || null, latestPostId: latest.id, latestViews: latest.views,
      baselineViews, dropViews, dropPercent, baselineSource,
      baselinePostIds: comparison.map((p) => p.id),
    }) : null,
    coreRulesChanged: false,
    nextAction: flagged
      ? "Pause repeat posts in this style, apply the testing tweak to one post, then re-scan tomorrow."
      : "Within thresholds; keep the style and continue daily scans.",
  };
}

/** After a tweak: recovery toward baseline points at the tweaked variable. */
export function assessTweakRecovery(args: {
  baselineViews: number; droppedViews: number; nextViews: number;
  config?: ScanCadenceConfigInput;
}) {
  const cfg = resolveScanCadenceConfig(args.config);
  const remainingDrop = args.baselineViews - args.nextViews;
  const remainingPercent = args.baselineViews > 0 ? (remainingDrop / args.baselineViews) * 100 : 0;
  const recovered = remainingDrop <= cfg.dropViewsThreshold &&
    remainingPercent <= cfg.dropPercentThreshold && args.nextViews > args.droppedViews;
  return {
    recovered,
    likelyCause: recovered
      ? "The single tweaked style variable likely caused the drop; keep the tweak in testing until the weekly rollup confirms."
      : "Not recovered yet; the tweak did not fix it, so test a different single variable next.",
    remainingDropViews: remainingDrop, remainingDropPercent: remainingPercent,
    coreRulesChanged: false as const,
  };
}

/** Weekly pattern rollup: per-style medians over trailing 7 days. */
export function summarizeWeeklyPatterns(posts: OwnPostMetric[], now: Date | string | number = new Date()) {
  const end = new Date(now).getTime();
  const start = end - 7 * 24 * 3600 * 1000;
  const inWeek = posts.filter((p) => Number.isFinite(timeOf(p)) && timeOf(p) > start && timeOf(p) <= end);
  const byStyle = new Map<string, number[]>();
  for (const p of inWeek) {
    const k = styleOf(p) || "(untagged)";
    byStyle.set(k, [...(byStyle.get(k) ?? []), p.views]);
  }
  const styles = Array.from(byStyle.entries())
    .map(([styleKey, views]) => ({ styleKey, postCount: views.length,
      medianViews: median(views), totalViews: views.reduce((a: number, b: number) => a + b, 0) }))
    .sort((a, b) => b.medianViews - a.medianViews);
  return {
    windowStart: new Date(start).toISOString(), windowEnd: new Date(end).toISOString(),
    postCount: inWeek.length, styles,
    bestStyle: styles[0]?.styleKey ?? null,
    weakestStyle: styles.length > 1 ? styles[styles.length - 1].styleKey : null,
    coreRulesChanged: false as const,
  };
}

/** Monthly core review: recommendations only, never auto-applies. */
export function buildMonthlyCoreReview(args: {
  coreRules?: Array<{ id?: string | number; rule: string }>;
  candidates?: Array<{ id?: string | number; rule: string; status?: string }>;
}) {
  const testing = (args.candidates ?? []).filter((c) => !c.status || c.status === "testing");
  return {
    coreRuleCount: args.coreRules?.length ?? 0,
    testingCandidateCount: testing.length,
    recommendations: testing.map((c) => ({
      candidateId: c.id ?? null, rule: c.rule,
      action: "review_for_promotion_or_rejection" as const,
    })),
    autoApply: false as const, coreRulesChanged: false as const,
    note: "Monthly review only recommends; a human promotes or rejects candidates.",
  };
}

export interface DueScan {
  kind: ScanCadenceKind; due: boolean; enabled: boolean;
  lastRunAt: string | null; nextDueAt: string | null;
  actions: string[]; autoChangeCoreRules: false;
}

const CADENCE_ACTIONS: Record<ScanCadenceKind, string[]> = {
  daily: ["competitor_scan", "own_analytics_scan", "style_drop_detection"],
  weekly: ["pattern_rollup"],
  monthly: ["core_review"],
};

export function getDueScans(
  now: Date | string | number = new Date(),
  lastRunAt: Partial<Record<ScanCadenceKind, Date | string | number | null>> = {},
  configInput: ScanCadenceConfigInput = {},
  env: Record<string, string | undefined> = {},
): DueScan[] {
  const cfg = resolveScanCadenceConfig(configInput, env);
  const nowMs = new Date(now).getTime();
  const intervalMs: Record<ScanCadenceKind, number> = {
    daily: cfg.daily.intervalHours * 3600 * 1000,
    weekly: cfg.weekly.intervalDays * 24 * 3600 * 1000,
    monthly: cfg.monthly.intervalDays * 24 * 3600 * 1000,
  };
  return (Object.keys(CADENCE_ACTIONS) as ScanCadenceKind[]).map((kind) => {
    const enabled = cfg[kind].enabled;
    const raw = lastRunAt[kind];
    const last = raw ? new Date(raw).getTime() : null;
    const validLast = last !== null && Number.isFinite(last);
    const nextDue = validLast ? (last as number) + intervalMs[kind] : nowMs;
    return {
      kind, enabled, due: enabled && nowMs >= nextDue,
      lastRunAt: validLast ? new Date(last as number).toISOString() : null,
      nextDueAt: enabled ? new Date(nextDue).toISOString() : null,
      actions: CADENCE_ACTIONS[kind], autoChangeCoreRules: false as const,
    };
  });
}

export interface ScanCadenceHooks {
  competitorScan?: () => Promise<unknown>;
  ownAnalyticsScan?: () => Promise<OwnPostMetric[]>;
  createTestingCandidate?: (c: TestingCandidateTweak) => Promise<unknown>;
  weeklyPatternRollup?: (posts: OwnPostMetric[]) => Promise<unknown>;
  monthlyCoreReview?: () => Promise<unknown>;
  recordRun?: (kind: ScanCadenceKind, at: Date, result: unknown) => Promise<void>;
}

/** Scheduling hook runner: only due cadences, failures isolated, flagged
 * daily drop creates a testing candidate. No core-rule mutation hook. */
export async function runDueScans(args: {
  now?: Date | string | number;
  lastRunAt?: Partial<Record<ScanCadenceKind, Date | string | number | null>>;
  config?: ScanCadenceConfigInput;
  env?: Record<string, string | undefined>;
  hooks: ScanCadenceHooks;
}) {
  const now = args.now ? new Date(args.now) : new Date();
  const due = getDueScans(now, args.lastRunAt, args.config, args.env);
  const results: Array<Record<string, unknown>> = [];
  let ownPosts: OwnPostMetric[] | null = null;
  const loadOwn = async () => {
    if (ownPosts === null) ownPosts = (await args.hooks.ownAnalyticsScan?.()) ?? [];
    return ownPosts;
  };
  for (const scan of due) {
    if (!scan.due) {
      results.push({ kind: scan.kind, ran: false, due: false, nextDueAt: scan.nextDueAt });
      continue;
    }
    try {
      let detail: unknown;
      if (scan.kind === "daily") {
        const competitor = await args.hooks.competitorScan?.();
        const posts = await loadOwn();
        const drop = detectStyleDrop(posts, args.config, args.env);
        let candidate: unknown = null;
        if (drop.flagged && drop.testingCandidate && args.hooks.createTestingCandidate) {
          candidate = await args.hooks.createTestingCandidate(drop.testingCandidate);
        }
        detail = { competitor: competitor ?? null, ownPostCount: posts.length, drop, candidate };
      } else if (scan.kind === "weekly") {
        const posts = await loadOwn();
        detail = args.hooks.weeklyPatternRollup
          ? await args.hooks.weeklyPatternRollup(posts)
          : summarizeWeeklyPatterns(posts, now);
      } else {
        detail = args.hooks.monthlyCoreReview
          ? await args.hooks.monthlyCoreReview()
          : buildMonthlyCoreReview({});
      }
      await args.hooks.recordRun?.(scan.kind, now, detail);
      results.push({ kind: scan.kind, ran: true, due: true, detail, coreRulesChanged: false });
    } catch (e) {
      results.push({ kind: scan.kind, ran: false, due: true,
        error: e instanceof Error ? e.message : String(e), coreRulesChanged: false });
    }
  }
  return { ranAt: now.toISOString(), scans: results, coreRulesChanged: false as const };
}
