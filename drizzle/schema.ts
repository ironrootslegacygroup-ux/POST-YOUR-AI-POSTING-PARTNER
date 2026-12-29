import { boolean, integer, jsonb, pgEnum, pgTable, serial, text, timestamp, uniqueIndex, varchar } from "drizzle-orm/pg-core";

export const usersRoleEnum = pgEnum("users_role", ["user", "admin", "super_admin"]);
export const usersTierEnum = pgEnum("users_tier", ["free", "starter", "pro"]);
export const videoIngestionsStatusEnum = pgEnum("video_ingestions_status", ["pending", "processing", "ready", "failed"]);
export const videoDraftsStatusEnum = pgEnum("video_drafts_status", [
    "generating",
    "pending_review",
    "approved",
    "rejected",
    "posted",
    "scheduled",
    "failed",
  ]);
export const socialConnectionsPlatformEnum = pgEnum("social_connections_platform", [
    "tiktok",
    "instagram",
    "youtube",
    "facebook",
    "twitter",
    "linkedin",
  ]);
export const scheduledPostsPlatformEnum = pgEnum("scheduled_posts_platform", [
    "tiktok",
    "instagram",
    "youtube",
    "facebook",
    "twitter",
    "linkedin",
  ]);
export const scheduledPostsStatusEnum = pgEnum("scheduled_posts_status", ["pending", "processing", "posted", "failed"]);
export const securityAuditLogsEventTypeEnum = pgEnum("security_audit_logs_event_type", [
    "privilege_escalation_attempt",
    "unauthorized_admin_call",
    "role_spoof_attempt",
    "rate_limit_exceeded",
    "blocked_request",
    "suspicious_payload",
  ]);
export const chatMessagesRoleEnum = pgEnum("chat_messages_role", ["user", "assistant"]);
export const viralityCoreRulesSourceEnum = pgEnum("virality_core_rules_source", ["core", "evolved"]);
export const viralityProposalsStatusEnum = pgEnum("virality_proposals_status", ["pending", "applied", "dismissed"]);
export const engineChangesKindEnum = pgEnum("engine_changes_kind", ["proposal", "weekly_rewrite", "undo"]);
export const notificationsKindEnum = pgEnum("notifications_kind", ["ready", "processing_failed", "publish_failed", "upload_failed", "info"]);
export const captureSourcesSourceTypeEnum = pgEnum("capture_sources_source_type", ["gopro", "glasses", "ip_camera", "livestream", "security", "phone_camera", "webcam", "other"]);
export const captureSourcesStatusEnum = pgEnum("capture_sources_status", ["connected", "monitoring", "paused", "recording", "error"]);
export const captureSourcesConnectionEnum = pgEnum("capture_sources_connection", ["url", "device", "upload"]);
export const captureSourcesModeEnum = pgEnum("capture_sources_mode", ["continuous", "session"]);
export const captureSessionsModeEnum = pgEnum("capture_sessions_mode", ["continuous", "session"]);
export const captureSessionsStatusEnum = pgEnum("capture_sessions_status", ["recording", "stopped", "awaiting_save", "editing", "done", "failed"]);
export const nicheCompetitorAccountsPlatformEnum = pgEnum("niche_competitor_accounts_platform", ["instagram", "tiktok", "youtube", "manual"]);
export const nicheCompetitorAccountsOriginEnum = pgEnum("niche_competitor_accounts_origin", ["seed", "discovered", "manual"]);
export const nicheCompetitorAccountsDiscoverySourceEnum = pgEnum("niche_competitor_accounts_discovery_source", ["starter", "youtube_search", "youtube_trending", "instagram_hashtag", "manual"]);
export const nicheCompetitorAccountsTrackingTierEnum = pgEnum("niche_competitor_accounts_tracking_tier", ["daily", "weekly", "monthly"]);
export const nicheCompetitorAccountsStatusEnum = pgEnum("niche_competitor_accounts_status", ["watching", "paused", "removed"]);
export const nicheHashtagsStatusEnum = pgEnum("niche_hashtags_status", ["watching", "paused", "removed"]);
export const competitorAppsStatusEnum = pgEnum("competitor_apps_status", ["watching", "paused", "removed"]);
export const competitorScanRunsSourceEnum = pgEnum("competitor_scan_runs_source", ["ig_business_discovery", "ig_hashtag", "tiktok_manual", "manual"]);
export const competitorScanRunsStatusEnum = pgEnum("competitor_scan_runs_status", ["running", "complete", "failed", "disabled"]);
export const competitorScanRunsCycleKindEnum = pgEnum("competitor_scan_runs_cycle_kind", ["daily", "weekly", "monthly"]);
export const competitorScanRunsOriginEnum = pgEnum("competitor_scan_runs_origin", ["seed", "discovered", "manual"]);
export const testingRuleCandidatesStatusEnum = pgEnum("testing_rule_candidates_status", ["testing", "promoted", "rejected"]);
export const eyesExtractionsStatusEnum = pgEnum("eyes_extractions_status", ["gated", "pending", "completed", "failed"]);
export const profilePatternRollupsPeriodKindEnum = pgEnum("profile_pattern_rollups_period_kind", ["weekly", "monthly"]);

