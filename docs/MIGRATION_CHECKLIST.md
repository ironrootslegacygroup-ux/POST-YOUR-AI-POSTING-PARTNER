# Post migration checklist (GitHub / Vercel / Supabase)

Date: 2026-12-24. Status: prep only. Nothing pushed or deployed.

## LLM audit (done 2026-12-24)
- Entry point: server/_core/llm.ts invokeLLM -> invokeLLMRaw.
- Before: if ANTHROPIC_API_KEY was set it used server/_core/anthropic.ts (direct https://api.anthropic.com/v1/messages, x-api-key from ENV.anthropicApiKey); otherwise it fell back to ENV.aiSidecarUrl (AI_SIDECAR_URL), i.e. the Emergent sidecar / Universal Key path.
- ANTHROPIC_API_KEY is NOT present in post/.env (name check only; no value read or printed). It exists only as an empty entry in .env.example. AI_MODEL default in code: claude-sonnet-5-5 (verify model access on the Anthropic account).
- Change made: invokeLLMRaw is now Anthropic-only. With no key it throws: ANTHROPIC_API_KEY is required for Post AI edits. Sidecar fallback, dead sidecar helpers, and sidecar listLLMModels were removed from llm.ts. No Emergent Universal Key path remains for LLM edits.
- ACTION FOR JOSEPH: paste your Anthropic key into the server environment as exactly: ANTHROPIC_API_KEY (post/.env locally; Vercel/host env vars in production). Optionally set AI_MODEL. Restart/redeploy after setting it. Until then AI edits fail loudly instead of spending Emergent credits.
- Still on AI_SIDECAR_URL (not LLM edits, Anthropic cannot do these): server/editor/transcribe.ts (transcription) and server/_core/imageGeneration.ts (image generation). Decide replacements (e.g. OpenAI/Gemini keys already referenced: OPENAI_API_KEY in .env.example, GEMINI_API_KEY present in .env) before leaving Emergent.
- Verified: esbuild parses server/_core/llm.ts. Full tsc --noEmit has pre-existing errors in server/seedDemo.ts and server/post.test.ts (not in llm.ts/anthropic.ts).

## Repo state
- Git root is /app (not /app/post); branch main; HEAD 3993072; NO remotes configured. 349 tracked files under post/.
- Working tree dirty: about 104 status lines (37 modified, 67 untracked) before this audit. Review/commit deliberately; do not bulk-add.
- No .gitignore at /app or /app/post. post/.env is not tracked, but 17 files under post/.data (music mp3s) ARE tracked. Add .gitignore (.env, node_modules, dist, .data, backups, *.log) before first GitHub push and decide whether tracked .data media moves to object storage.
- Local-only items seen: post/.data, post/backups, post/.free_token / .qa_token style files, mysql data. Never push secrets or DB dumps.

## Stack / build / start
- Node app: React+Vite client, Express/tRPC server (server/_core/index.ts), shared/ types, drizzle/ schema+migrations.
- packageManager pnpm@10.4.1, but pnpm is not on PATH in this Emergent shell (use corepack enable / corepack pnpm). Node/npm present.
- dev: NODE_ENV=development tsx watch server/_core/index.ts
- build: vite build && esbuild server/_core/index.ts --platform=node --packages=external --bundle --format=esm --outdir=dist
- start: NODE_ENV=production node dist/index.js  (long-running server; binds PORT, default 3000 in env.ts)
- check: tsc --noEmit (currently failing on pre-existing seedDemo/post.test errors); test: vitest run; db:push: drizzle-kit generate && drizzle-kit migrate
- Vercel fit: static client fits, but the Express server, cron/webhook jobs, websockets/push, ffmpeg/video and long AI calls do NOT fit plain Vercel serverless without refactor. Options: (a) Vercel for client + separate Node host (Railway/Render/Fly/VPS) for server, or (b) refactor API to Vercel functions. Decide before deploy.

## Database
- Current: MySQL via mysql2 + drizzle-orm/mysql2. DATABASE_URL in .env; drizzle.config.ts dialect mysql, schema ./drizzle/schema.ts, out ./drizzle. Migrations present 0000-0008 and 0014 (gap to verify).
- Supabase is Postgres: this is a dialect migration, not a connection-string swap. Work: convert mysqlTable->pgTable, MySQL types/enums/JSON/dates, regenerate migrations, export/import data (or dual-write), swap mysql2 for pg/postgres driver, test auth/session tables. Alternatively keep MySQL on PlanetScale/Railway and use Supabase only for storage/auth.
- Storage: S3-compatible env names present (S3_ENDPOINT etc.); Supabase Storage is S3-compatible, verify signed URL code. Local .data media must move to bucket.

## Env var names only (values never printed)
- In post/.env: PORT DATABASE_URL JWT_SECRET OAUTH_SERVER_URL VITE_APP_ID VITE_OAUTH_PORTAL_URL OWNER_OPEN_ID BUILT_IN_FORGE_API_URL BUILT_IN_FORGE_API_KEY GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET GOOGLE_REDIRECT_URI STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET VITE_STRIPE_PUBLISHABLE_KEY STRIPE_PRICE_ID_MONTHLY STRIPE_PRICE_ID_ANNUAL STRIPE_PRICE_ID_WEEKLY S3_ENDPOINT S3_ACCESS_KEY_ID S3_SECRET_ACCESS_KEY S3_BUCKET S3_PUBLIC_URL AI_SIDECAR_URL GEMINI_API_KEY EMERGENT_AUTH_URL X_CLIENT_ID X_CLIENT_SECRET X_REDIRECT_URI LINKEDIN_CLIENT_ID LINKEDIN_CLIENT_SECRET LINKEDIN_REDIRECT_URI TIKTOK_CLIENT_KEY TIKTOK_CLIENT_SECRET TIKTOK_REDIRECT_URI YOUTUBE_CLIENT_ID YOUTUBE_CLIENT_SECRET YOUTUBE_REDIRECT_URI FACEBOOK_APP_ID FACEBOOK_APP_SECRET FACEBOOK_REDIRECT_URI INSTAGRAM_APP_ID INSTAGRAM_APP_SECRET INSTAGRAM_REDIRECT_URI
- In .env.example additionally: ANTHROPIC_API_KEY (empty) AI_MODEL OPENAI_API_KEY OWNER_EMAIL OWNER_PASSWORD ENCRYPTION_KEY VITE_APP_TITLE VITE_APP_LOGO VITE_ANALYTICS_ENDPOINT VITE_ANALYTICS_WEBSITE_ID
- Code also references e.g. NODE_ENV, VAPID keys, POSTHOG, REDIS_URL, SOCIAL_TOKEN_ENCRYPTION_KEY, YOUTUBE_API_KEY, STRIPE_PRICE_ID_* variants, S3_REGION - reconcile .env.example against process.env references before deploy.
- Emergent-specific to remove/replace: AI_SIDECAR_URL, EMERGENT_AUTH_URL, BUILT_IN_FORGE_API_URL/KEY, OAUTH_SERVER_URL/VITE_OAUTH_PORTAL_URL if Emergent auth. Rotate every secret that ever lived in Emergent before production.

## Blockers
1. ANTHROPIC_API_KEY absent - AI edits blocked until Joseph pastes it (exact name above).
2. No GitHub remote, dirty tree, no .gitignore, tracked .data media.
3. MySQL -> Supabase Postgres dialect migration (or choose MySQL host).
4. Long-running Express/cron/websocket/ffmpeg server vs Vercel serverless limits.
5. Transcription + image generation still on Emergent sidecar.
6. Auth (Emergent/Google OAuth), Stripe webhooks, social OAuth redirect URIs must be re-registered for the new domain.
7. tsc check failing pre-existing; pnpm not on PATH here.

## Migration checklist
- [ ] Joseph sets ANTHROPIC_API_KEY (+ AI_MODEL) and confirms an AI edit works.
- [ ] Add .gitignore, clean/commit dirty tree in reviewed chunks, create private GitHub repo, add remote, push (not done yet).
- [ ] Decide hosting split: Vercel client + Node host for server, or full serverless refactor.
- [ ] Decide DB: Supabase Postgres conversion vs hosted MySQL; plan data export/import + downtime.
- [ ] Move .data/backups media to S3/Supabase Storage; remove from git history if needed.
- [ ] Replace sidecar transcription/image generation; remove AI_SIDECAR_URL/EMERGENT_AUTH_URL/FORGE vars.
- [ ] Set all env vars in host/Vercel by name from list above; rotate secrets; update OAuth/Stripe webhook URLs.
- [ ] Fix tsc errors, run vitest, run build, smoke test auth, AI edit, upload, publish, webhook.
- [ ] DNS cutover, monitoring, backups, rollback plan. Do not deploy until the above are checked.
