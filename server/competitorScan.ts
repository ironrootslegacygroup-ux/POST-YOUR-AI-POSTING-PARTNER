// REAL competitor scan. Instagram Business Discovery only (official Graph
// API, using the connected creator's own IG business id + token; token is
// never logged/returned). Hashtag scan is gated behind App Review flag
// IG_HASHTAG_SCAN_APPROVED=true and is OFF by default. TikTok is manual
// link/screenshot intake only — no scraping, no fetching TikTok URLs.
// Results are measured rows + TESTING candidates; nothing auto-activates.
import { classifyViralityRule } from "./viralityRuleAudit";
import { normalizeHandle, normalizeHashtag } from "./nicheRegistry";

export const HASHTAG_SCAN_FLAG = "IG_HASHTAG_SCAN_APPROVED";
export function hashtagScanEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env[HASHTAG_SCAN_FLAG] === "true";
}
export interface MeasuredMedia {
  platform: "instagram" | "tiktok" | "manual"; accountHandle: string; mediaId: string | null;
  permalink: string | null; mediaType: string | null; caption: string | null; postedAt: Date | null;
  likeCount: number | null; commentsCount: number | null; viewCount: number | null;
  followersCount: number | null; source: string; scannedAt: Date;
}
const num = (v: any): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function buildBusinessDiscoveryUrl(igBusinessId: string, username: string, accessToken: string, mediaLimit = 25): string {
  const handle = normalizeHandle(username);
  const fields = `business_discovery.username(${handle}){username,followers_count,media_count,media.limit(${mediaLimit}){id,caption,media_type,permalink,timestamp,like_count,comments_count}}`;
  const u = new URL(`https://graph.facebook.com/v21.0/${encodeURIComponent(igBusinessId)}`);
  u.searchParams.set("fields", fields); u.searchParams.set("access_token", accessToken);
  return u.toString();
}
export function parseBusinessDiscovery(payload: any, scannedAt = new Date()): MeasuredMedia[] {
  const bd = payload?.business_discovery;
  if (!bd?.username) throw new Error(payload?.error?.message || "Business Discovery returned no account (must be a public Business/Creator account)");
  const media = bd.media?.data ?? [];
  return media.map((m: any) => ({
    platform: "instagram" as const, accountHandle: normalizeHandle(bd.username),
    mediaId: m.id ?? null, permalink: m.permalink ?? null, mediaType: m.media_type ?? null,
    caption: m.caption ?? null, postedAt: m.timestamp ? new Date(m.timestamp) : null,
    likeCount: num(m.like_count), commentsCount: num(m.comments_count),
    viewCount: null, // Business Discovery does not expose views; never guess it.
    followersCount: num(bd.followers_count), source: "ig_business_discovery", scannedAt,
  }));
}
export async function fetchBusinessDiscovery(opts: {
  igBusinessId: string; username: string; accessToken: string;
  fetchFn?: typeof fetch; scannedAt?: Date;
}): Promise<MeasuredMedia[]> {
  if (!opts.igBusinessId || !opts.accessToken) throw new Error("Connect an Instagram Business/Creator account first (no IG business id/token on file)");
  const res = await (opts.fetchFn ?? fetch)(buildBusinessDiscoveryUrl(opts.igBusinessId, opts.username, opts.accessToken));
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(payload?.error?.message || `Instagram Business Discovery failed (${res.status})`);
  return parseBusinessDiscovery(payload, opts.scannedAt);
}
/** Hashtag search needs Meta App Review (instagram_manage_insights / hashtag
 * search). Until the flag is set this refuses before any network call. */
export async function fetchHashtagMedia(opts: { hashtag: string; env?: Record<string,string|undefined> }): Promise<never> {
  normalizeHashtag(opts.hashtag);
  if (!hashtagScanEnabled(opts.env)) throw new Error("Hashtag scan is OFF pending Meta App Review. Set IG_HASHTAG_SCAN_APPROVED=true only after approval.");
  throw new Error("Hashtag scan approved flag is on, but hashtag search is not wired yet; use Business Discovery account scans.");
}
/** TikTok: manual intake only. Validates shape; never fetches/scrapes. */
export function validateTikTokManual(input: { url?: string; screenshotNote?: string; handle?: string; likeCount?: number; commentsCount?: number; viewCount?: number }): MeasuredMedia {
  const url = (input.url ?? "").trim();
  if (url && !/^https:\/\/(www\.)?tiktok\.com\//i.test(url)) throw new Error("TikTok manual entry must be a tiktok.com link or a screenshot note");
  if (!url && !(input.screenshotNote ?? "").trim()) throw new Error("Provide a TikTok link or screenshot note (manual only, no scraping)");
  return { platform: "tiktok", accountHandle: input.handle ? normalizeHandle(input.handle) : "manual",
    mediaId: null, permalink: url || null, mediaType: "VIDEO", caption: input.screenshotNote ?? null,
    postedAt: null, likeCount: num(input.likeCount), commentsCount: num(input.commentsCount),
    viewCount: num(input.viewCount), followersCount: null, source: "tiktok_manual", scannedAt: new Date() };
}

export interface CandidateEvidence { mediaCount: number; accountCount: number; nicheCount: number; runIds?: number[]; source?: string; measuredAt?: string; metricSummary?: string; }
export const PROMOTION_MIN = { media: 10, accounts: 3, pooledNiches: 2 } as const;
/** TESTING-layer gate: promotion to core needs measured evidence AND the
 * viralityRuleAudit classifier. Scan output alone can never activate. */
export function canPromoteToCore(c: { rule: string; category?: string; nicheId?: number | null; status?: string; evidence?: CandidateEvidence | null }): { ok: boolean; reasons: string[] } {
  const reasons: string[] = []; const ev = c.evidence;
  if (c.status && c.status !== "testing") reasons.push(`candidate status is ${c.status}, not testing`);
  if (!ev) reasons.push("no measured evidence attached");
  else {
    if (!(ev.mediaCount >= PROMOTION_MIN.media)) reasons.push(`needs >=${PROMOTION_MIN.media} measured media (has ${ev.mediaCount ?? 0})`);
    if (!(ev.accountCount >= PROMOTION_MIN.accounts)) reasons.push(`needs >=${PROMOTION_MIN.accounts} distinct accounts (has ${ev.accountCount ?? 0})`);
    if (c.nicheId == null && !(ev.nicheCount >= PROMOTION_MIN.pooledNiches)) reasons.push(`pooled cross-niche rule needs >=${PROMOTION_MIN.pooledNiches} niches (has ${ev.nicheCount ?? 0})`);
    if (!ev.source || !ev.measuredAt) reasons.push("evidence needs source + measuredAt date");
  }
  const cls = classifyViralityRule({ rule: c.rule, category: c.category, source: "core" });
  if (cls.verdict !== "keep") reasons.push(...cls.reasons);
  return { ok: reasons.length === 0, reasons };
}
export function summarizeMeasured(rows: MeasuredMedia[]) {
  const accounts = new Set(rows.map(r => r.accountHandle));
  const likes = rows.map(r => r.likeCount).filter((v): v is number => v != null);
  const comments = rows.map(r => r.commentsCount).filter((v): v is number => v != null);
  const avg = (a: number[]) => a.length ? Math.round(a.reduce((x,y)=>x+y,0)/a.length) : null;
  return { mediaCount: rows.length, accountCount: accounts.size, avgLikes: avg(likes), avgComments: avg(comments) };
}
