import { getAccess } from "./billing";
/**
 * Approve -> publish automatically, with Joseph's real scheduler (Jan 1 2027):
 * post now while the account is under 2 posts today on that platform; at the
 * cap, warn that the max was hit and schedule the overflow for the best
 * upcoming day/time from the creator's own past engagement, working around
 * everything already in the queue (server/scheduler.ts).
 *
 * Due scheduled posts are published for real through publishDraft (brand
 * routing fail-closed inside it). A draft is only ever marked posted after
 * the platform accepts it; failures are marked failed with the reason and
 * the creator is notified. There is no simulated posting anywhere.
 *
 * Render free-tier honesty: the server spins down when idle, so the due
 * processor runs on a server interval while awake, at boot, on the
 * /api/cron/post-due endpoint, and whenever the Scheduling page is opened.
 * A post due while the instance sleeps goes out on the next wake, late but
 * never faked.
 */
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { getDb, getUserById, getVideoDraft, updateVideoDraft, createScheduledPost, updateScheduledPost, getCreatorProfile } from "./db";
import { postPerformance, scheduledPosts } from "../drizzle/schema";
import { recommendAccount } from "./routers/brand";
import { publishDraft } from "./routers/video";
import { notifyUser } from "./notify";
import { loadPersonalLayer } from "./personalLayer";
import {
  MAX_POSTS_PER_DAY, DEFAULT_TIME_ZONE, pickBestSlot, sampleFromMetrics,
  personalBestHourFromLabel, localDayKey, type EngagementSample, type PickedSlot,
} from "./scheduler";

type User = NonNullable<Awaited<ReturnType<typeof getUserById>>>;
export type PublishOutcome =
  | { action: "posted"; handle: string; platform: string }
  | { action: "scheduled"; handle: string; platform: string; at: number; maxHit: true; warning: string; slotReason: string; slotSource: PickedSlot["source"] }
  | { action: "saved_only"; reason: "no_socials" | "plan" }
  | { action: "failed"; error: string; platform?: string };
export type ApproveOutcome = PublishOutcome & { also?: PublishOutcome[]; failures?: { platform: string; reason: string }[] };

const TZ = DEFAULT_TIME_ZONE;

/**
 * Everything already occupying this platform/account: posts POST made
 * (post_performance) plus pending/processing scheduled rows. Account-scoped
 * when a connection is known, so Lady Lola's Page and the store Page each
 * get their own 2/day; legacy rows with no connection count platform-wide.
 */
export async function occupiedSlots(userId: number, platform: string, connectionId?: number | null): Promise<Date[]> {
  const db = await getDb();
  if (!db) return [];
  const since = new Date(Date.now() - 2 * 24 * 3600_000);
  const [posted, queued] = await Promise.all([
    db.select({ at: postPerformance.postedAt, conn: postPerformance.connectionId }).from(postPerformance)
      .where(and(eq(postPerformance.userId, userId), eq(postPerformance.platform, platform), eq(postPerformance.createdByPost, true), gte(postPerformance.postedAt, since))),
    db.select({ at: scheduledPosts.scheduledAt, conn: scheduledPosts.connectionId }).from(scheduledPosts)
      .where(and(eq(scheduledPosts.userId, userId), eq(scheduledPosts.platform, platform as "tiktok"), inArray(scheduledPosts.status, ["pending", "processing"]))),
  ]);
  const mine = (conn: number | null) => connectionId == null || conn == null || conn === connectionId;
  return [...posted.filter((r) => mine(r.conn)).map((r) => new Date(r.at)), ...queued.filter((r) => mine(r.conn)).map((r) => new Date(r.at))];
}

export function countOnLocalDay(occupied: Date[], day: Date, tz = TZ): number {
  const key = localDayKey(day, tz);
  return occupied.filter((o) => localDayKey(o, tz) === key).length;
}

async function engagementSamples(userId: number, platform: string, connectionId?: number | null): Promise<EngagementSample[]> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.select({ postedAt: postPerformance.postedAt, metrics: postPerformance.metrics, conn: postPerformance.connectionId })
    .from(postPerformance)
    .where(and(eq(postPerformance.userId, userId), eq(postPerformance.platform, platform)));
  const out: EngagementSample[] = [];
  for (const r of rows) {
    if (connectionId != null && r.conn != null && r.conn !== connectionId) continue;
    const s = sampleFromMetrics(new Date(r.postedAt), r.metrics);
    if (s) out.push(s);
  }
  return out;
}

