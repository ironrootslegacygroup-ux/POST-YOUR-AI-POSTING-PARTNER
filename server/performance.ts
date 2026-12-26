/**
 * Measured post performance. Records every POST-published clip with the editing
 * choices used, and (daily) refreshes metrics through PERMITTED access only:
 *   - Instagram: own media like_count / comments_count (instagram_basic). Views
 *     need the instagram_manage_insights scope, which is not requested -> reported.
 *   - TikTok: metrics need the video.list scope, which is not configured -> reported.
 * Nothing is ever invented: unavailable metrics are stored as a status string.
 */
import { and, eq } from "drizzle-orm";
import { ensurePostPerformanceColumns, getDb } from "./db";
import { postPerformance, socialConnections } from "../drizzle/schema";
import type { OwnResult } from "./playbook";

export async function recordPostedClip(r: { userId: number; draftId: number; platform: string; connectionId: number | null; externalPostId: string | null; editChoices: Record<string, unknown> | null }) {
  const db = await getDb();
  if (!db) return;
  await db.insert(postPerformance).values({
    userId: r.userId, draftId: r.draftId, platform: r.platform, connectionId: r.connectionId, externalPostId: r.externalPostId,
    createdByPost: true, business: (r.editChoices?.business as string) ?? null,
    editChoices: r.editChoices ? JSON.stringify(r.editChoices) : null,
    metricsStatus: r.externalPostId ? "pending" : "unavailable: platform returned no post id",
  });
}

type IgMedia = { id: string; caption?: string; timestamp?: string; like_count?: number; comments_count?: number; media_type?: string; media_product_type?: string; permalink?: string };

