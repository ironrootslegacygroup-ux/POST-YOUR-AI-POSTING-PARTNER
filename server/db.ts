import { and, desc, eq, gte, lte, or, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import {
  type InsertBrandProfile,
  type InsertPostAnalytic,
  type InsertProduct,
  type InsertProductTag,
  type InsertScheduledPost,
  type InsertShopifyConnection,
  type InsertSocialConnection,
  type InsertUser,
  type InsertVideoDraft,
  type InsertVideoIngestion,
  brandProfiles,
  postAnalytics,
  productTags,
  products,
  scheduledPosts,
  shopifyConnections,
  socialConnections,
  users,
  videoDrafts,
  videoIngestions,
  securityAuditLogs,
  blockedEntities,
  type InsertSecurityAuditLog,
} from "../drizzle/schema";
import { ENV } from "./_core/env";

let _db: ReturnType<typeof drizzle> | null = null;

export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      _db = drizzle(process.env.DATABASE_URL);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

// ─── Users ────────────────────────────────────────────────────────────────────

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) throw new Error("User openId is required for upsert");
  const db = await getDb();
  if (!db) return;
  try {
    const values: InsertUser = { openId: user.openId };
    const updateSet: Record<string, unknown> = {};
    const textFields = ["name", "email", "loginMethod"] as const;
    for (const field of textFields) {
      const value = user[field];
      if (value === undefined) continue;
      const normalized = value ?? null;
      values[field] = normalized;
      updateSet[field] = normalized;
    }
    if (user.lastSignedIn !== undefined) {
      values.lastSignedIn = user.lastSignedIn;
      updateSet.lastSignedIn = user.lastSignedIn;
    }
    if (user.role !== undefined) {
      values.role = user.role;
      updateSet.role = user.role;
    } else {
      // Auto-promote whitelisted accounts to super_admin on every sign-in
      const openIdMatch = Boolean(user.openId && ENV.superAdminOpenIds.includes(user.openId));
      const emailMatch = Boolean(user.email && ENV.superAdminEmails.includes(user.email.toLowerCase()));
      if (openIdMatch || emailMatch) {
        values.role = "super_admin";
        updateSet.role = "super_admin";
      }
    }
    if (!values.lastSignedIn) values.lastSignedIn = new Date();
    if (Object.keys(updateSet).length === 0) updateSet.lastSignedIn = new Date();
    await db.insert(users).values(values).onDuplicateKeyUpdate({ set: updateSet });
  } catch (error) {
    console.error("[Database] Failed to upsert user:", error);
    throw error;
  }
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export async function getUserById(id: number) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export async function updateUserTier(userId: number, tier: "starter" | "pro" | "top_tier") {
  const db = await getDb();
  if (!db) return;
  await db.update(users).set({ tier }).where(eq(users.id, userId));
}


export async function updateUserRole(userId: number, role: "user" | "admin" | "super_admin") {
  const db = await getDb();
  if (!db) return;
  await db.update(users).set({ role }).where(eq(users.id, userId));
}
export async function markOnboardingComplete(userId: number) {
  const db = await getDb();
  if (!db) return;
  await db.update(users).set({ onboardingCompleted: true }).where(eq(users.id, userId));
}

export async function getAllUsers() {
  const db = await getDb();
  if (!db) throw new Error("Database not initialized");
  return db.select().from(users).orderBy(desc(users.createdAt));
}

// ─── Brand Profiles ───────────────────────────────────────────────────────────