async function personalBestHour(userId: number): Promise<number | null> {
  try {
    const row = await getCreatorProfile(userId);
    if (!row) return 17; // proven 3–7pm ET window from Joseph's scan
    const layer = await loadPersonalLayer(userId);
    return personalBestHourFromLabel(layer.bestTime) ?? 17;
  } catch { return 17; }
}

/** Pick + persist the overflow slot for one target account. */
export async function scheduleOverflow(user: User, draftId: number, target: { platform: string; connectionId?: number | null; handle?: string }, extraOccupied: Date[] = []): Promise<Extract<PublishOutcome, { action: "scheduled" }>> {
  const occupied = [...(await occupiedSlots(user.id, target.platform, target.connectionId)), ...extraOccupied];
  const [samples, bestHour] = await Promise.all([
    engagementSamples(user.id, target.platform, target.connectionId),
    personalBestHour(user.id),
  ]);
  const slot = pickBestSlot({ timeZone: TZ, samples, occupied, personalBestHour: bestHour });
  await createScheduledPost({ userId: user.id, draftId, platform: target.platform as "tiktok", connectionId: target.connectionId ?? null, scheduledAt: slot.at, status: "pending" });
  const when = slot.at.toLocaleString("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return {
    action: "scheduled", handle: target.handle ?? "", platform: target.platform, at: slot.at.getTime(), maxHit: true,
    warning: `You've hit your max of ${MAX_POSTS_PER_DAY} posts today on ${target.platform}. POST scheduled this one for ${when}, your best upcoming slot.`,
    slotReason: slot.reason, slotSource: slot.source,
  };
}

/** Mark an approved draft as finished so storageSweep can purge it after its grace period. */
async function markDone(userId: number, draftId: number): Promise<void> {
  const d = await getVideoDraft(draftId, userId);
  if (!d) return;
  const m = (typeof d.generationMetadata === "string" ? JSON.parse(d.generationMetadata) : d.generationMetadata ?? {}) as Record<string, unknown>;
  await updateVideoDraft(draftId, userId, { generationMetadata: { ...m, doneAt: Date.now() } });
}

export async function approveAndPublish(user: User, draftId: number): Promise<ApproveOutcome> {
  const draft = await getVideoDraft(draftId, user.id);
  if (!draft) return { action: "failed", error: "Draft not found" };
  await updateVideoDraft(draftId, user.id, { status: "approved" });
  const { accounts, recommendedIndex } = await recommendAccount(user.id, draftId);
  const usable = accounts.filter((a) => ["tiktok", "instagram", "facebook"].includes(a.platform));
  if (usable.length === 0) { await markDone(user.id, draftId); return { action: "saved_only", reason: "no_socials" }; }
  if (!(await getAccess(user)).features.autopost) { await markDone(user.id, draftId); return { action: "saved_only", reason: "plan" }; }
  const primary = accounts[recommendedIndex] && usable.includes(accounts[recommendedIndex]) ? accounts[recommendedIndex] : usable[0];
  const targets = [primary];
  for (const plat of Array.from(new Set(usable.map((a) => a.platform)))) {
    if (plat === primary.platform || !draft.platformVersion) continue;
    const same = usable.filter((a) => a.platform === plat);
    targets.push(same.find((a) => a.handle.toLowerCase() === primary.handle.toLowerCase()) ?? same[0]);
  }
  // Cap check counts posted today + already scheduled today, per account.
  const now: typeof targets = [], later: typeof targets = [];
  for (const t of targets) {
    const occupied = await occupiedSlots(user.id, t.platform, t.id);
    (countOnLocalDay(occupied, new Date()) < MAX_POSTS_PER_DAY ? now : later).push(t);
  }
  const outcomes: PublishOutcome[] = [];
  const failures: { platform: string; reason: string }[] = [];
  if (now.length) {
    try {
      const r = await publishDraft(user, { draftId, connectionIds: now.map((t) => t.id) });
      failures.push(...r.failures);
      for (const t of now) outcomes.push(r.platforms.includes(t.platform) ? { action: "posted", handle: t.handle, platform: t.platform } : { action: "failed", platform: t.platform, error: r.failures.find((f) => f.platform === t.platform)?.reason ?? "The platform didn't accept the post." });
    } catch (e) {
      outcomes.push({ action: "failed", error: e instanceof Error ? e.message : "Posting failed" });
    }
  }
  for (const t of later) {
    outcomes.push(await scheduleOverflow(user, draftId, { platform: t.platform, connectionId: t.id, handle: t.handle }));
    if (!now.length) await updateVideoDraft(draftId, user.id, { status: "scheduled" });
  }
  outcomes.sort((a, b) => Number(b.action === "failed") - Number(a.action === "failed"));
  const head = outcomes.length > 1 ? { ...outcomes[0], also: outcomes.slice(1) } : outcomes[0];
  if (!failures.length && outcomes.every((o) => o.action === "posted" || o.action === "saved_only")) await markDone(user.id, draftId);
  return failures.length ? { ...head, failures } : head;
}