// ─── Users ────────────────────────────────────────────────────────────────────
export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  // super_admin: unlimited lifetime access, bypasses all tier/credit gates
  role: usersRoleEnum("role").default("user").notNull(),
  // Cached Stripe-confirmed tier; free = no active subscription. See server/billing.ts
  tier: usersTierEnum("tier").default("free").notNull(),
  onboardingCompleted: boolean("onboardingCompleted").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().$onUpdate(() => new Date()).notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
  stripeCustomerId: varchar("stripeCustomerId", { length: 255 }),
  stripeSubscriptionId: varchar("stripeSubscriptionId", { length: 255 }),
  subscriptionStatus: varchar("subscriptionStatus", { length: 32 }),
  subscriptionPeriodEnd: timestamp("subscriptionPeriodEnd"),
  subscriptionCheckedAt: timestamp("subscriptionCheckedAt"),
  editMonth: varchar("editMonth", { length: 7 }),
  editCount: integer("editCount").default(0).notNull(), chatMonth: varchar("chatMonth", { length: 7 }), chatCount: integer("chatCount").default(0).notNull(), chatBonus: integer("chatBonus").default(0).notNull(), editBonus: integer("editBonus").default(0).notNull(),
});

export type User = typeof users.$inferSelect;

// One row per credited Stripe pack checkout; unique session id makes webhook retries idempotent.
export const packPurchases = pgTable("pack_purchases", {
  id: serial("id").primaryKey(),
  stripeSessionId: varchar("stripeSessionId", { length: 255 }).notNull().unique(),
  userId: integer("userId").notNull(),
  packId: varchar("packId", { length: 32 }).notNull(),
  kind: varchar("kind", { length: 8 }).notNull(),
  qty: integer("qty").notNull(),
  amountCents: integer("amountCents").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export type PackPurchase = typeof packPurchases.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

// ─── Brand Profiles ───────────────────────────────────────────────────────────
export const brandProfiles = pgTable("brand_profiles", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  niche: varchar("niche", { length: 255 }),
  brandVoice: text("brandVoice"),
  targetAudience: text("targetAudience"),
  contentGoals: text("contentGoals"),
  platformPreferences: jsonb("platformPreferences").$type<string[]>(),
  styleKeywords: text("styleKeywords"),
  competitorHandles: text("competitorHandles"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().$onUpdate(() => new Date()).notNull(),
});

export type BrandProfile = typeof brandProfiles.$inferSelect;
export type InsertBrandProfile = typeof brandProfiles.$inferInsert;

// ─── Video Ingestions ─────────────────────────────────────────────────────────
export const videoIngestions = pgTable("video_ingestions", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  originalFileName: varchar("originalFileName", { length: 512 }),
  fileKey: varchar("fileKey", { length: 1024 }),
  fileUrl: text("fileUrl"),
  fileSizeBytes: integer("fileSizeBytes"),
  mimeType: varchar("mimeType", { length: 128 }),
  durationSeconds: integer("durationSeconds"),
  deviceSource: varchar("deviceSource", { length: 255 }),
  status: videoIngestionsStatusEnum("status").default("pending").notNull(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().$onUpdate(() => new Date()).notNull(),
});

export type VideoIngestion = typeof videoIngestions.$inferSelect;
export type InsertVideoIngestion = typeof videoIngestions.$inferInsert;

// ─── Video Drafts ─────────────────────────────────────────────────────────────
export const videoDrafts = pgTable("video_drafts", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  ingestionId: integer("ingestionId"),
  title: varchar("title", { length: 512 }),
  script: text("script"),
  caption: text("caption"),
  hashtags: text("hashtags"),
  hookLine: text("hookLine"),
  callToAction: text("callToAction"),
  thumbnailKey: varchar("thumbnailKey", { length: 1024 }),
  thumbnailUrl: text("thumbnailUrl"),
  status: videoDraftsStatusEnum("status").default("generating").notNull(),
  rejectionReason: text("rejectionReason"),
  regenerationPrompt: text("regenerationPrompt"),
  generationPrompt: text("generationPrompt"),
  generationMetadata: jsonb("generationMetadata").$type<Record<string, unknown>>(),
  targetPlatforms: jsonb("targetPlatforms").$type<string[]>(),
  platformVersion: varchar("platformVersion", { length: 16 }), // "tiktok" | "reels" (Reels/Facebook); null = legacy single
  pairDraftId: integer("pairDraftId"), // the other platform version of the same edit
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().$onUpdate(() => new Date()).notNull(),
});

export type VideoDraft = typeof videoDrafts.$inferSelect;
export type InsertVideoDraft = typeof videoDrafts.$inferInsert;

// ─── Social Platform Connections ──────────────────────────────────────────────
export const socialConnections = pgTable("social_connections", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  platform: socialConnectionsPlatformEnum("platform").notNull(),
  accountHandle: varchar("accountHandle", { length: 255 }),
  accountName: varchar("accountName", { length: 255 }),
  externalId: varchar("externalId", { length: 128 }), // platform account id (IG business id / TikTok open_id)
  pageId: varchar("pageId", { length: 64 }),          // Meta: Page that owns the IG business account
  accessToken: text("accessToken"),
  refreshToken: text("refreshToken"),
  tokenExpiresAt: timestamp("tokenExpiresAt"),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().$onUpdate(() => new Date()).notNull(),
});