export async function getBrandProfile(userId: number) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(brandProfiles).where(eq(brandProfiles.userId, userId)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export async function upsertBrandProfile(profile: InsertBrandProfile) {
  const db = await getDb();
  if (!db) return;
  const existing = await getBrandProfile(profile.userId);
  if (existing) {
    await db.update(brandProfiles).set(profile).where(eq(brandProfiles.userId, profile.userId));
  } else {
    await db.insert(brandProfiles).values(profile);
  }
}

// ─── Video Ingestions ─────────────────────────────────────────────────────────

export async function createVideoIngestion(data: InsertVideoIngestion) {
  const db = await getDb();
  if (!db) throw new Error("DB unavailable");
  const [result] = await db.insert(videoIngestions).values(data);
  return result.insertId as number;
}

export async function getVideoIngestion(id: number, userId: number) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(videoIngestions)
    .where(and(eq(videoIngestions.id, id), eq(videoIngestions.userId, userId))).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export async function getUserVideoIngestions(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not initialized");
  return db.select().from(videoIngestions)
    .where(eq(videoIngestions.userId, userId))
    .orderBy(desc(videoIngestions.createdAt));
}

export async function updateVideoIngestionStatus(
  id: number,
  status: "pending" | "processing" | "ready" | "failed"
) {
  const db = await getDb();
  if (!db) return;
  await db.update(videoIngestions).set({ status }).where(eq(videoIngestions.id, id));
}

// ─── Video Drafts ─────────────────────────────────────────────────────────────

export async function createVideoDraft(data: InsertVideoDraft) {
  const db = await getDb();
  if (!db) throw new Error("DB unavailable");
  const [result] = await db.insert(videoDrafts).values(data);
  return result.insertId as number;
}

export async function getVideoDraft(id: number, userId: number) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(videoDrafts)
    .where(and(eq(videoDrafts.id, id), eq(videoDrafts.userId, userId))).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export async function getUserVideoDrafts(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not initialized");
  return db.select().from(videoDrafts)
    .where(eq(videoDrafts.userId, userId))
    .orderBy(desc(videoDrafts.createdAt));
}

export async function getPendingReviewDrafts(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not initialized");
  return db.select().from(videoDrafts)
    .where(and(eq(videoDrafts.userId, userId), eq(videoDrafts.status, "pending_review")))
    .orderBy(desc(videoDrafts.createdAt));
}

export async function updateVideoDraft(id: number, userId: number, data: Partial<InsertVideoDraft>) {
  const db = await getDb();
  if (!db) return;
  await db.update(videoDrafts).set(data).where(and(eq(videoDrafts.id, id), eq(videoDrafts.userId, userId)));
}

// ─── Social Connections ───────────────────────────────────────────────────────

export async function getUserSocialConnections(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not initialized");
  return db.select().from(socialConnections).where(eq(socialConnections.userId, userId));
}

export async function upsertSocialConnection(data: InsertSocialConnection) {
  const db = await getDb();
  if (!db) return;
  const existing = await db.select().from(socialConnections)
    .where(and(eq(socialConnections.userId, data.userId), eq(socialConnections.platform, data.platform)))
    .limit(1);
  if (existing.length > 0) {
    await db.update(socialConnections).set(data)
      .where(and(eq(socialConnections.userId, data.userId), eq(socialConnections.platform, data.platform)));
  } else {
    await db.insert(socialConnections).values(data);
  }
}

export async function getSocialConnectionByPlatform(userId: number, platform: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not initialized");
  const rows = await db.select().from(socialConnections)
    .where(and(eq(socialConnections.userId, userId), eq(socialConnections.platform, platform as "tiktok")))
    .limit(1);
  return rows[0] ?? null;
}

export async function deleteSocialConnection(userId: number, platform: string) {
  const db = await getDb();
  if (!db) return;
  await db.delete(socialConnections)
    .where(and(eq(socialConnections.userId, userId), eq(socialConnections.platform, platform as "tiktok")));
}

// ─── Scheduled Posts ──────────────────────────────────────────────────────────

export async function createScheduledPost(data: InsertScheduledPost) {
  const db = await getDb();
  if (!db) throw new Error("DB unavailable");
  const [result] = await db.insert(scheduledPosts).values(data);
  return result.insertId as number;
}

export async function getUserScheduledPosts(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not initialized");
  return db.select().from(scheduledPosts)
    .where(eq(scheduledPosts.userId, userId))
    .orderBy(desc(scheduledPosts.scheduledAt));
}

export async function getScheduledPostByTaskUid(taskUid: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(scheduledPosts)
    .where(eq(scheduledPosts.scheduleCronTaskUid, taskUid)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export async function updateScheduledPost(id: number, data: Partial<InsertScheduledPost>) {
  const db = await getDb();
  if (!db) return;
  await db.update(scheduledPosts).set(data).where(eq(scheduledPosts.id, id));
}

export async function deleteScheduledPost(id: number, userId: number) {
  const db = await getDb();
  if (!db) return;
  await db.delete(scheduledPosts)
    .where(and(eq(scheduledPosts.id, id), eq(scheduledPosts.userId, userId)));
}

/**
 * Count how many posts are already scheduled for a user on a given UTC date for a given platform.
 * Used by the drip scheduler to enforce the 2-posts/day/platform cap.
 */

// ─── Aggregate Stats (public homepage) ──────────────────────────────────────

export async function countAllDrafts(): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const result = await db.select({ count: sql<number>`count(*)` }).from(videoDrafts);
  return result[0]?.count ?? 0;
}

export async function countAllPosted(): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const result = await db.select({ count: sql<number>`count(*)` }).from(videoDrafts).where(eq(videoDrafts.status, "posted"));
  return result[0]?.count ?? 0;
}

export async function countScheduledPostsForPlatformOnDate(
  userId: number,
  platform: string,
  utcDate: Date,
): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not initialized");
  const dayStart = new Date(utcDate);
  dayStart.setUTCHours(0, 0, 0, 0);
  const dayEnd = new Date(utcDate);
  dayEnd.setUTCHours(23, 59, 59, 999);
  const rows = await db
    .select({ id: scheduledPosts.id })
    .from(scheduledPosts)
    .where(
      and(
        eq(scheduledPosts.userId, userId),
        eq(scheduledPosts.platform, platform as "tiktok"),
        // scheduledAt >= dayStart AND scheduledAt <= dayEnd
        // Drizzle uses gte/lte from drizzle-orm
        gte(scheduledPosts.scheduledAt, dayStart),
        lte(scheduledPosts.scheduledAt, dayEnd),
      ),
    );
  return rows.length;
}

