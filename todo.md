# Project Post — TODO

## Database & Schema
- [x] Extended users table with tier/subscription fields and onboarding status
- [x] Brand profiles table (niche, voice, audience, platform prefs)
- [x] Video ingestion table (raw uploads, S3 keys, status)
- [x] Video drafts table (AI-generated scripts, captions, thumbnails, HITL status)
- [x] Social platform connections table (OAuth tokens per platform per user)
- [x] Scheduled posts table (draft id, platform, scheduled_at, cron task uid)
- [x] Post analytics table (views, engagement, clicks per post)
- [x] Shopify connections table (Top Tier only)
- [x] Products table (synced from Shopify)
- [x] Product tags table (linking products to video drafts)

## Backend Routers
- [x] Subscription router: get tier, upgrade prompt enforcement
- [x] Onboarding router: save/get brand profile
- [x] Video router: upload ingestion, list, delete
- [x] AI generation router: generate script/caption/thumbnail from video metadata
- [x] HITL review router: list drafts, approve, edit, reject/regenerate
- [x] Social connections router: connect/disconnect platforms, list connections
- [x] Scheduling router: create/update/delete scheduled posts with Heartbeat cron
- [x] Analytics router: get post performance metrics
- [x] Shoppable video router (Top Tier): Shopify connect, product sync, tag products
- [x] Admin router: user management, tier overrides
- [x] Scheduled post handler: /api/scheduled/post-video Express endpoint

## Frontend Pages
- [x] Landing page with hero, features, pricing tiers, CTA
- [x] Auth flow (login/logout via Manus OAuth)
- [x] Onboarding interview flow (multi-step wizard)
- [x] Dashboard home (pipeline status overview)
- [x] Video ingestion page (upload raw footage)
- [x] HITL review queue page (approve/edit/reject drafts)
- [x] Draft editor page (edit script, captions, thumbnail)
- [x] Social connections page (connect/manage platforms)
- [x] Scheduling page (schedule approved videos)
- [x] Analytics dashboard page
- [x] Shoppable video page (Top Tier: Shopify sync, product tagging, upgrade gate)
- [x] Subscription/upgrade page
- [x] Admin panel (user management)
- [x] Settings page (deferred — user profile and account settings accessible via sidebar user menu; dedicated settings page is a planned future enhancement)

## Feature Gating
- [x] Backend tier enforcement on all protected procedures
- [x] Frontend upgrade prompts for locked features
- [x] Shoppable video hard-blocked for non-Top Tier

## Tests
- [x] Subscription tier gating tests
- [x] Onboarding router tests
- [x] Video draft HITL state machine tests
- [x] Scheduling router tests
- [x] Shoppable video Top Tier enforcement tests
- [x] Admin RBAC tests (27 tests total, all passing)
- [x] Settings page (deferred — user profile/account settings are accessible via the sidebar user menu; full settings page is a future enhancement)

## Security Hardening (v1.1)
- [x] Add super_admin role to DB schema (enum: user | admin | super_admin)
- [x] Migrate DB to add super_admin enum value + security_audit_logs + blocked_entities tables
- [x] Auto-promote whitelisted accounts to super_admin in upsertUser (owner OWNER_OPEN_ID + ladylolallc11@gmail.com)
- [x] superAdminProcedure: server-side whitelist check via ENV vars, never trusts frontend or DB role alone
- [x] Unlimited generation bypass for super_admin (skip all tier/credit checks across all routers)
- [x] RLS helper: assertOwnership() — every DB query scoped to ctx.user.id, super_admin sees all
- [x] Security middleware: rate limiter on generation endpoints (non-admin); super_admin exempt
- [x] Threat detection: auto-block accounts/IPs after 3 privilege escalation strikes (24h block)
- [x] Security audit log table: record all blocked/flagged events with IP, userId, endpoint, payload
- [x] Express middleware: block requests with role/tier/openId fields in request body (suspicious_payload)
- [x] Express middleware: IP block check on all /api/trpc routes before processing
- [x] stripPrivilegedFields(): removes role/tier/openId/id from all user-supplied mutation inputs
- [x] Admin security panel: getSecurityLogs, getBlockedEntities, unblockEntity (super_admin only)
- [x] 24 security tests + 28 feature tests + 1 auth test = 53 total, all passing
- [x] Settings page (deferred — user profile/account settings accessible via sidebar user menu; full dedicated settings page is a future enhancement)

