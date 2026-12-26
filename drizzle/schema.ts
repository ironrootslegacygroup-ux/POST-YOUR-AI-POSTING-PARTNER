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
  // Cached Stripe-confirmed tier; free = no active subscription. See server/billing.ts
  tier: mysqlEnum("tier", ["free", "starter", "pro"]).default("free").notNull(),
  onboardingCompleted: boolean("onboardingCompleted").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
  stripeCustomerId: varchar("stripeCustomerId", { length: 255 }),
  stripeSubscriptionId: varchar("stripeSubscriptionId", { length: 255 }),
  subscriptionStatus: varchar("subscriptionStatus", { length: 32 }),
  subscriptionPeriodEnd: timestamp("subscriptionPeriodEnd"),
  subscriptionCheckedAt: timestamp("subscriptionCheckedAt"),
  editMonth: varchar("editMonth", { length: 7 }),
  editCount: int("editCount").default(0).notNull(),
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
    "failed",
  ]).default("generating").notNull(),
  rejectionReason: text("rejectionReason"),
  regenerationPrompt: text("regenerationPrompt"),
  generationPrompt: text("generationPrompt"),
  generationMetadata: json("generationMetadata").$type<Record<string, unknown>>(),
  targetPlatforms: json("targetPlatforms").$type<string[]>(),
  platformVersion: varchar("platformVersion", { length: 16 }), // "tiktok" | "reels" (Reels/Facebook); null = legacy single
  pairDraftId: int("pairDraftId"), // the other platform version of the same edit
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
  externalId: varchar("externalId", { length: 128 }), // platform account id (IG business id / TikTok open_id)
  pageId: varchar("pageId", { length: 64 }),          // Meta: Page that owns the IG business account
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
  connectionId: int("connectionId"),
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
  brandIntelligence: text("brandIntelligence"),      // JSON: { businesses[], historicalBest, viralBenchmark, contentGap, benchmarkUpdatedAt, handles[] }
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


// ─── Virality Core (P6) — shared permanent ruleset of what always works ───────
export const viralityCoreRules = mysqlTable("virality_core_rules", {
  id: int("id").autoincrement().primaryKey(),
  rule: text("rule").notNull(),
  category: varchar("category", { length: 64 }), // hook | pacing | caption | length | trend | format
  weight: int("weight").default(50).notNull(),
  source: mysqlEnum("source", ["core", "evolved"]).default("core").notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});
export type ViralityCoreRule = typeof viralityCoreRules.$inferSelect;
export type InsertViralityCoreRule = typeof viralityCoreRules.$inferInsert;

// Self-evolving scan output — reviewable proposed upgrades to the core.
export const viralityProposals = mysqlTable("virality_proposals", {
  id: int("id").autoincrement().primaryKey(),
  title: varchar("title", { length: 512 }).notNull(),
  rationale: text("rationale"),
  proposedRule: text("proposedRule").notNull(),
  category: varchar("category", { length: 64 }),
  competitorSignal: text("competitorSignal"),
  status: mysqlEnum("status", ["pending", "applied", "dismissed"]).default("pending").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  reviewedAt: timestamp("reviewedAt"),
});
export type ViralityProposal = typeof viralityProposals.$inferSelect;
export type InsertViralityProposal = typeof viralityProposals.$inferInsert;

