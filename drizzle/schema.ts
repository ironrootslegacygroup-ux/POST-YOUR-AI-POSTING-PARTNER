import {
  boolean,
  int,
  json,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  varchar,
} from "drizzle-orm/mysql-core";

// ─── Users ────────────────────────────────────────────────────────────────────
export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  // super_admin: unlimited lifetime access, bypasses all tier/credit gates
  role: mysqlEnum("role", ["user", "admin", "super_admin"]).default("user").notNull(),
  tier: mysqlEnum("tier", ["starter", "pro", "top_tier"]).default("starter").notNull(),
  onboardingCompleted: boolean("onboardingCompleted").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
  stripeCustomerId: varchar("stripeCustomerId", { length: 255 }),
  stripeSubscriptionId: varchar("stripeSubscriptionId", { length: 255 }),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

// ─── Brand Profiles ───────────────────────────────────────────────────────────
export const brandProfiles = mysqlTable("brand_profiles", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  niche: varchar("niche", { length: 255 }),
  brandVoice: text("brandVoice"),
  targetAudience: text("targetAudience"),
  contentGoals: text("contentGoals"),
  platformPreferences: json("platformPreferences").$type<string[]>(),
  styleKeywords: text("styleKeywords"),
  competitorHandles: text("competitorHandles"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type BrandProfile = typeof brandProfiles.$inferSelect;
export type InsertBrandProfile = typeof brandProfiles.$inferInsert;

// ─── Video Ingestions ─────────────────────────────────────────────────────────
export const videoIngestions = mysqlTable("video_ingestions", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  originalFileName: varchar("originalFileName", { length: 512 }),
  fileKey: varchar("fileKey", { length: 1024 }),
  fileUrl: text("fileUrl"),
  fileSizeBytes: int("fileSizeBytes"),
  mimeType: varchar("mimeType", { length: 128 }),
  durationSeconds: int("durationSeconds"),
  deviceSource: varchar("deviceSource", { length: 255 }),
  status: mysqlEnum("status", ["pending", "processing", "ready", "failed"]).default("pending").notNull(),
  metadata: json("metadata").$type<Record<string, unknown>>(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type VideoIngestion = typeof videoIngestions.$inferSelect;
export type InsertVideoIngestion = typeof videoIngestions.$inferInsert;

// ─── Video Drafts ─────────────────────────────────────────────────────────────
export const videoDrafts = mysqlTable("video_drafts", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  ingestionId: int("ingestionId"),
  title: varchar("title", { length: 512 }),
  script: text("script"),
  caption: text("caption"),
  hashtags: text("hashtags"),
  hookLine: text("hookLine"),
  callToAction: text("callToAction"),
  thumbnailKey: varchar("thumbnailKey", { length: 1024 }),
  thumbnailUrl: text("thumbnailUrl"),
  status: mysqlEnum("status", [
    "generating",
    "pending_review",
    "approved",
    "rejected",
    "posted",
    "scheduled",
  ]).default("generating").notNull(),
  rejectionReason: text("rejectionReason"),
  regenerationPrompt: text("regenerationPrompt"),
  generationPrompt: text("generationPrompt"),
  generationMetadata: json("generationMetadata").$type<Record<string, unknown>>(),
  targetPlatforms: json("targetPlatforms").$type<string[]>(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type VideoDraft = typeof videoDrafts.$inferSelect;
export type InsertVideoDraft = typeof videoDrafts.$inferInsert;

// ─── Social Platform Connections ──────────────────────────────────────────────
export const socialConnections = mysqlTable("social_connections", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  platform: mysqlEnum("platform", [
    "tiktok",
    "instagram",
    "youtube",
    "facebook",
    "twitter",
    "linkedin",
  ]).notNull(),
  accountHandle: varchar("accountHandle", { length: 255 }),
  accountName: varchar("accountName", { length: 255 }),
  accessToken: text("accessToken"),
  refreshToken: text("refreshToken"),
  tokenExpiresAt: timestamp("tokenExpiresAt"),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type SocialConnection = typeof socialConnections.$inferSelect;
export type InsertSocialConnection = typeof socialConnections.$inferInsert;

// ─── Scheduled Posts ──────────────────────────────────────────────────────────
export const scheduledPosts = mysqlTable("scheduled_posts", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  draftId: int("draftId").notNull(),
  platform: mysqlEnum("platform", [
    "tiktok",
    "instagram",
    "youtube",
    "facebook",
    "twitter",
    "linkedin",
  ]).notNull(),
  scheduledAt: timestamp("scheduledAt").notNull(),
  status: mysqlEnum("status", ["pending", "processing", "posted", "failed"]).default("pending").notNull(),
  errorMessage: text("errorMessage"),
  scheduleCronTaskUid: varchar("scheduleCronTaskUid", { length: 65 }),
  postedAt: timestamp("postedAt"),
  platformPostId: varchar("platformPostId", { length: 512 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type ScheduledPost = typeof scheduledPosts.$inferSelect;
export type InsertScheduledPost = typeof scheduledPosts.$inferInsert;

// ─── Post Analytics ───────────────────────────────────────────────────────────
export const postAnalytics = mysqlTable("post_analytics", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  draftId: int("draftId").notNull(),
  platform: varchar("platform", { length: 64 }).notNull(),
  platformPostId: varchar("platformPostId", { length: 512 }),
  views: int("views").default(0).notNull(),
  likes: int("likes").default(0).notNull(),
  comments: int("comments").default(0).notNull(),
  shares: int("shares").default(0).notNull(),
  clicks: int("clicks").default(0).notNull(),
  reach: int("reach").default(0).notNull(),
  engagementRate: text("engagementRate"),
  fetchedAt: timestamp("fetchedAt").defaultNow().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type PostAnalytic = typeof postAnalytics.$inferSelect;
export type InsertPostAnalytic = typeof postAnalytics.$inferInsert;

// ─── Shopify Connections (Top Tier) ───────────────────────────────────────────
export const shopifyConnections = mysqlTable("shopify_connections", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().unique(),
  shopDomain: varchar("shopDomain", { length: 512 }).notNull(),
  accessToken: text("accessToken"),
  isActive: boolean("isActive").default(true).notNull(),
  lastSyncedAt: timestamp("lastSyncedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type ShopifyConnection = typeof shopifyConnections.$inferSelect;
export type InsertShopifyConnection = typeof shopifyConnections.$inferInsert;

// ─── Products (synced from Shopify) ───────────────────────────────────────────
export const products = mysqlTable("products", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  shopifyProductId: varchar("shopifyProductId", { length: 255 }).notNull(),
  title: varchar("title", { length: 512 }).notNull(),
  description: text("description"),
  price: varchar("price", { length: 64 }),
  imageUrl: text("imageUrl"),
  productUrl: text("productUrl"),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Product = typeof products.$inferSelect;
export type InsertProduct = typeof products.$inferInsert;

// ─── Product Tags (linking products to video drafts) ──────────────────────────
export const productTags = mysqlTable("product_tags", {
  id: int("id").autoincrement().primaryKey(),
  draftId: int("draftId").notNull(),
  productId: int("productId").notNull(),
  userId: int("userId").notNull(),
  displayPosition: json("displayPosition").$type<{ x: number; y: number; timestamp: number }>(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type ProductTag = typeof productTags.$inferSelect;
export type InsertProductTag = typeof productTags.$inferInsert;
// ─── Security Audit Logs ──────────────────────────────────────────────────────
export const securityAuditLogs = mysqlTable("security_audit_logs", {
  id: int("id").autoincrement().primaryKey(),
  // null = unauthenticated attacker
  userId: int("userId"),
  openId: varchar("openId", { length: 64 }),
  ipAddress: varchar("ipAddress", { length: 64 }),
  userAgent: text("userAgent"),
  eventType: mysqlEnum("eventType", [
    "privilege_escalation_attempt",
    "unauthorized_admin_call",
    "role_spoof_attempt",
    "rate_limit_exceeded",
    "blocked_request",
    "suspicious_payload",
  ]).notNull(),
  endpoint: varchar("endpoint", { length: 512 }),
  payload: json("payload").$type<Record<string, unknown>>(),
  blocked: boolean("blocked").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export type SecurityAuditLog = typeof securityAuditLogs.$inferSelect;
export type InsertSecurityAuditLog = typeof securityAuditLogs.$inferInsert;

// ─── Blocked IPs / Accounts ───────────────────────────────────────────────────
export const blockedEntities = mysqlTable("blocked_entities", {
  id: int("id").autoincrement().primaryKey(),
  // One of ipAddress or userId must be set
  ipAddress: varchar("ipAddress", { length: 64 }),
  userId: int("userId"),
  openId: varchar("openId", { length: 64 }),
  reason: text("reason"),
  blockedUntil: timestamp("blockedUntil"), // null = permanent
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export type BlockedEntity = typeof blockedEntities.$inferSelect;
export type InsertBlockedEntity = typeof blockedEntities.$inferInsert;

// ─── Core Memory (AI Companion) ───────────────────────────────────────────────
// Per-user persistent AI memory profile. One row per user.
// Lightweight metadata only — no video bytes, no raw transcripts.
export const coreMemories = mysqlTable("core_memories", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().unique(),
  niche: text("niche"),
  brandVoice: text("brandVoice"),
  targetAudience: text("targetAudience"),
  contentGoals: text("contentGoals"),
  preferredFormats: text("preferredFormats"),       // CSV: "hook-story-cta,listicle"
  avoidTopics: text("avoidTopics"),                 // CSV of topics to avoid
  topPerformingThemes: text("topPerformingThemes"), // AI-updated after each post
  customContext: text("customContext"),              // Free-form notes from user
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export type CoreMemory = typeof coreMemories.$inferSelect;
export type InsertCoreMemory = typeof coreMemories.$inferInsert;

// ─── Chat Messages (AI Companion) ─────────────────────────────────────────────
// Persistent AI chat companion conversation history per user.
// Text only — no media blobs. TTL-pruned to last 200 messages per user.
export const chatMessages = mysqlTable("chat_messages", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  role: mysqlEnum("role", ["user", "assistant"]).notNull(),
  content: text("content").notNull(),
  contextUsed: text("contextUsed"), // JSON snapshot of memory context injected
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export type ChatMessage = typeof chatMessages.$inferSelect;
export type InsertChatMessage = typeof chatMessages.$inferInsert;
