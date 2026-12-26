CREATE TYPE "public"."capture_sessions_mode" AS ENUM('continuous', 'session');--> statement-breakpoint
CREATE TYPE "public"."capture_sessions_status" AS ENUM('recording', 'stopped', 'awaiting_save', 'editing', 'done', 'failed');--> statement-breakpoint
CREATE TYPE "public"."capture_sources_connection" AS ENUM('url', 'device', 'upload');--> statement-breakpoint
CREATE TYPE "public"."capture_sources_mode" AS ENUM('continuous', 'session');--> statement-breakpoint
CREATE TYPE "public"."capture_sources_source_type" AS ENUM('gopro', 'glasses', 'ip_camera', 'livestream', 'security', 'phone_camera', 'webcam', 'other');--> statement-breakpoint
CREATE TYPE "public"."capture_sources_status" AS ENUM('connected', 'monitoring', 'paused', 'recording', 'error');--> statement-breakpoint
CREATE TYPE "public"."chat_messages_role" AS ENUM('user', 'assistant');--> statement-breakpoint
CREATE TYPE "public"."competitor_apps_status" AS ENUM('watching', 'paused', 'removed');--> statement-breakpoint
CREATE TYPE "public"."competitor_scan_runs_cycle_kind" AS ENUM('daily', 'weekly', 'monthly');--> statement-breakpoint
CREATE TYPE "public"."competitor_scan_runs_origin" AS ENUM('seed', 'discovered', 'manual');--> statement-breakpoint
CREATE TYPE "public"."competitor_scan_runs_source" AS ENUM('ig_business_discovery', 'ig_hashtag', 'tiktok_manual', 'manual');--> statement-breakpoint
CREATE TYPE "public"."competitor_scan_runs_status" AS ENUM('running', 'complete', 'failed', 'disabled');--> statement-breakpoint
CREATE TYPE "public"."engine_changes_kind" AS ENUM('proposal', 'weekly_rewrite', 'undo');--> statement-breakpoint
CREATE TYPE "public"."eyes_extractions_status" AS ENUM('gated', 'pending', 'completed', 'failed');--> statement-breakpoint
CREATE TYPE "public"."niche_competitor_accounts_discovery_source" AS ENUM('starter', 'youtube_search', 'youtube_trending', 'instagram_hashtag', 'manual');--> statement-breakpoint
CREATE TYPE "public"."niche_competitor_accounts_origin" AS ENUM('seed', 'discovered', 'manual');--> statement-breakpoint
CREATE TYPE "public"."niche_competitor_accounts_platform" AS ENUM('instagram', 'tiktok', 'youtube', 'manual');--> statement-breakpoint
CREATE TYPE "public"."niche_competitor_accounts_status" AS ENUM('watching', 'paused', 'removed');--> statement-breakpoint
CREATE TYPE "public"."niche_competitor_accounts_tracking_tier" AS ENUM('daily', 'weekly', 'monthly');--> statement-breakpoint
CREATE TYPE "public"."niche_hashtags_status" AS ENUM('watching', 'paused', 'removed');--> statement-breakpoint
CREATE TYPE "public"."notifications_kind" AS ENUM('ready', 'processing_failed', 'publish_failed', 'upload_failed', 'info');--> statement-breakpoint
CREATE TYPE "public"."profile_pattern_rollups_period_kind" AS ENUM('weekly', 'monthly');--> statement-breakpoint
CREATE TYPE "public"."scheduled_posts_platform" AS ENUM('tiktok', 'instagram', 'youtube', 'facebook', 'twitter', 'linkedin');--> statement-breakpoint
CREATE TYPE "public"."scheduled_posts_status" AS ENUM('pending', 'processing', 'posted', 'failed');--> statement-breakpoint
CREATE TYPE "public"."security_audit_logs_event_type" AS ENUM('privilege_escalation_attempt', 'unauthorized_admin_call', 'role_spoof_attempt', 'rate_limit_exceeded', 'blocked_request', 'suspicious_payload');--> statement-breakpoint
CREATE TYPE "public"."social_connections_platform" AS ENUM('tiktok', 'instagram', 'youtube', 'facebook', 'twitter', 'linkedin');--> statement-breakpoint
CREATE TYPE "public"."testing_rule_candidates_status" AS ENUM('testing', 'promoted', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."users_role" AS ENUM('user', 'admin', 'super_admin');--> statement-breakpoint
CREATE TYPE "public"."users_tier" AS ENUM('free', 'starter', 'pro');--> statement-breakpoint
CREATE TYPE "public"."video_drafts_status" AS ENUM('generating', 'pending_review', 'approved', 'rejected', 'posted', 'scheduled', 'failed');--> statement-breakpoint
CREATE TYPE "public"."video_ingestions_status" AS ENUM('pending', 'processing', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."virality_core_rules_source" AS ENUM('core', 'evolved');--> statement-breakpoint
CREATE TYPE "public"."virality_proposals_status" AS ENUM('pending', 'applied', 'dismissed');--> statement-breakpoint
CREATE TABLE "blocked_entities" (
	"id" serial PRIMARY KEY NOT NULL,
	"ipAddress" varchar(64),
	"userId" integer,
	"openId" varchar(64),
	"reason" text,
	"blockedUntil" timestamp,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "brand_profiles" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"niche" varchar(255),
	"brandVoice" text,
	"targetAudience" text,
	"contentGoals" text,
	"platformPreferences" jsonb,
	"styleKeywords" text,
	"competitorHandles" text,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "capture_sessions" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"sourceId" integer NOT NULL,
	"mode" "capture_sessions_mode" NOT NULL,
	"status" "capture_sessions_status" DEFAULT 'recording' NOT NULL,
	"segmentCount" integer DEFAULT 0 NOT NULL,
	"data" jsonb,
	"originalKey" varchar(512),
	"error" text,
	"startedAt" timestamp DEFAULT now() NOT NULL,
	"endedAt" timestamp,
	"updatedAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "capture_sources" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"sourceType" "capture_sources_source_type" NOT NULL,
	"label" varchar(255),
	"streamUrl" text,
	"status" "capture_sources_status" DEFAULT 'connected' NOT NULL,
	"connection" "capture_sources_connection" DEFAULT 'url' NOT NULL,
	"mode" "capture_sources_mode" DEFAULT 'session' NOT NULL,
	"lastError" text,
	"lastSeenAt" timestamp,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chat_messages" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"role" "chat_messages_role" NOT NULL,
	"content" text NOT NULL,
	"contextUsed" text,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "competitor_apps" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar(160) NOT NULL,
	"url" varchar(500),
	"nicheId" integer,
	"notes" text,
	"status" "competitor_apps_status" DEFAULT 'watching' NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "competitor_media_metrics" (
	"id" serial PRIMARY KEY NOT NULL,
	"runId" integer NOT NULL,
	"nicheId" integer NOT NULL,
	"platform" varchar(32) NOT NULL,
	"accountHandle" varchar(120) NOT NULL,
	"mediaId" varchar(191),
	"permalink" varchar(500),
	"mediaType" varchar(64),
	"caption" text,
	"postedAt" timestamp,
	"likeCount" integer,
	"commentsCount" integer,
	"viewCount" integer,
	"followersCount" integer,
	"source" varchar(64) NOT NULL,
	"scannedAt" timestamp DEFAULT now() NOT NULL,
	"engagementScore" integer,
	"accountMedianEngagement" integer,
	"nicheMedianEngagement" integer,
	"accountMultiplierX100" integer,
	"nicheMultiplierX100" integer,
	"isOutlier" boolean DEFAULT false NOT NULL,
	"isStrong" boolean DEFAULT false NOT NULL,
	"raw" jsonb
);
--> statement-breakpoint
CREATE TABLE "competitor_scan_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"nicheId" integer NOT NULL,
	"source" "competitor_scan_runs_source" NOT NULL,
	"accountHandle" varchar(120),
	"hashtag" varchar(120),
	"requestedByUserId" integer,
	"status" "competitor_scan_runs_status" DEFAULT 'running' NOT NULL,
	"mediaCount" integer DEFAULT 0 NOT NULL,
	"cycleKind" "competitor_scan_runs_cycle_kind",
	"cycleKey" varchar(16),
	"origin" "competitor_scan_runs_origin",
	"isRepeatFromPreviousCycle" boolean DEFAULT false NOT NULL,
	"error" text,
	"startedAt" timestamp DEFAULT now() NOT NULL,
	"finishedAt" timestamp
);
--> statement-breakpoint
CREATE TABLE "core_memories" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"niche" text,
	"brandVoice" text,
	"targetAudience" text,
	"contentGoals" text,
	"preferredFormats" text,
	"avoidTopics" text,
	"topPerformingThemes" text,
	"customContext" text,
	"brandIntelligence" text,
	"updatedAt" timestamp DEFAULT now() NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "core_memories_userId_unique" UNIQUE("userId")
);
--> statement-breakpoint
CREATE TABLE "creator_niches" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"nicheId" integer NOT NULL,
	"isPrimary" boolean DEFAULT false NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "creator_profiles" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"platform" varchar(64) DEFAULT 'instagram' NOT NULL,
	"handle" varchar(255),
	"sampleSize" integer DEFAULT 0 NOT NULL,
	"profileData" text,
	"lastScannedAt" timestamp,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "creator_profiles_userId_unique" UNIQUE("userId")
);
--> statement-breakpoint
CREATE TABLE "engine_changes" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" "engine_changes_kind" NOT NULL,
	"summary" varchar(300) NOT NULL,
	"reason" text NOT NULL,
	"before" text NOT NULL,
	"after" text NOT NULL,
	"undoneAt" timestamp,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "eyes_extractions" (
	"id" serial PRIMARY KEY NOT NULL,
	"mediaMetricId" integer,
	"nicheId" integer,
	"accountHandle" varchar(120) NOT NULL,
	"permalink" varchar(500),
	"status" "eyes_extractions_status" DEFAULT 'gated' NOT NULL,
	"hookFirst3s" text,
	"pacing" text,
	"captions" text,
	"payoff" text,
	"editingMechanics" jsonb,
	"model" varchar(80),
	"error" text,
	"layer" varchar(32) DEFAULT 'testing' NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "niche_competitor_accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"nicheId" integer NOT NULL,
	"platform" "niche_competitor_accounts_platform" NOT NULL,
	"handle" varchar(120) NOT NULL,
	"url" varchar(500),
	"addedByUserId" integer,
	"origin" "niche_competitor_accounts_origin" DEFAULT 'manual' NOT NULL,
	"discoverySource" "niche_competitor_accounts_discovery_source" DEFAULT 'manual' NOT NULL,
	"discoveryScore" integer DEFAULT 0 NOT NULL,
	"scanCount" integer DEFAULT 0 NOT NULL,
	"trackingTier" "niche_competitor_accounts_tracking_tier" DEFAULT 'daily' NOT NULL,
	"outlierCount" integer DEFAULT 0 NOT NULL,
	"repeatStrongCount" integer DEFAULT 0 NOT NULL,
	"promotedAt" timestamp,
	"firstSeenAt" timestamp DEFAULT now() NOT NULL,
	"status" "niche_competitor_accounts_status" DEFAULT 'watching' NOT NULL,
	"lastScannedAt" timestamp,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "niche_hashtags" (
	"id" serial PRIMARY KEY NOT NULL,
	"nicheId" integer NOT NULL,
	"hashtag" varchar(120) NOT NULL,
	"addedByUserId" integer,
	"status" "niche_hashtags_status" DEFAULT 'watching' NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "niches" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" varchar(80) NOT NULL,
	"name" varchar(120) NOT NULL,
	"description" text,
	"isSeed" boolean DEFAULT false NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "niches_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"kind" "notifications_kind" DEFAULT 'info' NOT NULL,
	"title" varchar(160) NOT NULL,
	"body" text NOT NULL,
	"url" varchar(500),
	"read" boolean DEFAULT false NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "post_analytics" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"draftId" integer NOT NULL,
	"platform" varchar(64) NOT NULL,
	"platformPostId" varchar(512),
	"views" integer DEFAULT 0 NOT NULL,
	"likes" integer DEFAULT 0 NOT NULL,
	"comments" integer DEFAULT 0 NOT NULL,
	"shares" integer DEFAULT 0 NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"reach" integer DEFAULT 0 NOT NULL,
	"engagementRate" text,
	"fetchedAt" timestamp DEFAULT now() NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "post_performance" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"draftId" integer,
	"platform" varchar(32) NOT NULL,
	"connectionId" integer,
	"externalPostId" varchar(128),
	"createdByPost" boolean DEFAULT true NOT NULL,
	"business" varchar(255),
	"editChoices" text,
	"metrics" text,
	"metricsStatus" varchar(64) DEFAULT 'pending' NOT NULL,
	"caption" text,
	"mediaType" varchar(32),
	"postedAt" timestamp DEFAULT now() NOT NULL,
	"fetchedAt" timestamp
);
--> statement-breakpoint
CREATE TABLE "product_tags" (
	"id" serial PRIMARY KEY NOT NULL,
	"draftId" integer NOT NULL,
	"productId" integer NOT NULL,
	"userId" integer NOT NULL,
	"displayPosition" jsonb,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"shopifyProductId" varchar(255) NOT NULL,
	"title" varchar(512) NOT NULL,
	"description" text,
	"price" varchar(64),
	"imageUrl" text,
	"productUrl" text,
	"isActive" boolean DEFAULT true NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "profile_pattern_rollups" (
	"id" serial PRIMARY KEY NOT NULL,
	"nicheId" integer,
	"accountHandle" varchar(120) NOT NULL,
	"periodKind" "profile_pattern_rollups_period_kind" NOT NULL,
	"periodKey" varchar(16) NOT NULL,
	"mediaCount" integer DEFAULT 0 NOT NULL,
	"outlierCount" integer DEFAULT 0 NOT NULL,
	"strongCount" integer DEFAULT 0 NOT NULL,
	"avgLikes" integer,
	"avgComments" integer,
	"medianEngagement" integer,
	"followers" integer,
	"topPermalink" varchar(500),
	"pattern" jsonb,
	"layer" varchar(32) DEFAULT 'testing' NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "push_subscriptions" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scheduled_posts" (
	"connectionId" integer,
	"id" serial PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"draftId" integer NOT NULL,
	"platform" "scheduled_posts_platform" NOT NULL,
	"scheduledAt" timestamp NOT NULL,
	"status" "scheduled_posts_status" DEFAULT 'pending' NOT NULL,
	"errorMessage" text,
	"scheduleCronTaskUid" varchar(65),
	"postedAt" timestamp,
	"platformPostId" varchar(512),
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "security_audit_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" integer,
	"openId" varchar(64),
	"ipAddress" varchar(64),
	"userAgent" text,
	"eventType" "security_audit_logs_event_type" NOT NULL,
	"endpoint" varchar(512),
	"payload" jsonb,
	"blocked" boolean DEFAULT true NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shopify_connections" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"shopDomain" varchar(512) NOT NULL,
	"accessToken" text,
	"isActive" boolean DEFAULT true NOT NULL,
	"lastSyncedAt" timestamp,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "shopify_connections_userId_unique" UNIQUE("userId")
);
--> statement-breakpoint
CREATE TABLE "social_connections" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"platform" "social_connections_platform" NOT NULL,
	"accountHandle" varchar(255),
	"accountName" varchar(255),
	"externalId" varchar(128),
	"pageId" varchar(64),
	"accessToken" text,
	"refreshToken" text,
	"tokenExpiresAt" timestamp,
	"isActive" boolean DEFAULT true NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "testing_rule_candidates" (
	"id" serial PRIMARY KEY NOT NULL,
	"nicheId" integer,
	"rule" text NOT NULL,
	"category" varchar(64) DEFAULT 'format' NOT NULL,
	"evidence" jsonb,
	"status" "testing_rule_candidates_status" DEFAULT 'testing' NOT NULL,
	"promotedRuleId" integer,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"openId" varchar(64) NOT NULL,
	"name" text,
	"email" varchar(320),
	"loginMethod" varchar(64),
	"role" "users_role" DEFAULT 'user' NOT NULL,
	"tier" "users_tier" DEFAULT 'free' NOT NULL,
	"onboardingCompleted" boolean DEFAULT false NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL,
	"lastSignedIn" timestamp DEFAULT now() NOT NULL,
	"stripeCustomerId" varchar(255),
	"stripeSubscriptionId" varchar(255),
	"subscriptionStatus" varchar(32),
	"subscriptionPeriodEnd" timestamp,
	"subscriptionCheckedAt" timestamp,
	"editMonth" varchar(7),
	"editCount" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "users_openId_unique" UNIQUE("openId")
);
--> statement-breakpoint
CREATE TABLE "video_drafts" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"ingestionId" integer,
	"title" varchar(512),
	"script" text,
	"caption" text,
	"hashtags" text,
	"hookLine" text,
	"callToAction" text,
	"thumbnailKey" varchar(1024),
	"thumbnailUrl" text,
	"status" "video_drafts_status" DEFAULT 'generating' NOT NULL,
	"rejectionReason" text,
	"regenerationPrompt" text,
	"generationPrompt" text,
	"generationMetadata" jsonb,
	"targetPlatforms" jsonb,
	"platformVersion" varchar(16),
	"pairDraftId" integer,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "video_ingestions" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"originalFileName" varchar(512),
	"fileKey" varchar(1024),
	"fileUrl" text,
	"fileSizeBytes" integer,
	"mimeType" varchar(128),
	"durationSeconds" integer,
	"deviceSource" varchar(255),
	"status" "video_ingestions_status" DEFAULT 'pending' NOT NULL,
	"metadata" jsonb,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "virality_core_rules" (
	"id" serial PRIMARY KEY NOT NULL,
	"rule" text NOT NULL,
	"category" varchar(64),
	"weight" integer DEFAULT 50 NOT NULL,
	"source" "virality_core_rules_source" DEFAULT 'core' NOT NULL,
	"isActive" boolean DEFAULT true NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "virality_proposals" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" varchar(512) NOT NULL,
	"rationale" text,
	"proposedRule" text NOT NULL,
	"category" varchar(64),
	"competitorSignal" text,
	"status" "virality_proposals_status" DEFAULT 'pending' NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"reviewedAt" timestamp
);
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_perf_ext" ON "post_performance" USING btree ("userId","platform","externalPostId");