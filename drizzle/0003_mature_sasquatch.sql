CREATE TABLE `blocked_entities` (
	`id` int AUTO_INCREMENT NOT NULL,
	`ipAddress` varchar(64),
	`userId` int,
	`openId` varchar(64),
	`reason` text,
	`blockedUntil` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `blocked_entities_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `security_audit_logs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int,
	`openId` varchar(64),
	`ipAddress` varchar(64),
	`userAgent` text,
	`eventType` enum('privilege_escalation_attempt','unauthorized_admin_call','role_spoof_attempt','rate_limit_exceeded','blocked_request','suspicious_payload') NOT NULL,
	`endpoint` varchar(512),
	`payload` json,
	`blocked` boolean NOT NULL DEFAULT true,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `security_audit_logs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `users` MODIFY COLUMN `role` enum('user','admin','super_admin') NOT NULL DEFAULT 'user';