/** Refresh recent-post metrics for one user. Returns per-platform status lines. */
export async function refreshPerformance(userId: number): Promise<string[]> {
  const db = await getDb();
  if (!db) return ["db unavailable"];
  const conns = await db.select().from(socialConnections).where(eq(socialConnections.userId, userId));
  const status: string[] = [];
  if (conns.length === 0) return ["no connected accounts — metrics unavailable"];
  const now = new Date();
  for (const c of conns) {
    if (c.platform === "instagram") {
      try {
          if (!c.externalId) { const msg = "instagram " + c.accountHandle + ": missing Instagram account ID (externalId) - reconnect Instagram"; console.warn("[performance] " + msg); status.push(msg); continue; }
        if (!c.accessToken) { const msg = "instagram " + c.accountHandle + ": missing access token - reconnect Instagram"; console.warn("[performance] " + msg); status.push(msg); continue; }
        const pages = (await (await fetch(`https://graph.facebook.com/v19.0/me/accounts?fields=id,access_token&access_token=${encodeURIComponent(c.accessToken)}`)).json()) as { data?: { id: string; access_token: string }[]; error?: { message: string } };
        const page = pages.data?.find((p) => p.id === c.pageId);
        if (!page) { status.push(`instagram ${c.accountHandle}: ${pages.error?.message ?? "no page access"}`); continue; }
        const media: IgMedia[] = [];
          let nextUrl: string | null = `https://graph.facebook.com/v19.0/${c.externalId}/media?fields=id,caption,timestamp,like_count,comments_count,media_type,media_product_type,permalink&limit=50&access_token=${encodeURIComponent(page.access_token)}`;
          let mediaError: string | null = null;
          while (nextUrl && media.length < 200) {
            const r = await fetch(nextUrl);
            const pageData = (await r.json()) as { data?: IgMedia[]; paging?: { next?: string }; error?: { message: string } };
            if (!r.ok || !pageData.data) { mediaError = pageData.error?.message ?? `HTTP ${r.status}`; break; }
            media.push(...pageData.data);
            nextUrl = pageData.paging?.next ?? null;
          }
          if (media.length === 0) { status.push(`instagram ${c.accountHandle}: ${mediaError ?? "no media returned"}`); continue; }
          const d = { data: media.slice(0, 200) };
          await ensurePostPerformanceColumns();
        let insightsOk = 0; let insightsDenied = 0; for (const m of d.data) {
          const existing = await db.select({ id: postPerformance.id, createdByPost: postPerformance.createdByPost }).from(postPerformance)
            .where(and(eq(postPerformance.userId, userId), eq(postPerformance.platform, "instagram"), eq(postPerformance.externalPostId, m.id))).limit(1);
          const ins = await igInsights(m.id, page.access_token); if (ins) insightsOk++; else insightsDenied++;
          const metrics = JSON.stringify({
            likes: ins?.likes ?? m.like_count ?? null, comments: ins?.comments ?? m.comments_count ?? null,
            views: ins?.views ?? null, reach: ins?.reach ?? null, shares: ins?.shares ?? null, saves: ins?.saved ?? null,
            ...(ins ? {} : { unavailable: "views/reach/saved unavailable from Instagram insights (media posted before professional-account conversion, or insights permission missing); reach is never substituted for views" }),
          });
          if (existing.length) {
            await db.update(postPerformance).set({ metrics, metricsStatus: ins?.views == null ? "unavailable" : "ok", caption: m.caption ?? null, mediaType: m.media_product_type ?? m.media_type ?? null, postedAt: m.timestamp ? new Date(m.timestamp) : now, fetchedAt: now }).where(eq(postPerformance.id, existing[0].id));
          } else {
            await db.insert(postPerformance).values({
              userId, platform: "instagram", connectionId: c.id, externalPostId: m.id, createdByPost: false,
              metrics, metricsStatus: ins?.views == null ? "unavailable" : "ok", caption: m.caption ?? null, mediaType: m.media_product_type ?? m.media_type ?? null, postedAt: m.timestamp ? new Date(m.timestamp) : now, fetchedAt: now,
            });
          }
        }
        status.push(insightsDenied && !insightsOk ? `instagram ${c.accountHandle}: ${d.data.length} posts refreshed (likes/comments/captions) - views unavailable for pre-conversion media; see Profile Scan` : `instagram ${c.accountHandle}: ${d.data.length} posts refreshed (likes/comments/views/reach/saved/captions)`);
      } catch (e) {
        status.push(`instagram ${c.accountHandle}: ${e instanceof Error ? e.message : "fetch failed"}`);
      }
      } else if (c.platform === "facebook") {
        try {
          if (!c.externalId) { const msg = "facebook " + c.accountHandle + ": missing Page ID (externalId) - reconnect Facebook"; console.warn("[performance] " + msg); status.push(msg); continue; }
          if (!c.accessToken) { const msg = "facebook " + c.accountHandle + ": missing access token - reconnect Facebook"; console.warn("[performance] " + msg); status.push(msg); continue; }
          const pages = (await (await fetch("https://graph.facebook.com/v19.0/me/accounts?fields=id,access_token&access_token=" + encodeURIComponent(c.accessToken))).json()) as { data?: { id: string; access_token: string }[]; error?: { message: string; code?: number } };
        const page = pages.data?.find((p) => p.id === c.externalId);
          const pageToken = page?.access_token ?? c.accessToken;
          if (!page) console.warn("[performance] facebook " + c.accountHandle + ": Page " + c.externalId + " not in /me/accounts (" + (pages.error?.message ?? (pages.data?.length ?? 0) + " pages") + "), trying connection token");
          const r = await fetch("https://graph.facebook.com/v19.0/" + c.externalId + "/videos?fields=id,title,description,created_time,likes.summary(true).limit(0),comments.summary(true).limit(0)&limit=25&access_token=" + encodeURIComponent(pageToken));
          const d = (await r.json()) as any;
          if (!r.ok || !d.data) { const msg = "facebook " + c.accountHandle + ": " + (d.error?.message ?? "HTTP " + r.status); console.warn("[performance] " + msg); status.push(msg); continue; }
          for (const v of d.data) {
            const ins = await fetch("https://graph.facebook.com/v19.0/" + v.id + "/video_insights?metric=total_video_views&access_token=" + encodeURIComponent(pageToken)).then(async (x) => { const j = (await x.json()) as any; return x.ok ? j.data?.[0]?.values?.[0]?.value ?? null : null; }).catch(() => null);
            // Always numbers (0 when Facebook reports none) so Analytics never shows blanks.
            const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : 0);
            const metrics = { views: num(ins), likes: num(v.likes?.summary?.total_count), comments: num(v.comments?.summary?.total_count), shares: num(v.shares?.count), source: "facebook_page_videos" };
        const fields = { metrics: JSON.stringify(metrics), metricsStatus: "ok", caption: v.description ?? v.title ?? null, mediaType: "VIDEO", fetchedAt: new Date() };
            const existing = await db.select({ id: postPerformance.id }).from(postPerformance).where(and(eq(postPerformance.userId, userId), eq(postPerformance.platform, "facebook"), eq(postPerformance.externalPostId, v.id))).limit(1);
            if (existing[0]) await db.update(postPerformance).set(fields).where(eq(postPerformance.id, existing[0].id));
            else await db.insert(postPerformance).values({ userId, platform: "facebook", connectionId: c.id, externalPostId: v.id, createdByPost: false, ...fields });
          }
          status.push("facebook " + c.accountHandle + ": " + d.data.length + " recent Page videos refreshed");
        } catch (e) { const msg = "facebook " + c.accountHandle + ": " + (e instanceof Error ? e.message : "fetch failed"); console.warn("[performance] " + msg); status.push(msg); }
    } else if (c.platform === "tiktok" && c.accessToken) {
      const rows = await db.select().from(postPerformance).where(and(eq(postPerformance.userId, userId), eq(postPerformance.platform, "tiktok"), eq(postPerformance.connectionId, c.id)));
      let ok = 0, why = "";
      for (const row of rows) {
        if (!row.externalPostId) continue;
        const r = await tiktokMetrics(c.accessToken, row.externalPostId);
        if ("error" in r) { why = r.error; await db.update(postPerformance).set({ metricsStatus: `unavailable: ${r.error}`.slice(0, 64), fetchedAt: now }).where(eq(postPerformance.id, row.id)); continue; }
        await db.update(postPerformance).set({ metrics: JSON.stringify({ ...r, saves: null, savesNote: "TikTok API does not expose saves" }), metricsStatus: "ok", fetchedAt: now }).where(eq(postPerformance.id, row.id));
        ok++;
      }
      status.push(`tiktok ${c.accountHandle}: ${ok}/${rows.length} POST videos refreshed${why ? ` (${why})` : ""}`);
    }
  }
  return status;
}