// ─── Web Push Subscriptions (P3) ──────────────────────────────────────────────
export const pushSubscriptions = mysqlTable("push_subscriptions", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  endpoint: text("endpoint").notNull(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export type PushSubscription = typeof pushSubscriptions.$inferSelect;
export type InsertPushSubscription = typeof pushSubscriptions.$inferInsert;

// ─── Virality Engine change log (what changed, why, and the active rule ids before/after for undo) ──
export const engineChanges = mysqlTable("engine_changes", {
  id: int("id").autoincrement().primaryKey(),
  kind: mysqlEnum("kind", ["proposal", "weekly_rewrite", "undo"]).notNull(),
  summary: varchar("summary", { length: 300 }).notNull(),
  reason: text("reason").notNull(),
  before: text("before").notNull(),
  after: text("after").notNull(),
  undoneAt: timestamp("undoneAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

// ─── In-app notifications (mirrored to Web Push) ──────────────────────────────
export const notifications = mysqlTable("notifications", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  kind: mysqlEnum("kind", ["ready", "processing_failed", "publish_failed", "upload_failed", "info"]).default("info").notNull(),
  title: varchar("title", { length: 160 }).notNull(),
  body: text("body").notNull(),
  url: varchar("url", { length: 500 }),
  read: boolean("read").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export type AppNotification = typeof notifications.$inferSelect;

// ─── Passive Capture Sources (P2 Mode 2) ──────────────────────────────────────
export const captureSources = mysqlTable("capture_sources", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  sourceType: mysqlEnum("sourceType", ["gopro", "glasses", "ip_camera", "livestream", "security", "phone_camera", "webcam", "other"]).notNull(),
  label: varchar("label", { length: 255 }),
  streamUrl: text("streamUrl"),
  status: mysqlEnum("status", ["connected", "monitoring", "paused", "recording", "error"]).default("connected").notNull(),
  connection: mysqlEnum("connection", ["url", "device", "upload"]).default("url").notNull(),
  mode: mysqlEnum("mode", ["continuous", "session"]).default("session").notNull(),
  lastError: text("lastError"),
  lastSeenAt: timestamp("lastSeenAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});
export type CaptureSource = typeof captureSources.$inferSelect;

/** One live capture run. data = { scores, events, consumed, parts } (compact). */
export const captureSessions = mysqlTable("capture_sessions", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  sourceId: int("sourceId").notNull(),
  mode: mysqlEnum("mode", ["continuous", "session"]).notNull(),
  status: mysqlEnum("status", ["recording", "stopped", "awaiting_save", "editing", "done", "failed"]).default("recording").notNull(),
  segmentCount: int("segmentCount").default(0).notNull(),
  data: json("data"),
  originalKey: varchar("originalKey", { length: 512 }),
  error: text("error"),
  startedAt: timestamp("startedAt").defaultNow().notNull(),
  endedAt: timestamp("endedAt"),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});
export type CaptureSession = typeof captureSessions.$inferSelect;
export type InsertCaptureSource = typeof captureSources.$inferInsert;

// ─── Post performance (POST-created vs other posts, linked to editing choices) ─
export const postPerformance = mysqlTable("post_performance", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  draftId: int("draftId"),
  platform: varchar("platform", { length: 32 }).notNull(),
  connectionId: int("connectionId"),
  externalPostId: varchar("externalPostId", { length: 128 }),
  createdByPost: boolean("createdByPost").default(true).notNull(),
  business: varchar("business", { length: 255 }),
  editChoices: text("editChoices"),
  metrics: text("metrics"),
  metricsStatus: varchar("metricsStatus", { length: 64 }).default("pending").notNull(),
  caption: text("caption"),
  mediaType: varchar("mediaType", { length: 32 }),
  postedAt: timestamp("postedAt").defaultNow().notNull(),
  fetchedAt: timestamp("fetchedAt"),
});


// Personal profile built by Profile Scan (step 1): style, baselines, goals.
export const creatorProfiles = mysqlTable("creator_profiles", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().unique(),
  platform: varchar("platform", { length: 64 }).notNull().default("instagram"),
  handle: varchar("handle", { length: 255 }),
  sampleSize: int("sampleSize").notNull().default(0),
  profileData: text("profileData"),
  lastScannedAt: timestamp("lastScannedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});
export type CreatorProfile = typeof creatorProfiles.$inferSelect;
export type InsertCreatorProfile = typeof creatorProfiles.$inferInsert;

// ─── Real competitor scan, niche-agnostic (2026-12-22) ─────────────────────
// Food is only the first seeded niche. Any creator-selected niche string is
// slugified into `niches` with no code change. Scan output lands in measured
// metric rows + TESTING candidates only; promotion to core is gated in
// server/competitorScan.ts (measured evidence + viralityRuleAudit classifier).
export const niches = mysqlTable("niches", {
  id: int("id").autoincrement().primaryKey(),
  slug: varchar("slug", { length: 80 }).notNull().unique(),
  name: varchar("name", { length: 120 }).notNull(),
  description: text("description"),
  isSeed: boolean("isSeed").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export const creatorNiches = mysqlTable("creator_niches", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  nicheId: int("nicheId").notNull(),
  isPrimary: boolean("isPrimary").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export const nicheCompetitorAccounts = mysqlTable("niche_competitor_accounts", {
  id: int("id").autoincrement().primaryKey(),
  nicheId: int("nicheId").notNull(),
  platform: mysqlEnum("platform", ["instagram", "tiktok", "youtube", "manual"]).notNull(),
  handle: varchar("handle", { length: 120 }).notNull(),
  url: varchar("url", { length: 500 }),
  addedByUserId: int("addedByUserId"),
  origin: mysqlEnum("origin", ["seed", "discovered", "manual"]).default("manual").notNull(),
  discoverySource: mysqlEnum("discoverySource", ["starter", "youtube_search", "youtube_trending", "instagram_hashtag", "manual"]).default("manual").notNull(),
  discoveryScore: int("discoveryScore").default(0).notNull(),
  scanCount: int("scanCount").default(0).notNull(),
  trackingTier: mysqlEnum("trackingTier", ["daily", "weekly", "monthly"]).default("daily").notNull(),
  outlierCount: int("outlierCount").default(0).notNull(),
  repeatStrongCount: int("repeatStrongCount").default(0).notNull(),
  promotedAt: timestamp("promotedAt"),
  firstSeenAt: timestamp("firstSeenAt").defaultNow().notNull(),
  status: mysqlEnum("status", ["watching", "paused", "removed"]).default("watching").notNull(),
  lastScannedAt: timestamp("lastScannedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export const nicheHashtags = mysqlTable("niche_hashtags", {
  id: int("id").autoincrement().primaryKey(),
  nicheId: int("nicheId").notNull(),
  hashtag: varchar("hashtag", { length: 120 }).notNull(),
  addedByUserId: int("addedByUserId"),
  status: mysqlEnum("status", ["watching", "paused", "removed"]).default("watching").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export const competitorApps = mysqlTable("competitor_apps", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 160 }).notNull(),
  url: varchar("url", { length: 500 }),
  nicheId: int("nicheId"), // null = cross-niche app
  notes: text("notes"),
  status: mysqlEnum("status", ["watching", "paused", "removed"]).default("watching").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export const competitorScanRuns = mysqlTable("competitor_scan_runs", {
  id: int("id").autoincrement().primaryKey(),
  nicheId: int("nicheId").notNull(),
  source: mysqlEnum("source", ["ig_business_discovery", "ig_hashtag", "tiktok_manual", "manual"]).notNull(),
  accountHandle: varchar("accountHandle", { length: 120 }),
  hashtag: varchar("hashtag", { length: 120 }),
  requestedByUserId: int("requestedByUserId"),
  status: mysqlEnum("status", ["running", "complete", "failed", "disabled"]).default("running").notNull(),
  mediaCount: int("mediaCount").default(0).notNull(),
  cycleKind: mysqlEnum("cycleKind", ["daily", "weekly", "monthly"]),
  cycleKey: varchar("cycleKey", { length: 16 }),
  origin: mysqlEnum("origin", ["seed", "discovered", "manual"]),
  isRepeatFromPreviousCycle: boolean("isRepeatFromPreviousCycle").default(false).notNull(),
  error: text("error"),
  startedAt: timestamp("startedAt").defaultNow().notNull(),
  finishedAt: timestamp("finishedAt"),
});
export const competitorMediaMetrics = mysqlTable("competitor_media_metrics", {
  id: int("id").autoincrement().primaryKey(),
  runId: int("runId").notNull(),
  nicheId: int("nicheId").notNull(),
  platform: varchar("platform", { length: 32 }).notNull(),
  accountHandle: varchar("accountHandle", { length: 120 }).notNull(),
  mediaId: varchar("mediaId", { length: 191 }),
  permalink: varchar("permalink", { length: 500 }),
  mediaType: varchar("mediaType", { length: 64 }),
  caption: text("caption"),
  postedAt: timestamp("postedAt"),
  likeCount: int("likeCount"),
  commentsCount: int("commentsCount"),
  viewCount: int("viewCount"), // null when the API does not expose it; never guessed
  followersCount: int("followersCount"),
  source: varchar("source", { length: 64 }).notNull(),
  scannedAt: timestamp("scannedAt").defaultNow().notNull(),
  engagementScore: int("engagementScore"),
  accountMedianEngagement: int("accountMedianEngagement"),
  nicheMedianEngagement: int("nicheMedianEngagement"),
  accountMultiplierX100: int("accountMultiplierX100"),
  nicheMultiplierX100: int("nicheMultiplierX100"),
  isOutlier: boolean("isOutlier").default(false).notNull(),
  isStrong: boolean("isStrong").default(false).notNull(),
  raw: json("raw"),
});
export const testingRuleCandidates = mysqlTable("testing_rule_candidates", {
  id: int("id").autoincrement().primaryKey(),
  nicheId: int("nicheId"), // null = pooled cross-niche candidate
  rule: text("rule").notNull(),
  category: varchar("category", { length: 64 }).default("format").notNull(),
  evidence: json("evidence"), // {mediaCount, accountCount, nicheCount, runIds, metricSummary, source, measuredAt}
  status: mysqlEnum("status", ["testing", "promoted", "rejected"]).default("testing").notNull(),
  promotedRuleId: int("promotedRuleId"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});
export const eyesExtractions = mysqlTable("eyes_extractions", {
  id: int("id").autoincrement().primaryKey(),
  mediaMetricId: int("mediaMetricId"),
  nicheId: int("nicheId"),
  accountHandle: varchar("accountHandle", { length: 120 }).notNull(),
  permalink: varchar("permalink", { length: 500 }),
  status: mysqlEnum("status", ["gated", "pending", "completed", "failed"]).default("gated").notNull(),
  hookFirst3s: text("hookFirst3s"),
  pacing: text("pacing"),
  captions: text("captions"),
  payoff: text("payoff"),
  editingMechanics: json("editingMechanics"),
  model: varchar("model", { length: 80 }),
  error: text("error"),
  layer: varchar("layer", { length: 32 }).default("testing").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});
export const profilePatternRollups = mysqlTable("profile_pattern_rollups", {
  id: int("id").autoincrement().primaryKey(),
  nicheId: int("nicheId"),
  accountHandle: varchar("accountHandle", { length: 120 }).notNull(),
  periodKind: mysqlEnum("periodKind", ["weekly", "monthly"]).notNull(),
  periodKey: varchar("periodKey", { length: 16 }).notNull(),
  mediaCount: int("mediaCount").default(0).notNull(),
  outlierCount: int("outlierCount").default(0).notNull(),
  strongCount: int("strongCount").default(0).notNull(),
  avgLikes: int("avgLikes"),
  avgComments: int("avgComments"),
  medianEngagement: int("medianEngagement"),
  followers: int("followers"),
  topPermalink: varchar("topPermalink", { length: 500 }),
  pattern: json("pattern"),
  layer: varchar("layer", { length: 32 }).default("testing").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
