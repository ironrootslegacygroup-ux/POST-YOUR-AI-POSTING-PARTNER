ALTER TABLE `brand_profiles` MODIFY COLUMN `platformPreferences` json;--> statement-breakpoint
ALTER TABLE `video_drafts` MODIFY COLUMN `generationMetadata` json;--> statement-breakpoint
ALTER TABLE `video_drafts` MODIFY COLUMN `targetPlatforms` json;--> statement-breakpoint
ALTER TABLE `video_ingestions` MODIFY COLUMN `metadata` json;