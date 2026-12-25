import { getAccess } from "./billing";
/**
 * Approve -> publish automatically. Picks the account the video belongs to,
 * then posts now, or schedules the next open slot if that account's platform
 * already has 2 posts today. Scheduled posts are published by the post-due cron.
 */
import { and, eq, gte, lte, sql } from "drizzle-orm";
import { getDb, getUserById, getVideoDraft, updateVideoDraft, createScheduledPost, updateScheduledPost, countScheduledPostsForPlatformOnDate } from "./db";
import { postPerformance, scheduledPosts } from "../drizzle/schema";
import { recommendAccount } from "./routers/brand";
import { publishDraft } from "./routers/video";
import { isSuperAdmin } from "./_core/security";

const MAX_PER_DAY = 2;
const SLOT_HOURS_UTC = [14, 20];
type User = NonNullable<Awaited<ReturnType<typeof getUserById>>>;
export type PublishOutcome =
  | { action: "posted"; handle: string; platform: string }
  | { action: "scheduled"; handle: string; platform: string; at: number }
  | { action: "saved_only"; reason: "no_socials" | "plan" }
  | { action: "failed"; error: string; platform?: string };
export type ApproveOutcome = PublishOutcome & { also?: PublishOutcome[]; failures?: { platform: string; reason: string }[] };

async function postsOnDay(userId: number, platform: string, day: Date): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const start = new Date(day); start.setUTCHours(0, 0, 0, 0);
  const end = new Date(day); end.setUTCHours(23, 59, 59, 999);
  const [row] = await db.select({ n: sql<number>`count(*)` }).from(postPerformance)
    .where(and(eq(postPerformance.userId, userId), eq(postPerformance.platform, platform), eq(postPerformance.createdByPost, true), gte(postPerformance.postedAt, start), lte(postPerformance.postedAt, end)));
  return Number(row?.n ?? 0) + (await countScheduledPostsForPlatformOnDate(userId, platform, day));
}

async function nextSlot(userId: number, platform: string): Promise<Date> {
  const now = new Date();
  for (let d = 0; d < 60; d++) {
    const day = new Date(now); day.setUTCDate(now.getUTCDate() + d);
    if ((await postsOnDay(userId, platform, day)) >= MAX_PER_DAY) continue;
    for (const h of SLOT_HOURS_UTC) {
      const slot = new Date(day); slot.setUTCHours(h, 0, 0, 0);
      if (slot.getTime() > now.getTime() + 15 * 60_000) return slot;
    }
  }
  const fallback = new Date(now); fallback.setUTCDate(now.getUTCDate() + 60); return fallback;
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
  // Support fix 2026-12-03: "saved only" approvals are done too, so the storage sweep can free their files.
  if (usable.length === 0) { await markDone(user.id, draftId); return { action: "saved_only", reason: "no_socials" }; }
  if (!(await getAccess(user)).features.autopost) { await markDone(user.id, draftId); return { action: "saved_only", reason: "plan" }; }
  const primary = accounts[recommendedIndex] && usable.includes(accounts[recommendedIndex]) ? accounts[recommendedIndex] : usable[0];
  // One account per platform the version targets (Reels version -> Instagram AND Facebook).
  const targets = [primary];
  for (const plat of Array.from(new Set(usable.map((a) => a.platform)))) {
    if (plat === primary.platform || !draft.platformVersion) continue;
    const same = usable.filter((a) => a.platform === plat);
    targets.push(same.find((a) => a.handle.toLowerCase() === primary.handle.toLowerCase()) ?? same[0]);
  }
  // Post now where the 2/day cap allows (one publish call), schedule the rest.
  const now: typeof targets = [], later: typeof targets = [];
  for (const t of targets) ((await postsOnDay(user.id, t.platform, new Date())) < MAX_PER_DAY ? now : later).push(t);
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
    const at = await nextSlot(user.id, t.platform);
    await createScheduledPost({ userId: user.id, draftId, platform: t.platform as "tiktok", connectionId: t.id, scheduledAt: at, status: "pending" });
    if (!now.length) await updateVideoDraft(draftId, user.id, { status: "scheduled" });
    outcomes.push({ action: "scheduled", handle: t.handle, platform: t.platform, at: at.getTime() });
  }
  // Failures lead so the client always shows the Retry / Save to queue choice.
  outcomes.sort((a, b) => Number(b.action === "failed") - Number(a.action === "failed"));
  const head = outcomes.length > 1 ? { ...outcomes[0], also: outcomes.slice(1) } : outcomes[0];
  // Fully done (posted and/or saved to phone, nothing scheduled or failed) → the storage sweep may purge it.
  if (!failures.length && outcomes.every((o) => o.action === "posted" || o.action === "saved_only")) {
    const d = await getVideoDraft(draftId, user.id);
    if (d) {
      const m = (typeof d.generationMetadata === "string" ? JSON.parse(d.generationMetadata) : d.generationMetadata ?? {}) as Record<string, unknown>;
      await updateVideoDraft(draftId, user.id, { generationMetadata: { ...m, doneAt: Date.now() } });
    }
  }
  return failures.length ? { ...head, failures } : head;
}

/** Cron: publish every scheduled post that is due. */
export async function publishDueScheduled(): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const due = await db.select().from(scheduledPosts).where(and(eq(scheduledPosts.status, "pending"), lte(scheduledPosts.scheduledAt, new Date())));
  let n = 0;
  for (const p of due) {
    await updateScheduledPost(p.id, { status: "processing" });
    try {
      const user = await getUserById(p.userId);
      if (!user) throw new Error("User not found");
      await updateVideoDraft(p.draftId, p.userId, { status: "approved" });
      const r = await publishDraft(user, { draftId: p.draftId, connectionIds: p.connectionId ? [p.connectionId] : undefined, platforms: [p.platform] });
      if (!r.success) throw new Error(r.failures[0]?.reason ?? "Posting failed");
      await updateScheduledPost(p.id, { status: "posted", postedAt: new Date() });
      n++;
    } catch (e) {
      await updateScheduledPost(p.id, { status: "failed", errorMessage: e instanceof Error ? e.message.slice(0, 500) : "failed" });
    }
  }
  return n;
}
