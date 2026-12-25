// Profile Scan (step 1): analyze synced post_performance + captions into a
// stored personal profile: style, food vs product/other baselines, patterns, goals.
import { and, desc, eq } from "drizzle-orm";
import { postPerformance, socialConnections } from "../drizzle/schema";
import { ensurePostPerformanceColumns, getCreatorProfile, getDb, upsertCreatorProfile } from "./db";
import { refreshPerformance } from "./performance";
import { loadMergedProfile, mergeManualIntoProfile, parseProfileData } from "./personalLayer";

type Metrics = { views?: number | null; reach?: number | null; likes?: number | null; comments?: number | null; shares?: number | null; saves?: number | null };
type Row = { caption: string | null; mediaType: string | null; postedAt: Date | null; metricsStatus: string; m: Metrics; category: "food" | "product" | "other" };

const FOOD = ["lady lola", "food truck", "taco", "pepito", "burger", "pizza", "sandwich", "arepa", "empanada", "burrito", "quesadilla", "nachos", "fries", "menu", "delicious", "tasty", "yummy", "food", "eat", "kitchen", "chef", "recipe", "cooking", "hungry", "lunch", "dinner", "breakfast", "brunch", "flavor", "grilled", "chicken", "beef", "pork", "cheese", "sauce", "truck", "catering", "restaurant"] ;
const PRODUCT = ["shop", "buy", "link in bio", "amazon", "product", "order now", "discount", "sale", "off", "promo", "checkout", "gadget", "unboxing", "must have", "tiktok shop", "store"] ;
const STOP = new Set("the a an and or to of in on for with your you our we is are this that it its at by from as be have has will just get got one all out up so if but not no yes day today new more now here there what when who how why can do does did was were been being i me my mine he she they them his her their".split(" "));

function parseMetrics(raw: string | null): Metrics { try { return JSON.parse(raw ?? "{}") as Metrics; } catch { return {}; } }
function classify(caption: string): Row["category"] {
  const t = " " + caption.toLowerCase() + " ";
  const score = (words: string[]) => words.reduce((n, w) => n + (t.includes(w) ? 1 : 0), 0);
  const food = score(FOOD); const product = score(PRODUCT);
  if (food > 0 && food >= product) return "food";
  if (product > 0) return "product";
  return "other";
}
const num = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const round1 = (v: number) => Math.round(v * 10) / 10;
function stats(values: number[]) {
  if (!values.length) return { count: 0, total: 0, avg: null as number | null, median: null as number | null, min: null as number | null, max: null as number | null };
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  const median = s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  return { count: s.length, total: s.reduce((a, b) => a + b, 0), avg: round1(s.reduce((a, b) => a + b, 0) / s.length), median, min: s[0], max: s[s.length - 1] };
}
function hashtags(caption: string) { return (caption.match(/#[A-Za-z0-9_]+/g) ?? []).map((h) => h.toLowerCase()); }
function emojiCount(caption: string) { return (caption.match(/[\u2600-\u27BF\uD83C-\uDBFF\uDC00-\uDFFF]/g) ?? []).length; }
function hookOf(caption: string) { const first = caption.trim().split(/\n/)[0]?.trim() ?? ""; return first.slice(0, 120); }
function hourET(d: Date | null) { if (!d) return null; const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hour12: false }).format(d)); return h === 24 ? 0 : h; }
function bucketOf(hour: number | null) { if (hour == null) return "unknown"; if (hour < 6) return "late night (12-6am ET)"; if (hour < 11) return "morning (6-11am ET)"; if (hour < 15) return "midday (11am-3pm ET)"; if (hour < 19) return "afternoon (3-7pm ET)"; return "evening (7pm-12am ET)"; }

function baseline(rows: Row[]) {
  const views = rows.map((r) => num(r.m.views)).filter((v): v is number => v != null);
  const reach = rows.map((r) => num(r.m.reach)).filter((v): v is number => v != null);
  const likes = rows.map((r) => num(r.m.likes) ?? 0);
  const comments = rows.map((r) => num(r.m.comments) ?? 0);
  const engagement = rows.map((r) => (num(r.m.likes) ?? 0) + (num(r.m.comments) ?? 0) + (num(r.m.shares) ?? 0) + (num(r.m.saves) ?? 0));
  const dates = rows.map((r) => r.postedAt).filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime());
  return {
    posts: rows.length,
    viewsAvailable: views.length,
    viewsUnavailable: rows.length - views.length,
    views: stats(views),
    reach: stats(reach),
    likes: stats(likes),
    comments: stats(comments),
    engagement: stats(engagement),
    avgCaptionChars: rows.length ? round1(rows.reduce((n, r) => n + (r.caption ?? "").length, 0) / rows.length) : null,
    avgHashtags: rows.length ? round1(rows.reduce((n, r) => n + hashtags(r.caption ?? "").length, 0) / rows.length) : null,
    oldest: dates[0]?.toISOString() ?? null,
    newest: dates[dates.length - 1]?.toISOString() ?? null,
  };
}