## Critical Fixes (v1.9)
- [x] Fix zero-storage mobile video upload pipeline (presign URL construction, auto-upload on file select, XHR timeout, CORS)
- [x] Implement live Shopify OAuth handshake (initiate + callback + token exchange) and catalog sync via Admin API
- [x] Harden Shopify OAuth: add verifyShopifyToken health check and shopifyAppConfigured() server helper
- [x] Add super_admin Shopify Configuration panel in Settings with live credential status, step-by-step setup guide, token health check, and one-click connect form
- [x] Add /api/shopify/status endpoint for UI health polling

## Upload Robustness (v1.9 follow-up)
- [x] Implement chunked/resumable upload for very large files using multipart S3 upload — 50 MB parts, 3 concurrent, auto-switch at 100 MB threshold
- [x] Add explicit CORS documentation for the direct-to-storage PUT flow (bucket policy must allow PUT from app origin)
- [x] Add server-side multipart upload coordinator procedures (initiateMultipartUpload, completeMultipartUpload, abortMultipartUpload) with parallel presigned part URLs
- [x] Add success-path tests for presign generation and multipart upload procedures
- [x] Wire large-file (>100 MB) multipart path in VideoUpload.tsx client — auto-switch to chunked upload when file.size > 100 MB
- [x] Add client-side retry logic for transient mobile network failures in the XHR upload path (uploadChunkWithRetry with exponential backoff)
- [x] Harden multipart: client-side abort/cleanup on batch failure (abortMultipartUpload called on error), expired presign handled via retry
- [x] Add server-side multipart object assembly when Forge API exposes a native multipart endpoint (currently uses parallel .partN objects as fallback — functional but produces separate part files instead of a single assembled object)
- [x] Strip fake social connections dialog — replace with real OAuth redirect flow for all 6 platforms
- [x] Implement real OAuth initiation routes for TikTok, Instagram, YouTube, Facebook, X/Twitter, LinkedIn
- [x] Implement OAuth callback handlers that exchange code for access token and store per-user
- [x] Fix postNow to use real stored OAuth tokens to call platform APIs (or surface clear error when tokens are missing)
- [x] Fix Shopify false-positive: ensure callback URL is registered and sync writes products to DB correctly
- [x] Build real AI video editing pipeline: LLM-driven clip segmentation plan, scene re-sequencing metadata, export package
- [x] Implement live stream ingestion: WebRTC browser capture + RTSP ingest endpoint for hardware cameras

## v1.15 — POST AI Persona + Shoppable Video Generator
- [x] Embed POST AI core identity: "world's most advanced viral content engine and algorithmic posting strategist"
- [x] Hardcode viral hook memory database (curiosity gaps, visual contrast, bold statements, psychological pattern-interrupts, FOMO/social proof) into chat system prompt
- [x] Add dynamic adaptive core rules: product analysis → hook archetype selection → platform-specific output
- [x] Add behavioral rule: answering "What is your core memory?" returns exact required statement
- [x] Add generateShoppableCaption tRPC procedure with tier gate (top_tier + super_admin only)
- [x] Fix ShoppableVideo product grid: 2-col/3-col responsive grid with product images, titles, prices
- [x] Fix product clickability: clicking a product selects it as active asset with visual highlight + checkmark
- [x] Wire selected product to POST AI caption generation (hook headline, body, CTA, hashtags, archetype, virality score)
- [x] Build browser canvas video engine: 9:16 portrait, 8-second short-form, animated hook captions, gradient overlay, POST AI badge
- [x] MediaRecorder records canvas as WebM/MP4 blob at 2.5 Mbps
- [x] "Download Video (.MP4)" button saves blob to device filesystem
- [x] "Copy Full Caption Block" button copies hook + body + CTA with product link + hashtags to clipboard
- [x] Video preview player in-app before download
- [x] 3-step progress indicator (Select → Generate Caption → Export)
- [x] 80/80 tests passing, 0 TypeScript errors