// ── Due processing: real publish only, honest failure ───────────────────────
export interface ScheduledRow { id: number; userId: number; draftId: number; platform: string; connectionId: number | null; status: string }
export interface ProcessDeps {
  publish: (user: User, row: ScheduledRow) => Promise<{ success: boolean; failures: { platform: string; reason: string }[] }>;
  setRow: (id: number, patch: Record<string, unknown>) => Promise<void>;
  setDraftStatus: (draftId: number, userId: number, status: string) => Promise<void>;
  notify: (userId: number, title: string, body: string) => Promise<void>;
  getUser: (id: number) => Promise<User | null>;
}

/**
 * Publish one due scheduled post. Exported with injectable deps so tests can
 * prove honesty: success only on platform confirmation, failure recorded
 * with its reason, draft never marked posted on a failure, no invented IDs.
 */
export async function processScheduledPost(row: ScheduledRow, deps: ProcessDeps): Promise<"posted" | "failed" | "skipped"> {
  if (row.status !== "pending") return "skipped";
  await deps.setRow(row.id, { status: "processing" });
  try {
    const user = await deps.getUser(row.userId);
    if (!user) throw new Error("User not found");
    await deps.setDraftStatus(row.draftId, row.userId, "approved");
    const r = await deps.publish(user, row);
    if (!r.success) throw new Error(r.failures[0]?.reason ?? "The platform didn't accept the post.");
    await deps.setRow(row.id, { status: "posted", postedAt: new Date(), errorMessage: null });
    await deps.notify(row.userId, "Scheduled post published", `Your scheduled ${row.platform} post is live.`);
    return "posted";
  } catch (e) {
    const reason = e instanceof Error ? e.message : "Posting failed";
    await deps.setRow(row.id, { status: "failed", errorMessage: reason.slice(0, 500) });
    await deps.setDraftStatus(row.draftId, row.userId, "approved").catch(() => {});
    await deps.notify(row.userId, "Scheduled post didn't go out", `Your scheduled ${row.platform} post failed: ${reason}`).catch(() => {});
    return "failed";
  }
}

const realDeps: ProcessDeps = {
  publish: (user, row) => publishDraft(user, { draftId: row.draftId, connectionIds: row.connectionId ? [row.connectionId] : undefined, platforms: [row.platform] }),
  setRow: async (id, patch) => { await updateScheduledPost(id, patch as never); },
  setDraftStatus: async (draftId, userId, status) => { await updateVideoDraft(draftId, userId, { status: status as never }); },
  notify: async (userId, title, body) => { await notifyUser(userId, { kind: title.includes("didn't") ? "publish_failed" : "info", title, body, url: "/scheduling" }); },
  getUser: async (id) => (await getUserById(id)) ?? null,
};

let processing = false;
/** Publish every scheduled post that is due. Safe to call often; re-entry guarded. */
export async function publishDueScheduled(): Promise<number> {
  if (processing) return 0;
  processing = true;
  try {
    const db = await getDb();
    if (!db) return 0;
    const due = await db.select().from(scheduledPosts)
      .where(and(eq(scheduledPosts.status, "pending"), lte(scheduledPosts.scheduledAt, new Date())));
    let n = 0;
    for (const p of due) {
      const r = await processScheduledPost(p as ScheduledRow, realDeps);
      if (r === "posted") n++;
    }
    return n;
  } finally { processing = false; }
}

/** Publish one specific scheduled row now (cron heartbeat path). Real publish, same honesty rules. */
export async function publishScheduledById(id: number): Promise<"posted" | "failed" | "skipped" | "not_found"> {
  const db = await getDb();
  if (!db) return "not_found";
  const [row] = await db.select().from(scheduledPosts).where(eq(scheduledPosts.id, id)).limit(1);
  if (!row) return "not_found";
  return processScheduledPost(row as ScheduledRow, realDeps);
}
