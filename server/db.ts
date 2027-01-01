import { and, desc, eq, gte, isNull, lte, or, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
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
  creatorProfiles,
  postAnalytics,
  postPerformance,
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

const _rawDatabaseUrl = process.env.DATABASE_URL?.trim();
const _isPlaceholderDatabaseUrl =
  !_rawDatabaseUrl ||
  /placeholder|your[_-]?password|\[.*password.*\]|<[^>]*>|xxxx/i.test(_rawDatabaseUrl) ||
  !/^postgres(ql)?:\/\//i.test(_rawDatabaseUrl);
if (_isPlaceholderDatabaseUrl && process.env.DB_PASSWORD) {
  const DB_PASSWORD = process.env.DB_PASSWORD;
  process.env.DATABASE_URL = `postgresql://postgres.gkyomnkgzokkeqkwykel:${encodeURIComponent(DB_PASSWORD)}@aws-0-us-east-2.pooler.supabase.com:5432/postgres`;
}

export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      const url = process.env.DATABASE_URL; _db = drizzle(new Pool({ connectionString: url, max: 5, connectionTimeoutMillis: 10_000, statement_timeout: 30_000, query_timeout: 30_000, ssl: url.includes("supabase") || url.includes("sslmode=require") ? { rejectUnauthorized: false } : undefined }));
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
    await db.insert(users).values(values).onConflictDoUpdate({ target: users.openId, set: updateSet });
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
  const [result] = await db.insert(videoIngestions).values(data).returning({ insertId: videoIngestions.id });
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

// The `targetPlatforms` json column can round-trip as a JSON string over the
// mysql driver. These helpers guarantee it is ALWAYS a real string[] on read
// and on write (missing/invalid -> []).
function normalizeTargetPlatforms<T extends { targetPlatforms?: unknown }>(row: T): T {
  const v = (row as { targetPlatforms?: unknown }).targetPlatforms;
  if (!Array.isArray(v)) {
    let arr: string[] = [];
    if (typeof v === "string" && v.length > 0) {
      try {
        const parsed = JSON.parse(v);
        arr = Array.isArray(parsed) ? parsed : [v];
      } catch {
        arr = [v];
      }
    }
    (row as { targetPlatforms?: unknown }).targetPlatforms = arr;
  }
  return row;
}

function coerceTargetPlatformsForWrite<T extends { targetPlatforms?: unknown }>(data: T): T {
  if (!("targetPlatforms" in (data as object))) return data;
  const v = (data as { targetPlatforms?: unknown }).targetPlatforms;
  if (Array.isArray(v)) return data;
  let arr: string[] = [];
  if (typeof v === "string" && v.length > 0) {
    try {
      const parsed = JSON.parse(v);
      arr = Array.isArray(parsed) ? parsed : [v];
    } catch {
      arr = [v];
    }
  }
  (data as { targetPlatforms?: unknown }).targetPlatforms = arr;
  return data;
}

export async function createVideoDraft(data: InsertVideoDraft) {
  const db = await getDb();
  if (!db) throw new Error("DB unavailable");
  const [result] = await db.insert(videoDrafts).values(coerceTargetPlatformsForWrite({ ...data })).returning({ insertId: videoDrafts.id });
  return result.insertId as number;
}

export async function getVideoDraft(id: number, userId: number) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(videoDrafts)
    .where(and(eq(videoDrafts.id, id), eq(videoDrafts.userId, userId))).limit(1);
  return result.length > 0 ? normalizeTargetPlatforms(result[0]) : undefined;
}

export async function deleteVideoDraft(id: number, userId: number) {
  const db = await getDb();
  if (!db) return;
  await db.delete(videoDrafts).where(and(eq(videoDrafts.id, id), eq(videoDrafts.userId, userId)));
}

export async function getUserVideoDrafts(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not initialized");
  const rows = await db.select().from(videoDrafts)
    .where(eq(videoDrafts.userId, userId))
    .orderBy(desc(videoDrafts.createdAt));
  return rows.map(normalizeTargetPlatforms);
}

export async function getPendingReviewDrafts(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not initialized");
  const rows = await db.select().from(videoDrafts)
    .where(and(eq(videoDrafts.userId, userId), eq(videoDrafts.status, "pending_review")))
    .orderBy(desc(videoDrafts.createdAt));
  return rows.map(normalizeTargetPlatforms);
}

