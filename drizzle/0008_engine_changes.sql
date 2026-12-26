CREATE TABLE IF NOT EXISTS `engine_changes` (
  `id` int AUTO_INCREMENT NOT NULL,
  `kind` enum('proposal','weekly_rewrite','undo') NOT NULL,
  `summary` varchar(300) NOT NULL,
  `reason` text NOT NULL,
  `before` text NOT NULL,
  `after` text NOT NULL,
  `undoneAt` timestamp NULL,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `engine_changes_id` PRIMARY KEY(`id`)
);