function patternGroup(rows: Row[]) {
  if (!rows.length) return null;
  const pct = (fn: (r: Row) => boolean) => Math.round((rows.filter(fn).length / rows.length) * 100);
  const buckets = new Map<string, number>();
  for (const r of rows) { const b = bucketOf(hourET(r.postedAt)); buckets.set(b, (buckets.get(b) ?? 0) + 1); }
  const types = new Map<string, number>();
  for (const r of rows) { const t = r.mediaType ?? "UNKNOWN"; types.set(t, (types.get(t) ?? 0) + 1); }
  return {
    posts: rows.length,
    avgViews: stats(rows.map((r) => num(r.m.views)).filter((v): v is number => v != null)).avg,
    avgLikes: stats(rows.map((r) => num(r.m.likes) ?? 0)).avg,
    avgCaptionChars: round1(rows.reduce((n, r) => n + (r.caption ?? "").length, 0) / rows.length),
    avgHookChars: round1(rows.reduce((n, r) => n + hookOf(r.caption ?? "").length, 0) / rows.length),
    avgHashtags: round1(rows.reduce((n, r) => n + hashtags(r.caption ?? "").length, 0) / rows.length),
    avgEmoji: round1(rows.reduce((n, r) => n + emojiCount(r.caption ?? ""), 0) / rows.length),
    questionHookPct: pct((r) => hookOf(r.caption ?? "").includes("?")),
    povHookPct: pct((r) => /^pov\b/i.test(hookOf(r.caption ?? ""))),
    numberHookPct: pct((r) => /\d/.test(hookOf(r.caption ?? ""))),
    ctaPct: pct((r) => /link in bio|comment|follow|share|save this|tag /i.test(r.caption ?? "")),
    foodPct: pct((r) => r.category === "food"),
    postTimeBuckets: Array.from(buckets.entries()).sort((a, b) => b[1] - a[1]).map(([bucket, count]) => ({ bucket, count })),
    mediaTypes: Array.from(types.entries()).sort((a, b) => b[1] - a[1]).map(([type, count]) => ({ type, count })),
    exampleHooks: rows.slice(0, 3).map((r) => hookOf(r.caption ?? "")).filter(Boolean),
  };
}

export async function getStoredProfile(userId: number) {
  const row = await getCreatorProfile(userId);
  if (!row) return null;
  let profile: unknown = null;
  try { profile = row.profileData ? JSON.parse(row.profileData) : null; } catch { profile = null; }
  return { handle: row.handle, platform: row.platform, sampleSize: row.sampleSize, lastScannedAt: row.lastScannedAt?.toISOString() ?? null, profile };
}