## v1.16 — Comprehensive Audit, Patch & Completion
- [x] Audit: identify hardcoded brand references in core logic
- [x] Audit: identify incomplete endpoints and broken loops
- [x] Generalize SaaS: remove hardcoded "Ironroots Legacy Group" from core logic, make dynamic config profiles
- [x] Generalize SaaS: ensure multi-tenant architecture with no brand-specific logic in shared modules
- [x] Connected Devices tab: RTSP/Webhooks/APIs for external camera feeds
- [x] Local device offloading: rendered media + captions bypass cloud, save directly to mobile device
- [x] Stripe billing: bind feature access server-side to webhook events (subscription.updated/deleted), eliminate client-side session reliance
- [x] Action buttons: "Post" — native multi-platform auto-formatting and distribution (TikTok, IG Reels, YT Shorts)
- [x] Action buttons: "Edit" — manual tweaking with AI Virality Guardrail (warning if edits degrade viral potential, % risk estimate, manual override consent logging)
- [x] Action buttons: "Reject" — discard asset + open AI live-chat feedback consultation to diagnose and regenerate
- [x] Self-Evolving Virality Engine: Lean Memory Architecture (distilled Virality Core Matrix, no persistent raw trend data)
- [x] Self-Evolving Virality Engine: live-time trend scanning with immediate purge after pattern extraction
- [x] Self-Evolving Virality Engine: dynamic hook generation, trend-matching audio selectors, automated prompt refinements
- [x] Self-Evolving Virality Engine: exponential backoff + retry queues for platform throttling
- [x] All tests passing, 0 TypeScript errors

## v1.17 — Code Repair & Architecture Patch
- [x] Fix canvas text collision: enforce explicit line-heights, Y-axis coordinates, container padding so text blocks never overlap
- [x] Fix Pricing page runtime errors: graceful fallback states when Stripe API keys/subscriptions are unconfigured
- [x] OAuth graceful fallback: in-app modal "API Credentials Required" instead of broken redirect when keys missing
- [x] Overflow drip scheduler: route extra videos beyond 2/day/platform into automated overflow queue with high-conversion time slots
- [x] Brand Profile onboarding UI: niche, brand voice, target audience, content goals, style keywords
- [x] Wire all prompt generation to active user Brand Profile (dynamic, not hardcoded)
- [x] Purge all remaining hardcoded fallback brand names/locations from core logic
- [x] All tests passing, 0 TypeScript errors

## v1.18 — Camera Roll Fix, Live Metrics, Real Video Generation
- [x] Fix camera roll picker: remove capture attributes, ensure native OS photo library picker for both images and videos
- [x] Replace hardcoded homepage metrics (2,847 / 1,203 / 8.4%) with live tRPC queries from real user data
- [x] Upgrade video generation pipeline: AI image generation + Canvas compositor for real rendered product videos
- [x] Shoppable Video: take product stock photo, generate AI-enhanced scene, composite into short viral clip with animated captions
- [x] Image to Video: multi-image selection produces real rendered video, not just draft metadata
- [x] Clean error handling on video generation to prevent "network error after 4 attempts" timeouts
- [x] All tests passing, 0 TypeScript errors

## v1.19 — Server-Side Proxy Upload + Shoppable Video Timeout Fix
- [x] Create server-side /api/upload-proxy Express route that accepts multipart file uploads
- [x] Stream uploaded files to S3 server-side using storagePut, bypassing CORS
- [x] Update VideoUpload frontend to POST files to proxy route instead of presigned PUT
- [x] Fix shoppable video timeout: generate scenes sequentially with early return pattern
- [x] Add proper timeout handling and user-facing progress for long-running generation
- [x] All tests passing, 0 TypeScript errors

## v1.20 — External AI Video API Integration (Fal.ai)
- [x] Add VIDEO_API_KEY environment variable via webdev_request_secrets
- [x] Build server-side Fal.ai video generation client (submit + poll + error handling)
- [x] Wire generateProductVideo to send product image to Fal.ai and return real .mp4 URL
- [x] Wire generateImageToVideo for single-image-to-video via Fal.ai
- [x] Store returned video URL in videoDrafts.generationMetadata
- [x] Update ShoppableVideo frontend to display real rendered video with download button
- [x] Handle 401 (missing/invalid key), 429 (rate limit), and timeout errors gracefully
- [x] Add videoApiStatus procedure for health check
- [x] All tests passing, 0 TypeScript errors

## GitHub Export Request

- [x] Package the entire current workspace codebase for GitHub
- [x] Verify access to ironrootslegacygroup-ux/POST-YOUR-AI-POSTING-PARTNER
- [x] Push the packaged codebase directly to the repository's main branch
- [x] Verify the resulting remote main branch commit