// ─── Post Analytics ───────────────────────────────────────────────────────────

export async function getUserAnalytics(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not initialized");
  return db.select().from(postAnalytics)
    .where(eq(postAnalytics.userId, userId))
    .orderBy(desc(postAnalytics.fetchedAt));
}

export async function upsertPostAnalytic(data: InsertPostAnalytic) {
  const db = await getDb();
  if (!db) return;
  await db.insert(postAnalytics).values(data);
}

// ─── Shopify Connections ──────────────────────────────────────────────────────

export async function getShopifyConnection(userId: number) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(shopifyConnections)
    .where(eq(shopifyConnections.userId, userId)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export async function upsertShopifyConnection(data: InsertShopifyConnection) {
  const db = await getDb();
  if (!db) return;
  const existing = await getShopifyConnection(data.userId);
  if (existing) {
    await db.update(shopifyConnections).set(data).where(eq(shopifyConnections.userId, data.userId));
  } else {
    await db.insert(shopifyConnections).values(data);
  }
}

/** Update the lastSyncedAt timestamp for a Shopify connection. */
export async function updateShopifyLastSynced(userId: number) {
  const db = await getDb();
  if (!db) return;
  await db
    .update(shopifyConnections)
    .set({ lastSyncedAt: new Date() })
    .where(eq(shopifyConnections.userId, userId));
}

/** Mark products not in the latest sync batch as inactive (soft-delete). */
export async function deactivateStaleProducts(userId: number, activeShopifyIds: string[]) {
  const db = await getDb();
  if (!db) return;
  if (activeShopifyIds.length === 0) return;
  // Fetch all active products for this user
  const existing = await db
    .select({ shopifyProductId: products.shopifyProductId })
    .from(products)
    .where(and(eq(products.userId, userId), eq(products.isActive, true)));
  const stale = existing.filter((p) => !activeShopifyIds.includes(p.shopifyProductId));
  for (const p of stale) {
    await db
      .update(products)
      .set({ isActive: false })
      .where(and(eq(products.userId, userId), eq(products.shopifyProductId, p.shopifyProductId)));
  }
}

// ─── Products ─────────────────────────────────────────────────────────────────

export async function getUserProducts(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not initialized");
  return db.select().from(products)
    .where(and(eq(products.userId, userId), eq(products.isActive, true)));
}

export async function upsertProduct(data: InsertProduct) {
  const db = await getDb();
  if (!db) return;
  const existing = await db.select().from(products)
    .where(and(eq(products.userId, data.userId), eq(products.shopifyProductId, data.shopifyProductId)))
    .limit(1);
  if (existing.length > 0) {
    await db.update(products).set(data)
      .where(and(eq(products.userId, data.userId), eq(products.shopifyProductId, data.shopifyProductId)));
  } else {
    await db.insert(products).values(data);
  }
}

// ─── Product Tags ─────────────────────────────────────────────────────────────

export async function getDraftProductTags(draftId: number, userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not initialized");
  return db.select().from(productTags)
    .where(and(eq(productTags.draftId, draftId), eq(productTags.userId, userId)));
}

export async function addProductTag(data: InsertProductTag) {
  const db = await getDb();
  if (!db) return;
  await db.insert(productTags).values(data);
}

export async function removeProductTag(id: number, userId: number) {
  const db = await getDb();
  if (!db) return;
  await db.delete(productTags).where(and(eq(productTags.id, id), eq(productTags.userId, userId)));
}

// ─── Security Audit Logs ──────────────────────────────────────────────────────
export async function getSecurityAuditLogs(limit = 100) {
  const db = await getDb();
  if (!db) throw new Error("Database not initialized");
  return db
    .select()
    .from(securityAuditLogs)
    .orderBy(desc(securityAuditLogs.createdAt))
    .limit(limit);
}

export async function getBlockedEntities() {
  const db = await getDb();
  if (!db) throw new Error("Database not initialized");
  return db.select().from(blockedEntities).orderBy(desc(blockedEntities.createdAt));
}

export async function unblockEntity(id: number) {
  const db = await getDb();
  if (!db) return;
  await db.delete(blockedEntities).where(eq(blockedEntities.id, id));
}
