CREATE TABLE IF NOT EXISTS `notifications` (
  `id` int AUTO_INCREMENT NOT NULL,
  `userId` int NOT NULL,
  `kind` enum('ready','processing_failed','publish_failed','upload_failed','info') NOT NULL DEFAULT 'info',
  `title` varchar(160) NOT NULL,
  `body` text NOT NULL,
  `url` varchar(500),
  `read` boolean NOT NULL DEFAULT false,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `notifications_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `capture_sources` MODIFY COLUMN `connection` enum('url','device','upload') NOT NULL DEFAULT 'url';