export async function scanProfile(userId: number, opts: { syncFirst?: boolean } = {}) {
  const sync = opts.syncFirst ? await refreshPerformance(userId) : null;
  await ensurePostPerformanceColumns();
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const conns = await db.select().from(socialConnections).where(and(eq(socialConnections.userId, userId), eq(socialConnections.platform, "instagram")));
  const handle = conns.find((c) => c.isActive)?.accountHandle ?? conns[0]?.accountHandle ?? null;
  let raw = await db.select().from(postPerformance).where(and(eq(postPerformance.userId, userId), eq(postPerformance.platform, "instagram"))).orderBy(desc(postPerformance.postedAt));
  if (!raw.length) raw = await db.select().from(postPerformance).where(eq(postPerformance.userId, userId)).orderBy(desc(postPerformance.postedAt));
  const rows: Row[] = raw.map((r) => ({ caption: r.caption, mediaType: r.mediaType, postedAt: r.postedAt, metricsStatus: r.metricsStatus, m: parseMetrics(r.metrics), category: classify(r.caption ?? "") }));
  const food = rows.filter((r) => r.category === "food");
  const product = rows.filter((r) => r.category === "product");
  const other = rows.filter((r) => r.category === "other");
  const productOther = [...product, ...other];
  const baselines = { all: baseline(rows), food: baseline(food), productOther: baseline(productOther), product: baseline(product), other: baseline(other) };
  const withViews = rows.filter((r) => num(r.m.views) != null).sort((a, b) => (num(b.m.views) ?? 0) - (num(a.m.views) ?? 0));
  const ranked = withViews.length >= 8 ? withViews : [...rows].sort((a, b) => (num(b.m.likes) ?? 0) - (num(a.m.likes) ?? 0));
  const q = Math.max(1, Math.floor(ranked.length / 4));
  const patterns = { rankedBy: withViews.length >= 8 ? "views" : "likes", top: patternGroup(ranked.slice(0, q)), bottom: patternGroup(ranked.slice(-q)) };
  const tagCounts = new Map<string, number>(); const wordCounts = new Map<string, number>();
  for (const r of rows) {
    for (const h of hashtags(r.caption ?? "")) tagCounts.set(h, (tagCounts.get(h) ?? 0) + 1);
    for (const w of (r.caption ?? "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/)) if (w.length > 2 && !STOP.has(w)) wordCounts.set(w, (wordCounts.get(w) ?? 0) + 1);
  }
  const topEntries = (m: Map<string, number>, n: number) => Array.from(m.entries()).sort((a, b) => b[1] - a[1]).slice(0, n).map(([value, count]) => ({ value, count }));
  const style = {
    avgCaptionChars: baselines.all.avgCaptionChars,
    avgHashtags: baselines.all.avgHashtags,
    avgEmoji: rows.length ? round1(rows.reduce((n, r) => n + emojiCount(r.caption ?? ""), 0) / rows.length) : null,
    captionCoveragePct: rows.length ? Math.round((rows.filter((r) => (r.caption ?? "").trim()).length / rows.length) * 100) : 0,
    topHashtags: topEntries(tagCounts, 10),
    topWords: topEntries(wordCounts, 15),
    categoryMix: { food: food.length, product: product.length, other: other.length },
    mediaTypes: patternGroup(rows)?.mediaTypes ?? [],
    postTimeBuckets: patternGroup(rows)?.postTimeBuckets ?? [],
  };
  const medianViews = baselines.all.views.median;
  const topViews = baselines.all.views.max;
  const recent90 = rows.filter((r) => r.postedAt && Date.now() - r.postedAt.getTime() < 90 * 86400000).length;
  const goals = {
    targetViewsPerPost: medianViews != null ? Math.ceil(medianViews * 1.25) : null,
    stretchViewsPerPost: topViews,
    postsLast90Days: recent90,
    suggestedCadence: recent90 < 12 ? "Build toward 3-4 posts/week so baselines move; recent cadence is under 1/week." : "Keep at least the recent cadence while testing top-pattern hooks.",
    focus: baselines.food.views.avg != null && baselines.productOther.views.avg != null ? (baselines.food.views.avg >= baselines.productOther.views.avg ? "Food is the stronger views baseline: lead with food hooks, use product/other as support." : "Product/other is the stronger measured views baseline; food views are mostly unavailable pre-conversion, so judge food by likes/comments until new food posts accumulate views.") : "New posts are the measured views baseline; older food views are unavailable from Instagram insights, so judge older food by likes/comments and new food posts by views.",
  };
  const audit = {
    syncedPosts: rows.length,
    viewsAvailable: baselines.all.viewsAvailable,
    viewsUnavailable: baselines.all.viewsUnavailable,
    totalViewsMeasured: baselines.all.views.total,
    topViewsMeasured: topViews,
    note: "Instagram insights returns views only for media posted after the account became professional. Older (mostly food) media returns no views/reach; those rows are stored as unavailable and excluded from views averages instead of substituting reach. Grid view counts for those older reels are not exposed by the Graph API.",
    syncStatus: sync ?? null,
  };
  const summary: string[] = [];
  summary.push(`${rows.length} Instagram posts scanned${handle ? " for " + (handle.startsWith("@") ? handle : "@" + handle) : ""}: ${food.length} food, ${product.length} product, ${other.length} other.`);
  if (medianViews != null) summary.push(`Measured views baseline: median ${medianViews}, avg ${baselines.all.views.avg}, top ${topViews} across ${baselines.all.viewsAvailable} posts with views (${baselines.all.viewsUnavailable} unavailable pre-conversion).`);
  summary.push(`Food baseline: ${food.length} posts, avg likes ${baselines.food.likes.avg ?? "-"}, views avg ${baselines.food.views.avg ?? "unavailable"} (${baselines.food.viewsAvailable} measured). Product/other: ${productOther.length} posts, avg likes ${baselines.productOther.likes.avg ?? "-"}, views avg ${baselines.productOther.views.avg ?? "unavailable"} (${baselines.productOther.viewsAvailable} measured).`);
  if (patterns.top && patterns.bottom) summary.push(`Top quartile (${patterns.rankedBy}) vs bottom: caption ${patterns.top.avgCaptionChars} vs ${patterns.bottom.avgCaptionChars} chars, hashtags ${patterns.top.avgHashtags} vs ${patterns.bottom.avgHashtags}, hook ${patterns.top.avgHookChars} vs ${patterns.bottom.avgHookChars} chars, CTA ${patterns.top.ctaPct}% vs ${patterns.bottom.ctaPct}%, best time bucket ${patterns.top.postTimeBuckets[0]?.bucket ?? "-"}.`);
  const prev = parseProfileData((await getCreatorProfile(userId) as any)?.profileData); const profile = mergeManualIntoProfile({ version: 1, handle, platform: "instagram", scannedAt: new Date().toISOString(), audit, baselines, patterns, style, goals, summary, manualBaseline: prev?.manualBaseline, manualSeededAt: prev?.manualSeededAt });
  await upsertCreatorProfile({ userId, platform: "instagram", handle, sampleSize: rows.length, profileData: JSON.stringify(profile), lastScannedAt: new Date() });
  return { handle, platform: "instagram", sampleSize: rows.length, lastScannedAt: profile.scannedAt, profile };
}
