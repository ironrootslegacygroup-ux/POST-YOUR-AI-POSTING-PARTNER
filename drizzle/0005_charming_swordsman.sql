CREATE TABLE `chat_messages` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`role` enum('user','assistant') NOT NULL,
	`content` text NOT NULL,
	`contextUsed` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `chat_messages_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `core_memories` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`niche` text,
	`brandVoice` text,
	`targetAudience` text,
	`contentGoals` text,
	`preferredFormats` text,
	`avoidTopics` text,
	`topPerformingThemes` text,
	`customContext` text,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `core_memories_id` PRIMARY KEY(`id`),
	CONSTRAINT `core_memories_userId_unique` UNIQUE(`userId`)
);
