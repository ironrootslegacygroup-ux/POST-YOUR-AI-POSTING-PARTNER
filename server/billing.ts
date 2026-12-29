import { TRPCError } from "@trpc/server";
import { and, eq, or, isNull, lt, ne, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { packPurchases, users, type User } from "../drizzle/schema";
import { packFromSession } from "./packs";
import { getDb } from "./db";
import { getStripe } from "./stripe";
import { tierFromPriceId } from "./products";
import { isSuperAdmin } from "./_core/security";

export type PlanTier = "free" | "starter" | "pro";
export type Feature = "edit" | "coach" | "capture" | "chat" | "social" | "schedule" | "autopost" | "analytics" | "ecommerce" | "live";

export const FREE_EDIT_LIMIT = 5;
/** Monthly edit caps per plan (an edit = one upload → TikTok + Reels pair). Overridable per host via env. */
export const EDIT_LIMITS: Record<PlanTier, number> = {
  free: Number(process.env.EDIT_LIMIT_FREE) || FREE_EDIT_LIMIT,
  starter: Number(process.env.EDIT_LIMIT_STARTER) || 30,
  pro: Number(process.env.EDIT_LIMIT_PRO) || 100, }; export const CHAT_LIMITS: Record<PlanTier, number> = { free: Number(process.env.CHAT_LIMIT_FREE) || 25, starter: Number(process.env.CHAT_LIMIT_STARTER) || 500, pro: Number(process.env.CHAT_LIMIT_PRO) || 1500,
};
const STALE_MS = 10 * 60_000;
const PAID_STATUSES = new Set(["active", "trialing"]);
const RANK: Record<PlanTier, number> = { free: 0, starter: 1, pro: 2 };
export const FEATURE_TIER: Record<Feature, PlanTier> = {
  edit: "free", coach: "free", capture: "free", chat: "free",
  social: "starter", schedule: "starter", autopost: "starter", analytics: "starter",
  ecommerce: "pro", live: "free",
};
export const UPGRADE_PREFIX = "UPGRADE_REQUIRED";

const monthKey = () => new Date().toISOString().slice(0, 7);

function periodEndOf(sub: Stripe.Subscription): Date | null {
  const s = sub as unknown as { current_period_end?: number };
  const end = s.current_period_end ?? sub.items.data[0]?.current_period_end;
  return end ? new Date(end * 1000) : null;
}

/** Pull the subscription from Stripe and persist the Stripe-confirmed tier on the user. */
export async function syncSubscription(userId: number, subscriptionId: string | null) {
  const db = await getDb();
  if (!db) return;
  if (!subscriptionId) {
    await db.update(users).set({ tier: "free", subscriptionStatus: null, subscriptionPeriodEnd: null, subscriptionCheckedAt: new Date() }).where(eq(users.id, userId));
    return;
  }
  const sub = await getStripe().subscriptions.retrieve(subscriptionId);
  const periodEnd = periodEndOf(sub);
  const mapped = tierFromPriceId(sub.items.data[0]?.price?.id ?? "");
  const paid = PAID_STATUSES.has(sub.status) && !!periodEnd && periodEnd > new Date() && !!mapped;
  await db.update(users).set({
    tier: paid ? mapped! : "free",
    stripeSubscriptionId: subscriptionId,
    ...(typeof sub.customer === "string" ? { stripeCustomerId: sub.customer } : {}),
    subscriptionStatus: sub.status,
    subscriptionPeriodEnd: periodEnd,
    subscriptionCheckedAt: new Date(),
  }).where(eq(users.id, userId));
}

async function freshUser(userId: number): Promise<User | undefined> {
  const db = await getDb();
  if (!db) return undefined;
  return (await db.select().from(users).where(eq(users.id, userId)).limit(1))[0];
}

/** Active tier, confirmed by Stripe (re-checked when stale or past period end). */
export async function resolveTier(user: User): Promise<PlanTier> {
  if (isSuperAdmin(user)) return "pro";
  let u = (await freshUser(user.id)) ?? user;
  if (!u.stripeSubscriptionId) return "free";
  const now = Date.now();
  const stale = !u.subscriptionCheckedAt || now - new Date(u.subscriptionCheckedAt).getTime() > STALE_MS;
  const expired = !u.subscriptionPeriodEnd || new Date(u.subscriptionPeriodEnd).getTime() <= now;
  if (stale || expired) {
    try {
      await syncSubscription(u.id, u.stripeSubscriptionId);
      u = (await freshUser(u.id)) ?? u;
    } catch (e) {
      console.warn("[billing] Stripe check failed, using last confirmed state:", e instanceof Error ? e.message : e);
    }
  }
  const active = PAID_STATUSES.has(u.subscriptionStatus ?? "") && !!u.subscriptionPeriodEnd && new Date(u.subscriptionPeriodEnd).getTime() > now;
  return active && (u.tier === "starter" || u.tier === "pro") ? u.tier : "free";
}

export async function getAccess(user: User) {
  const superAdmin = isSuperAdmin(user);
  const tier = await resolveTier(user);
  const u = (await freshUser(user.id)) ?? user;
  const editsUsed = u.editMonth === monthKey() ? u.editCount : 0;
  const editLimit = superAdmin ? null : EDIT_LIMITS[tier] + (u.editBonus ?? 0); const chatUsed = u.chatMonth === monthKey() ? u.chatCount : 0; const chatLimit = superAdmin ? null : CHAT_LIMITS[tier] + (u.chatBonus ?? 0);
  const limitReached = editLimit !== null && editsUsed >= editLimit;
  // Free users at the cap lose every free feature (one-tap upgrade); paid users at the cap only lose new edits.
  const blocked = (f: Feature) => limitReached && f === "edit";
  const features = Object.fromEntries(
    (Object.keys(FEATURE_TIER) as Feature[]).map((f) => [f, RANK[tier] >= RANK[FEATURE_TIER[f]] && !blocked(f)]),
  ) as Record<Feature, boolean>;
  return {
    tier, isSuperAdmin: superAdmin, editsUsed,
    editLimit, chatUsed, chatLimit, chatBonus: u.chatBonus ?? 0, editBonus: u.editBonus ?? 0,
    limitReached, features,
    status: superAdmin ? "active" : (u.subscriptionStatus ?? "none"),
    periodEnd: u.subscriptionPeriodEnd ? new Date(u.subscriptionPeriodEnd).toISOString() : null,
  };
}

function upgradeError(feature: Feature, reason: "limit" | "tier", tier: PlanTier = "free") {
  if (reason === "limit" && tier === "pro") {
    return new TRPCError({ code: "FORBIDDEN", message: `You've used all ${EDIT_LIMITS.pro} edits for this month. Your edits reset on the 1st.` });
  }
  const need = reason === "limit" ? (tier === "starter" ? "pro" : "starter") : FEATURE_TIER[feature];
  return new TRPCError({ code: "FORBIDDEN", message: `${UPGRADE_PREFIX}:${feature}:${need}:${reason}` });
}

export async function requireFeature(user: User, feature: Feature) {
  const a = await getAccess(user);
  if (!a.features[feature]) throw upgradeError(feature, a.limitReached && FEATURE_TIER[feature] === "free" ? "limit" : "tier", a.tier);
  return a;
}

/** Gate + count one new video edit, capped atomically at the plan's monthly limit (owner unlimited). */
export async function consumeEdit(user: User) {
  const a = await requireFeature(user, "edit");
  const db = await getDb();
  if (!db) return;
  const m = monthKey();
  const bump = { editMonth: m, editCount: sql`CASE WHEN ${users.editMonth} = ${m} THEN ${users.editCount} + 1 ELSE 1 END`, editBonus: sql`CASE WHEN ${users.editMonth} = ${m} AND ${users.editCount} >= ${EDIT_LIMITS[a.tier]} THEN ${users.editBonus} - 1 ELSE ${users.editBonus} END` };
  if (a.editLimit === null) {
    await db.update(users).set({ editMonth: m, editCount: bump.editCount }).where(eq(users.id, user.id));
    return;
  }
  const res = await db.update(users).set(bump).where(and(
    eq(users.id, user.id),
    or(isNull(users.editMonth), ne(users.editMonth, m), lt(users.editCount, a.editLimit)),
  ));
  if (!(res as { rowCount?: number }).rowCount) throw upgradeError("edit", "limit", a.tier); } export async function consumeChat(user: User) { const a = await requireFeature(user, "chat"); const db = await getDb(); if (!db) return; const m = monthKey(); const base = CHAT_LIMITS[a.tier]; const bump = { chatMonth: m, chatCount: sql`CASE WHEN ${users.chatMonth} = ${m} THEN ${users.chatCount} + 1 ELSE 1 END`, chatBonus: sql`CASE WHEN ${users.chatMonth} = ${m} AND ${users.chatCount} >= ${base} THEN ${users.chatBonus} - 1 ELSE ${users.chatBonus} END` }; if (a.chatLimit === null) { await db.update(users).set({ chatMonth: m, chatCount: bump.chatCount }).where(eq(users.id, user.id)); return; } const res = await db.update(users).set(bump).where(and(eq(users.id, user.id), or(isNull(users.chatMonth), ne(users.chatMonth, m), lt(users.chatCount, a.chatLimit)))); if (!(res as { rowCount?: number }).rowCount) { throw new TRPCError({ code: "FORBIDDEN", message: `You've used all ${a.chatLimit} chat messages for this month. Add a chat pack or wait for the 1st.` }); }
}

/**
 * Credit a paid pack exactly once. The unique pack_purchases.stripeSessionId
 * insert and the bonus increment run in one transaction: a webhook retry (or
 * the confirm-checkout fallback racing the webhook) conflicts on insert and
 * credits nothing. Returns true only when this call credited.
 */
export async function creditPackFromSession(session: {
  id: string; mode?: string | null; payment_status?: string | null;
  amount_total?: number | null; metadata?: Record<string, string> | null;
}): Promise<boolean> {
  const pack = packFromSession(session);
  if (!pack) return false;
  const db = await getDb();
  if (!db) throw new Error("Database unavailable for pack credit");
  return db.transaction(async (tx) => {
    const inserted = await tx.insert(packPurchases).values({
      stripeSessionId: session.id, userId: pack.userId, packId: pack.packId,
      kind: pack.kind, qty: pack.qty, amountCents: pack.amountCents,
    }).onConflictDoNothing({ target: packPurchases.stripeSessionId }).returning({ id: packPurchases.id });
    if (inserted.length === 0) return false; // already credited
    const bump = pack.kind === "chat"
      ? { chatBonus: sql`${users.chatBonus} + ${pack.qty}` }
      : { editBonus: sql`${users.editBonus} + ${pack.qty}` };
    const res = await tx.update(users).set(bump).where(eq(users.id, pack.userId));
    if (!(res as { rowCount?: number }).rowCount) throw new Error(`Pack buyer ${pack.userId} not found`);
    return true;
  });
}