export type SocialConnection = typeof socialConnections.$inferSelect;
export type InsertSocialConnection = typeof socialConnections.$inferInsert;

// ─── Scheduled Posts ──────────────────────────────────────────────────────────
export const scheduledPosts = pgTable("scheduled_posts", {
  connectionId: integer("connectionId"),
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  draftId: integer("draftId").notNull(),
  platform: scheduledPostsPlatformEnum("platform").notNull(),
  scheduledAt: timestamp("scheduledAt").notNull(),
  status: scheduledPostsStatusEnum("status").default("pending").notNull(),
  errorMessage: text("errorMessage"),
  scheduleCronTaskUid: varchar("scheduleCronTaskUid", { length: 65 }),
  postedAt: timestamp("postedAt"),
  platformPostId: varchar("platformPostId", { length: 512 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().$onUpdate(() => new Date()).notNull(),
});

export type ScheduledPost = typeof scheduledPosts.$inferSelect;
export type InsertScheduledPost = typeof scheduledPosts.$inferInsert;

// ─── Post Analytics ───────────────────────────────────────────────────────────
export const postAnalytics = pgTable("post_analytics", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  draftId: integer("draftId").notNull(),
  platform: varchar("platform", { length: 64 }).notNull(),
  platformPostId: varchar("platformPostId", { length: 512 }),
  views: integer("views").default(0).notNull(),
  likes: integer("likes").default(0).notNull(),
  comments: integer("comments").default(0).notNull(),
  shares: integer("shares").default(0).notNull(),
  clicks: integer("clicks").default(0).notNull(),
  reach: integer("reach").default(0).notNull(),
  engagementRate: text("engagementRate"),
  fetchedAt: timestamp("fetchedAt").defaultNow().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type PostAnalytic = typeof postAnalytics.$inferSelect;
export type InsertPostAnalytic = typeof postAnalytics.$inferInsert;

// ─── Shopify Connections (Top Tier) ───────────────────────────────────────────
export const shopifyConnections = pgTable("shopify_connections", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull().unique(),
  shopDomain: varchar("shopDomain", { length: 512 }).notNull(),
  accessToken: text("accessToken"),
  isActive: boolean("isActive").default(true).notNull(),
  lastSyncedAt: timestamp("lastSyncedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().$onUpdate(() => new Date()).notNull(),
});

export type ShopifyConnection = typeof shopifyConnections.$inferSelect;
export type InsertShopifyConnection = typeof shopifyConnections.$inferInsert;

// ─── Products (synced from Shopify) ───────────────────────────────────────────
export const products = pgTable("products", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  shopifyProductId: varchar("shopifyProductId", { length: 255 }).notNull(),
  title: varchar("title", { length: 512 }).notNull(),
  description: text("description"),
  price: varchar("price", { length: 64 }),
  imageUrl: text("imageUrl"),
  productUrl: text("productUrl"),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().$onUpdate(() => new Date()).notNull(),
});

export type Product = typeof products.$inferSelect;
export type InsertProduct = typeof products.$inferInsert;

// ─── Product Tags (linking products to video drafts) ──────────────────────────
export const productTags = pgTable("product_tags", {
  id: serial("id").primaryKey(),
  draftId: integer("draftId").notNull(),
  productId: integer("productId").notNull(),
  userId: integer("userId").notNull(),
  displayPosition: jsonb("displayPosition").$type<{ x: number; y: number; timestamp: number }>(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type ProductTag = typeof productTags.$inferSelect;
export type InsertProductTag = typeof productTags.$inferInsert;
// ─── Security Audit Logs ──────────────────────────────────────────────────────
export const securityAuditLogs = pgTable("security_audit_logs", {
  id: serial("id").primaryKey(),
  // null = unauthenticated attacker
  userId: integer("userId"),
  openId: varchar("openId", { length: 64 }),
  ipAddress: varchar("ipAddress", { length: 64 }),
  userAgent: text("userAgent"),
  eventType: securityAuditLogsEventTypeEnum("eventType").notNull(),
  endpoint: varchar("endpoint", { length: 512 }),
  payload: jsonb("payload").$type<Record<string, unknown>>(),
  blocked: boolean("blocked").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export type SecurityAuditLog = typeof securityAuditLogs.$inferSelect;
export type InsertSecurityAuditLog = typeof securityAuditLogs.$inferInsert;

// ─── Blocked IPs / Accounts ───────────────────────────────────────────────────
export const blockedEntities = pgTable("blocked_entities", {
  id: serial("id").primaryKey(),
  // One of ipAddress or userId must be set
  ipAddress: varchar("ipAddress", { length: 64 }),
  userId: integer("userId"),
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
export const coreMemories = pgTable("core_memories", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull().unique(),
  niche: text("niche"),
  brandVoice: text("brandVoice"),
  targetAudience: text("targetAudience"),
  contentGoals: text("contentGoals"),
  preferredFormats: text("preferredFormats"),       // CSV: "hook-story-cta,listicle"
  avoidTopics: text("avoidTopics"),                 // CSV of topics to avoid
  topPerformingThemes: text("topPerformingThemes"), // AI-updated after each post
  customContext: text("customContext"),              // Free-form notes from user
  brandIntelligence: text("brandIntelligence"),      // JSON: { businesses[], historicalBest, viralBenchmark, contentGap, benchmarkUpdatedAt, handles[] }
  updatedAt: timestamp("updatedAt").defaultNow().$onUpdate(() => new Date()).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export type CoreMemory = typeof coreMemories.$inferSelect;
export type InsertCoreMemory = typeof coreMemories.$inferInsert;

// ─── Chat Messages (AI Companion) ─────────────────────────────────────────────
// Persistent AI chat companion conversation history per user.
// Text only — no media blobs. TTL-pruned to last 200 messages per user.
export const chatMessages = pgTable("chat_messages", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  role: chatMessagesRoleEnum("role").notNull(),
  content: text("content").notNull(),
  contextUsed: text("contextUsed"), // JSON snapshot of memory context injected
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export type ChatMessage = typeof chatMessages.$inferSelect;
export type InsertChatMessage = typeof chatMessages.$inferInsert;


// ─── Virality Core (P6) — shared permanent ruleset of what always works ───────
export const viralityCoreRules = pgTable("virality_core_rules", {
  id: serial("id").primaryKey(),
  rule: text("rule").notNull(),
  category: varchar("category", { length: 64 }), // hook | pacing | caption | length | trend | format
  weight: integer("weight").default(50).notNull(),
  source: viralityCoreRulesSourceEnum("source").default("core").notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().$onUpdate(() => new Date()).notNull(),
});
export type ViralityCoreRule = typeof viralityCoreRules.$inferSelect;
export type InsertViralityCoreRule = typeof viralityCoreRules.$inferInsert;

// Self-evolving scan output — reviewable proposed upgrades to the core.
export const viralityProposals = pgTable("virality_proposals", {
  id: serial("id").primaryKey(),
  title: varchar("title", { length: 512 }).notNull(),
  rationale: text("rationale"),
  proposedRule: text("proposedRule").notNull(),
  category: varchar("category", { length: 64 }),
  competitorSignal: text("competitorSignal"),
  status: viralityProposalsStatusEnum("status").default("pending").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  reviewedAt: timestamp("reviewedAt"),
});
export type ViralityProposal = typeof viralityProposals.$inferSelect;
export type InsertViralityProposal = typeof viralityProposals.$inferInsert;

// ─── Web Push Subscriptions (P3) ──────────────────────────────────────────────
export const pushSubscriptions = pgTable("push_subscriptions", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  endpoint: text("endpoint").notNull(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export type PushSubscription = typeof pushSubscriptions.$inferSelect;
export type InsertPushSubscription = typeof pushSubscriptions.$inferInsert;

// ─── Virality Engine change log (what changed, why, and the active rule ids before/after for undo) ──
export const engineChanges = pgTable("engine_changes", {
  id: serial("id").primaryKey(),
  kind: engineChangesKindEnum("kind").notNull(),
  summary: varchar("summary", { length: 300 }).notNull(),
  reason: text("reason").notNull(),
  before: text("before").notNull(),
  after: text("after").notNull(),
  undoneAt: timestamp("undoneAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

// ─── In-app notifications (mirrored to Web Push) ──────────────────────────────
export const notifications = pgTable("notifications", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  kind: notificationsKindEnum("kind").default("info").notNull(),
  title: varchar("title", { length: 160 }).notNull(),
  body: text("body").notNull(),
  url: varchar("url", { length: 500 }),
  read: boolean("read").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export type AppNotification = typeof notifications.$inferSelect;

// ─── Passive Capture Sources (P2 Mode 2) ──────────────────────────────────────
export const captureSources = pgTable("capture_sources", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  sourceType: captureSourcesSourceTypeEnum("sourceType").notNull(),
  label: varchar("label", { length: 255 }),
  streamUrl: text("streamUrl"),
  status: captureSourcesStatusEnum("status").default("connected").notNull(),
  connection: captureSourcesConnectionEnum("connection").default("url").notNull(),
  mode: captureSourcesModeEnum("mode").default("session").notNull(),
  lastError: text("lastError"),
  lastSeenAt: timestamp("lastSeenAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().$onUpdate(() => new Date()).notNull(),
});
export type CaptureSource = typeof captureSources.$inferSelect;

/** One live capture run. data = { scores, events, consumed, parts } (compact). */
export const captureSessions = pgTable("capture_sessions", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  sourceId: integer("sourceId").notNull(),
  mode: captureSessionsModeEnum("mode").notNull(),
  status: captureSessionsStatusEnum("status").default("recording").notNull(),
  segmentCount: integer("segmentCount").default(0).notNull(),
  data: jsonb("data"),
  originalKey: varchar("originalKey", { length: 512 }),
  error: text("error"),
  startedAt: timestamp("startedAt").defaultNow().notNull(),
  endedAt: timestamp("endedAt"),
  updatedAt: timestamp("updatedAt").defaultNow().$onUpdate(() => new Date()).notNull(),
});
export type CaptureSession = typeof captureSessions.$inferSelect;
export type InsertCaptureSource = typeof captureSources.$inferInsert;

// ─── Post performance (POST-created vs other posts, linked to editing choices) ─
export const postPerformance = pgTable("post_performance", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  draftId: integer("draftId"),
  platform: varchar("platform", { length: 32 }).notNull(),
  connectionId: integer("connectionId"),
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
}, (t) => [uniqueIndex("uq_perf_ext").on(t.userId, t.platform, t.externalPostId)]);


// Personal profile built by Profile Scan (step 1): style, baselines, goals.
export const creatorProfiles = pgTable("creator_profiles", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull().unique(),
  platform: varchar("platform", { length: 64 }).notNull().default("instagram"),
  handle: varchar("handle", { length: 255 }),
  sampleSize: integer("sampleSize").notNull().default(0),
  profileData: text("profileData"),
  lastScannedAt: timestamp("lastScannedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().$onUpdate(() => new Date()).notNull(),
});
export type CreatorProfile = typeof creatorProfiles.$inferSelect;
export type InsertCreatorProfile = typeof creatorProfiles.$inferInsert;

// ─── Real competitor scan, niche-agnostic (2026-12-22) ─────────────────────
// Food is only the first seeded niche. Any creator-selected niche string is
// slugified into `niches` with no code change. Scan output lands in measured
// metric rows + TESTING candidates only; promotion to core is gated in
// server/competitorScan.ts (measured evidence + viralityRuleAudit classifier).
export const niches = pgTable("niches", {
  id: serial("id").primaryKey(),
  slug: varchar("slug", { length: 80 }).notNull().unique(),
  name: varchar("name", { length: 120 }).notNull(),
  description: text("description"),
  isSeed: boolean("isSeed").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export const creatorNiches = pgTable("creator_niches", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  nicheId: integer("nicheId").notNull(),
  isPrimary: boolean("isPrimary").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export const nicheCompetitorAccounts = pgTable("niche_competitor_accounts", {
  id: serial("id").primaryKey(),
  nicheId: integer("nicheId").notNull(),
  platform: nicheCompetitorAccountsPlatformEnum("platform").notNull(),
  handle: varchar("handle", { length: 120 }).notNull(),
  url: varchar("url", { length: 500 }),
  addedByUserId: integer("addedByUserId"),
  origin: nicheCompetitorAccountsOriginEnum("origin").default("manual").notNull(),
  discoverySource: nicheCompetitorAccountsDiscoverySourceEnum("discoverySource").default("manual").notNull(),
  discoveryScore: integer("discoveryScore").default(0).notNull(),
  scanCount: integer("scanCount").default(0).notNull(),
  trackingTier: nicheCompetitorAccountsTrackingTierEnum("trackingTier").default("daily").notNull(),
  outlierCount: integer("outlierCount").default(0).notNull(),
  repeatStrongCount: integer("repeatStrongCount").default(0).notNull(),
  promotedAt: timestamp("promotedAt"),
  firstSeenAt: timestamp("firstSeenAt").defaultNow().notNull(),
  status: nicheCompetitorAccountsStatusEnum("status").default("watching").notNull(),
  lastScannedAt: timestamp("lastScannedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export const nicheHashtags = pgTable("niche_hashtags", {
  id: serial("id").primaryKey(),
  nicheId: integer("nicheId").notNull(),
  hashtag: varchar("hashtag", { length: 120 }).notNull(),
  addedByUserId: integer("addedByUserId"),
  status: nicheHashtagsStatusEnum("status").default("watching").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export const competitorApps = pgTable("competitor_apps", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 160 }).notNull(),
  url: varchar("url", { length: 500 }),
  nicheId: integer("nicheId"), // null = cross-niche app
  notes: text("notes"),
  status: competitorAppsStatusEnum("status").default("watching").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export const competitorScanRuns = pgTable("competitor_scan_runs", {
  id: serial("id").primaryKey(),
  nicheId: integer("nicheId").notNull(),
  source: competitorScanRunsSourceEnum("source").notNull(),
  accountHandle: varchar("accountHandle", { length: 120 }),
  hashtag: varchar("hashtag", { length: 120 }),
  requestedByUserId: integer("requestedByUserId"),
  status: competitorScanRunsStatusEnum("status").default("running").notNull(),
  mediaCount: integer("mediaCount").default(0).notNull(),
  cycleKind: competitorScanRunsCycleKindEnum("cycleKind"),
  cycleKey: varchar("cycleKey", { length: 16 }),
  origin: competitorScanRunsOriginEnum("origin"),
  isRepeatFromPreviousCycle: boolean("isRepeatFromPreviousCycle").default(false).notNull(),
  error: text("error"),
  startedAt: timestamp("startedAt").defaultNow().notNull(),
  finishedAt: timestamp("finishedAt"),
});
export const competitorMediaMetrics = pgTable("competitor_media_metrics", {
  id: serial("id").primaryKey(),
  runId: integer("runId").notNull(),
  nicheId: integer("nicheId").notNull(),
  platform: varchar("platform", { length: 32 }).notNull(),
  accountHandle: varchar("accountHandle", { length: 120 }).notNull(),
  mediaId: varchar("mediaId", { length: 191 }),
  permalink: varchar("permalink", { length: 500 }),
  mediaType: varchar("mediaType", { length: 64 }),
  caption: text("caption"),
  postedAt: timestamp("postedAt"),
  likeCount: integer("likeCount"),
  commentsCount: integer("commentsCount"),
  viewCount: integer("viewCount"), // null when the API does not expose it; never guessed
  followersCount: integer("followersCount"),
  source: varchar("source", { length: 64 }).notNull(),
  scannedAt: timestamp("scannedAt").defaultNow().notNull(),
  engagementScore: integer("engagementScore"),
  accountMedianEngagement: integer("accountMedianEngagement"),
  nicheMedianEngagement: integer("nicheMedianEngagement"),
  accountMultiplierX100: integer("accountMultiplierX100"),
  nicheMultiplierX100: integer("nicheMultiplierX100"),
  isOutlier: boolean("isOutlier").default(false).notNull(),
  isStrong: boolean("isStrong").default(false).notNull(),
  raw: jsonb("raw"),
});
export const testingRuleCandidates = pgTable("testing_rule_candidates", {
  id: serial("id").primaryKey(),
  nicheId: integer("nicheId"), // null = pooled cross-niche candidate
  rule: text("rule").notNull(),
  category: varchar("category", { length: 64 }).default("format").notNull(),
  evidence: jsonb("evidence"), // {mediaCount, accountCount, nicheCount, runIds, metricSummary, source, measuredAt}
  status: testingRuleCandidatesStatusEnum("status").default("testing").notNull(),
  promotedRuleId: integer("promotedRuleId"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().$onUpdate(() => new Date()).notNull(),
});
export const eyesExtractions = pgTable("eyes_extractions", {
  id: serial("id").primaryKey(),
  mediaMetricId: integer("mediaMetricId"),
  nicheId: integer("nicheId"),
  accountHandle: varchar("accountHandle", { length: 120 }).notNull(),
  permalink: varchar("permalink", { length: 500 }),
  status: eyesExtractionsStatusEnum("status").default("gated").notNull(),
  hookFirst3s: text("hookFirst3s"),
  pacing: text("pacing"),
  captions: text("captions"),
  payoff: text("payoff"),
  editingMechanics: jsonb("editingMechanics"),
  model: varchar("model", { length: 80 }),
  error: text("error"),
  layer: varchar("layer", { length: 32 }).default("testing").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().$onUpdate(() => new Date()).notNull(),
});
export const profilePatternRollups = pgTable("profile_pattern_rollups", {
  id: serial("id").primaryKey(),
  nicheId: integer("nicheId"),
  accountHandle: varchar("accountHandle", { length: 120 }).notNull(),
  periodKind: profilePatternRollupsPeriodKindEnum("periodKind").notNull(),
  periodKey: varchar("periodKey", { length: 16 }).notNull(),
  mediaCount: integer("mediaCount").default(0).notNull(),
  outlierCount: integer("outlierCount").default(0).notNull(),
  strongCount: integer("strongCount").default(0).notNull(),
  avgLikes: integer("avgLikes"),
  avgComments: integer("avgComments"),
  medianEngagement: integer("medianEngagement"),
  followers: integer("followers"),
  topPermalink: varchar("topPermalink", { length: 500 }),
  pattern: jsonb("pattern"),
  layer: varchar("layer", { length: 32 }).default("testing").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
