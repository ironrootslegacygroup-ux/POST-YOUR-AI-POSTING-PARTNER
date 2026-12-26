CREATE TABLE `capture_sources` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`sourceType` enum('gopro','glasses','ip_camera','livestream') NOT NULL,
	`label` varchar(255),
	`streamUrl` text,
	`status` enum('connected','monitoring','paused') NOT NULL DEFAULT 'connected',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `capture_sources_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `push_subscriptions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`endpoint` text NOT NULL,
	`p256dh` text NOT NULL,
	`auth` text NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `push_subscriptions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `virality_core_rules` (
	`id` int AUTO_INCREMENT NOT NULL,
	`rule` text NOT NULL,
	`category` varchar(64),
	`weight` int NOT NULL DEFAULT 50,
	`source` enum('core','evolved') NOT NULL DEFAULT 'core',
	`isActive` boolean NOT NULL DEFAULT true,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `virality_core_rules_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `virality_proposals` (
	`id` int AUTO_INCREMENT NOT NULL,
	`title` varchar(512) NOT NULL,
	`rationale` text,
	`proposedRule` text NOT NULL,
	`category` varchar(64),
	`competitorSignal` text,
	`status` enum('pending','applied','dismissed') NOT NULL DEFAULT 'pending',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`reviewedAt` timestamp,
	CONSTRAINT `virality_proposals_id` PRIMARY KEY(`id`)
);