export async function updateVideoDraft(id: number, userId: number, data: Partial<InsertVideoDraft>) {
  const db = await getDb();
  if (!db) return;
  await db.update(videoDrafts).set(coerceTargetPlatformsForWrite({ ...data })).where(and(eq(videoDrafts.id, id), eq(videoDrafts.userId, userId)));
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
  // One row per ACCOUNT (multiple accounts per platform allowed).
  const key = data.externalId
    ? eq(socialConnections.externalId, data.externalId)
    : data.accountHandle ? eq(socialConnections.accountHandle, data.accountHandle) : null;
  const where = key
    ? and(eq(socialConnections.userId, data.userId), eq(socialConnections.platform, data.platform), key)
    : and(eq(socialConnections.userId, data.userId), eq(socialConnections.platform, data.platform));
  const existing = await db.select().from(socialConnections).where(where).limit(1);
  // Reconnect: an old row for this platform saved without an account ID is replaced, not left beside the new one.
  if (existing.length === 0 && data.externalId) {
    existing.push(...await db.select().from(socialConnections)
      .where(and(eq(socialConnections.userId, data.userId), eq(socialConnections.platform, data.platform), isNull(socialConnections.externalId))).limit(1));
  }
  if (existing.length > 0) {
    await db.update(socialConnections).set(data).where(eq(socialConnections.id, existing[0].id));
  } else {
    await db.insert(socialConnections).values(data);
  }
}

export async function getSocialConnectionById(userId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not initialized");
  const rows = await db.select().from(socialConnections)
    .where(and(eq(socialConnections.userId, userId), eq(socialConnections.id, id))).limit(1);
  return rows[0] ?? null;
}

export async function deleteSocialConnectionById(userId: number, id: number) {
  const db = await getDb();
  if (!db) return;
  await db.delete(socialConnections).where(and(eq(socialConnections.userId, userId), eq(socialConnections.id, id)));
}

export async function getSocialConnectionByPlatform(userId: number, platform: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not initialized");
  const rows = await db.select().from(socialConnections)
    .where(and(eq(socialConnections.userId, userId), eq(socialConnections.platform, platform as "tiktok")))
    .limit(1);
  return rows[0] ?? null;
}

export async function getSocialConnections(userId: number) { const db = await getDb(); if (!db) throw new Error("Database not initialized"); return db.select().from(socialConnections).where(eq(socialConnections.userId, userId)); }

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
  const [result] = await db.insert(scheduledPosts).values(data).returning({ insertId: scheduledPosts.id });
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

// --- Profile Scan (step 1) ---
let _perfColsReady: Promise<void> | null = null;
export async function ensurePostPerformanceColumns(): Promise<void> {
  if (_perfColsReady) return _perfColsReady;
  _perfColsReady = (async () => {
    const db = await getDb(); if (!db) return;
    for (const ddl of ["ALTER TABLE post_performance ADD COLUMN caption TEXT", "ALTER TABLE post_performance ADD COLUMN mediaType VARCHAR(32)", "ALTER TABLE post_performance ADD UNIQUE INDEX uq_ext (userId, platform, externalPostId)"]) {
      try { await db.execute(sql.raw(ddl)); } catch { /* column already exists */ }
    }
  })();
  return _perfColsReady;
}
let _creatorReady: Promise<void> | null = null;
export async function ensureCreatorProfilesTable(): Promise<void> {
  if (_creatorReady) return _creatorReady;
  _creatorReady = (async () => {
    const db = await getDb(); if (!db) return;
    await db.execute(sql.raw("CREATE TABLE IF NOT EXISTS creator_profiles (id SERIAL PRIMARY KEY, \"userId\" INT NOT NULL UNIQUE, platform VARCHAR(64) NOT NULL DEFAULT 'instagram', handle VARCHAR(255), \"sampleSize\" INT NOT NULL DEFAULT 0, \"profileData\" TEXT, \"lastScannedAt\" TIMESTAMP, \"createdAt\" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, \"updatedAt\" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)"));
  })();
  return _creatorReady;
}
export type PostPerformanceInsert = typeof postPerformance.$inferInsert;
export async function upsertPostPerformance(row: PostPerformanceInsert): Promise<void> {
  await ensurePostPerformanceColumns();
  const db = await getDb(); if (!db) return;
  const { id: _id, ...rest } = row as PostPerformanceInsert & { id?: number };
  await db.insert(postPerformance).values(row).onConflictDoUpdate({ target: [postPerformance.userId, postPerformance.platform, postPerformance.externalPostId], set: rest });
}
export async function getCreatorProfile(userId: number) {
  await ensureCreatorProfilesTable();
  const db = await getDb(); if (!db) return null;
  const rows = await db.select().from(creatorProfiles).where(eq(creatorProfiles.userId, userId)).limit(1);
  return rows[0] ?? null;
}
export async function upsertCreatorProfile(row: { userId: number; platform: string; handle: string | null; sampleSize: number; profileData: string; lastScannedAt: Date }) {
  await ensureCreatorProfilesTable();
  const db = await getDb(); if (!db) return null;
  await db.insert(creatorProfiles).values(row).onConflictDoUpdate({ target: creatorProfiles.userId, set: { platform: row.platform, handle: row.handle, sampleSize: row.sampleSize, profileData: row.profileData, lastScannedAt: row.lastScannedAt, updatedAt: new Date() } });
  return getCreatorProfile(row.userId);
}
