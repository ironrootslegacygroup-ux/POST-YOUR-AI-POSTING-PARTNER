CREATE TABLE `brand_profiles` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`niche` varchar(255),
	`brandVoice` text,
	`targetAudience` text,
	`contentGoals` text,
	`platformPreferences` json DEFAULT ('[]'),
	`styleKeywords` text,
	`competitorHandles` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `brand_profiles_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `post_analytics` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`draftId` int NOT NULL,
	`platform` varchar(64) NOT NULL,
	`platformPostId` varchar(512),
	`views` int NOT NULL DEFAULT 0,
	`likes` int NOT NULL DEFAULT 0,
	`comments` int NOT NULL DEFAULT 0,
	`shares` int NOT NULL DEFAULT 0,
	`clicks` int NOT NULL DEFAULT 0,
	`reach` int NOT NULL DEFAULT 0,
	`engagementRate` text,
	`fetchedAt` timestamp NOT NULL DEFAULT (now()),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `post_analytics_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `product_tags` (
	`id` int AUTO_INCREMENT NOT NULL,
	`draftId` int NOT NULL,
	`productId` int NOT NULL,
	`userId` int NOT NULL,
	`displayPosition` json,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `product_tags_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `products` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`shopifyProductId` varchar(255) NOT NULL,
	`title` varchar(512) NOT NULL,
	`description` text,
	`price` varchar(64),
	`imageUrl` text,
	`productUrl` text,
	`isActive` boolean NOT NULL DEFAULT true,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `products_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `scheduled_posts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`draftId` int NOT NULL,
	`platform` enum('tiktok','instagram','youtube','facebook','twitter','linkedin') NOT NULL,
	`scheduledAt` timestamp NOT NULL,
	`status` enum('pending','processing','posted','failed') NOT NULL DEFAULT 'pending',
	`errorMessage` text,
	`scheduleCronTaskUid` varchar(65),
	`postedAt` timestamp,
	`platformPostId` varchar(512),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `scheduled_posts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `shopify_connections` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`shopDomain` varchar(512) NOT NULL,
	`accessToken` text,
	`isActive` boolean NOT NULL DEFAULT true,
	`lastSyncedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `shopify_connections_id` PRIMARY KEY(`id`),
	CONSTRAINT `shopify_connections_userId_unique` UNIQUE(`userId`)
);
--> statement-breakpoint
CREATE TABLE `social_connections` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`platform` enum('tiktok','instagram','youtube','facebook','twitter','linkedin') NOT NULL,
	`accountHandle` varchar(255),
	`accountName` varchar(255),
	`accessToken` text,
	`refreshToken` text,
	`tokenExpiresAt` timestamp,
	`isActive` boolean NOT NULL DEFAULT true,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `social_connections_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `video_drafts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`ingestionId` int,
	`title` varchar(512),
	`script` text,
	`caption` text,
	`hashtags` text,
	`hookLine` text,
	`callToAction` text,
	`thumbnailKey` varchar(1024),
	`thumbnailUrl` text,
	`status` enum('generating','pending_review','approved','rejected','posted','scheduled') NOT NULL DEFAULT 'generating',
	`rejectionReason` text,
	`regenerationPrompt` text,
	`generationPrompt` text,
	`generationMetadata` json DEFAULT ('{}'),
	`targetPlatforms` json DEFAULT ('[]'),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `video_drafts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `video_ingestions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`originalFileName` varchar(512),
	`fileKey` varchar(1024),
	`fileUrl` text,
	`fileSizeBytes` int,
	`mimeType` varchar(128),
	`durationSeconds` int,
	`deviceSource` varchar(255),
	`status` enum('pending','processing','ready','failed') NOT NULL DEFAULT 'pending',
	`metadata` json DEFAULT ('{}'),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `video_ingestions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `users` ADD `tier` enum('starter','pro','top_tier') DEFAULT 'starter' NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `onboardingCompleted` boolean DEFAULT false NOT NULL;