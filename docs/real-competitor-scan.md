# Real competitor scan — niche-agnostic (2026-12-22)

Food is only the first seeded niche (Joseph). Every niche funnels into the
core Virality Engine the same way; adding fitness/beauty/comedy/products or
any new creator niche needs no code change.

## Architecture
- Registry: `niches` + `creator_niches` (creator selects niche(s) on
  connect/onboarding; unknown strings slugify and are created).
  Seeded: food, fitness, beauty, comedy, products-shoppable, education,
  travel, music. Onboarding saveProfile now also routes niche + competitor
  handles into the registry/watchlist.
- Watchlists: `niche_competitor_accounts`, `niche_hashtags`, and
  `competitor_apps` (seeded: CapCut, Captions, Opus Clip, Descript, Edits).
- Scan: `competitor_scan_runs` + `competitor_media_metrics` store real
  measured media with source/date/account/niche (likes/comments/followers/
  permalink/postedAt). Views are null when Business Discovery does not
  expose them — never guessed.
- Testing layer: `testing_rule_candidates`. Scan output never auto-activates
  a rule. Promotion to core (`nicheScan.promoteCandidate`) requires measured
  evidence (>=10 media, >=3 accounts, source+measuredAt; pooled cross-niche
  also >=2 niches) AND the viralityRuleAudit classifier gate.
- Pooled core = cross-niche, anonymized (anonymizeForPooledCore strips
  user/account identity). Personal layer stays per-creator, never pooled.
- Hashtag scan: gated by IG_HASHTAG_SCAN_APPROVED=true, OFF until Meta App
  Review approval; refuses before any network call while off.
- TikTok: manual link/screenshot intake only (nicheScan.addTikTokManual);
  no scraping, TikTok URLs are never fetched.

## How the first real scan runs
1. Joseph connects Instagram Business/Creator in Post (socialConnections
   must hold externalId = IG business id + accessToken; token never logged).
2. Select niche(s): nicheScan.selectNiches {niches:["food"]} (or onboarding).
3. Add competitor handles: nicheScan.addCompetitorAccount
   {niche:"food", platform:"instagram", handle:"<competitor>"} per account.
   Competitors must be public Business/Creator accounts for Business Discovery.
4. Run: nicheScan.runInstagramScan {niche:"food", handle:"<competitor>"}
   per handle. Measured rows land in competitor_media_metrics; summary
   returns runId/mediaCount/accountCount/avgLikes/avgComments, layer=testing.
5. Form a candidate only from measured rows: nicheScan.createTestingCandidate
   with evidence {mediaCount, accountCount, nicheCount, runIds, source:
   "ig_business_discovery", measuredAt}. Promote only via promoteCandidate.

## Needed from Joseph
- Confirm his IG account is Business/Creator and connected in Post.
- 3-10 food competitor Instagram handles to watch first (public Business/
  Creator accounts), plus any hashtags to watch (scan stays off until App
  Review, but the list can be stored now).
- Any TikTok competitor links/screenshots he wants entered manually.
- Competitor apps to add/remove from the seeded watchlist.

## Manual watchlist note - Charlie Rocket (testing layer only)
- Charlie Rocket is on the competitor watchlist (niche_competitor_accounts, education niche) as a content-creator/virality educator to monitor, not as a product competitor; no competitor_apps row.
- Manual TikTok link noted only (never fetched/scraped): https://www.tiktok.com/t/ZPF4agHRH/
- Testing layer only: testing_rule_candidates status=testing; do not promote without evidence. Direct code: scripts/add-charlie-rocket-watchlist.mjs (idempotent). No builder/deploy/post.