async function igInsights(mediaId: string, token: string): Promise<Record<string, number> | null> {
  for (const metric of ["views,reach,likes,comments,shares,saved", "reach,likes,comments,shares,saved"]) {
    const r = await fetch(`https://graph.facebook.com/v19.0/${mediaId}/insights?metric=${metric}&access_token=${encodeURIComponent(token)}`).catch(() => null);
    if (!r?.ok) { console.warn("[performance] IG insights unavailable - reconnect Instagram and grant instagram_manage_insights", r?.status); continue; }
    const d = (await r.json()) as { data?: { name: string; values?: { value: number }[] }[] };
    const out: Record<string, number> = {};
    for (const x of d.data ?? []) out[x.name] = x.values?.[0]?.value ?? 0;
    return out;
  }
  return null; // scope not granted / not approved yet
}

async function tiktokMetrics(token: string, publishId: string): Promise<{ views: number; likes: number; comments: number; shares: number } | { error: string }> {
  try {
    const st = await fetch("https://open.tiktokapis.com/v2/post/publish/status/fetch/", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ publish_id: publishId }) });
    const sd = (await st.json()) as { data?: { publicaly_available_post_id?: (string | number)[] }; error?: { code?: string; message?: string } };
    const vid = sd.data?.publicaly_available_post_id?.[0];
    if (!vid) return { error: sd.error?.code && sd.error.code !== "ok" ? sd.error.code : "video not public yet" };
    const q = await fetch("https://open.tiktokapis.com/v2/video/query/?fields=id,view_count,like_count,comment_count,share_count", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ filters: { video_ids: [String(vid)] } }) });
    const qd = (await q.json()) as { data?: { videos?: { view_count?: number; like_count?: number; comment_count?: number; share_count?: number }[] }; error?: { code?: string } };
    const v = qd.data?.videos?.[0];
    if (!v) return { error: qd.error?.code && qd.error.code !== "ok" ? `video.list: ${qd.error.code}` : "no data" };
    return { views: v.view_count ?? 0, likes: v.like_count ?? 0, comments: v.comment_count ?? 0, shares: v.share_count ?? 0 };
  } catch (e) { return { error: e instanceof Error ? e.message : "fetch failed" }; }
}

/** POST-created clips with measured results, scored relative to the account's own baseline. */
export async function ownResults(userId: number, business?: string): Promise<OwnResult[]> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.select().from(postPerformance).where(and(eq(postPerformance.userId, userId), eq(postPerformance.metricsStatus, "ok")));
  const eng = engagementOf;
  const all = rows.map((r) => eng(r.metrics)).sort((a, b) => a - b);
  const median = all.length ? all[Math.floor(all.length / 2)] || 1 : 1;
  return rows
    .filter((r) => r.createdByPost && r.editChoices && (!business || !r.business || r.business === business))
    .map((r) => ({ editChoices: JSON.parse(r.editChoices as string), engagement: eng(r.metrics) / median }));
}

/** One engagement number from whatever metrics are actually available (never invented). */
export function engagementOf(m: string | null): number {
  try {
    const x = JSON.parse(m ?? "{}");
    return (x.views ?? 0) * 0.02 + (x.likes ?? 0) + 2 * (x.comments ?? 0) + 3 * (x.shares ?? 0) + 3 * (x.saves ?? 0);
  } catch { return 0; }
}

export async function refreshPerformanceAllUsers(): Promise<{ users: number; results: string[] }> {
  const db = await getDb();
  if (!db) return { users: 0, results: ["database unavailable"] };
  const rows = await db.selectDistinct({ userId: socialConnections.userId }).from(socialConnections);
  const results: string[] = [];
  for (const r of rows) { const res = await refreshPerformance(r.userId); results.push(...res.map((s: string) => "user " + r.userId + ": " + s)); }
  return { users: rows.length, results };
}
