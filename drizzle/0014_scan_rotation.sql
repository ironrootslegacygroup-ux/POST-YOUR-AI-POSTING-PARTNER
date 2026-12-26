ALTER TABLE `niche_competitor_accounts` ADD `origin` enum("seed","discovered","manual") DEFAULT "manual" NOT NULL;
ALTER TABLE `niche_competitor_accounts` ADD `discoverySource` enum("starter","youtube_search","youtube_trending","instagram_hashtag","manual") DEFAULT "manual" NOT NULL;
ALTER TABLE `niche_competitor_accounts` ADD `discoveryScore` int DEFAULT 0 NOT NULL;
ALTER TABLE `niche_competitor_accounts` ADD `scanCount` int DEFAULT 0 NOT NULL;
ALTER TABLE `niche_competitor_accounts` ADD `firstSeenAt` timestamp DEFAULT (now()) NOT NULL;
ALTER TABLE `competitor_scan_runs` ADD `cycleKind` enum("daily","weekly","monthly");
ALTER TABLE `competitor_scan_runs` ADD `cycleKey` varchar(16);
ALTER TABLE `competitor_scan_runs` ADD `origin` enum("seed","discovered","manual");
ALTER TABLE `competitor_scan_runs` ADD `isRepeatFromPreviousCycle` boolean DEFAULT false NOT NULL;
