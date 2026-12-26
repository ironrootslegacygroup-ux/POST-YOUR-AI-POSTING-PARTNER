# Moving POST to your own hosting — plain-language guide

This guide explains what POST needs to run outside Emergent. Nothing here has been moved yet.

## 1. What POST keeps

POST keeps only three things for the long term:
- **Accounts and profiles:** who the user is, their plan and their brand (what they sell, who their audience is).
- **The Virality Engine:** the rules, the change log and the learning results.
- **Short-lived records**, deleted automatically:
  - notifications: 7 to 30 days
  - capture records: 7 days
  - finished schedule entries: 30 days
  - security logs: 90 days
  - old engine suggestions: 60 days
  - Coach chat: 24 hours

Videos are temporary:
- An upload is kept only while it's being edited, reviewed or redone after a reject.
- When a video is approved and saved to the phone or posted, POST waits 30 minutes (so the phone download can finish), then deletes the edit, its source files and the draft.
- An hourly sweep also clears render leftovers, abandoned uploads (after 24 hours) and any file no draft needs.

## 2. The pieces you'll need

| Piece | What it does | Suggested service | Cost to start |
|---|---|---|---|
| Code | Stores POST's code | GitHub | Free |
| Website and API | Runs the screens and API | A small server (Hetzner, Railway, Render, Fly.io). See note below. | about $5–20/month |
| Video editing | Runs FFmpeg to cut the videos | The same server to start. Needs at least 2 CPUs, 8 GB memory and a 40 GB disk. | included above |
| Database | Accounts, brands, engine | Supabase (Postgres). Free up to 500 MB. | Free → $25/month |
| Login | Google sign-in | Supabase Auth (free up to 50,000 monthly users) | Free |
| AI | Writes the hooks and captions, plans the edit | Your Anthropic key | ~$0.21 per edit on Sonnet 5.5 |
| Payments | Subscriptions | Stripe | Stripe's fees |

**About Vercel:** the free (Hobby) plan doesn't allow commercial use. Its functions also stop after 5 minutes and have almost no disk, so they can't edit video. You can host the screens on Vercel Pro ($20/month), but editing still needs a real server. Running everything on one small server is simplest and cheapest.

**What one edit costs** (one TikTok and Reels pair, measured: about 53k tokens in and 10k out):
- Claude Haiku 5.5: about $0.01
- Claude Sonnet 5.5: about $0.21 (current setting)
- Claude Opus 5.5: about $0.42

Change the model with `AI_MODEL`. A Pro user at the 100-edit cap costs at most about $21 a month on Sonnet.

## 3. Step by step

1. **Code:** create a new, empty GitHub repository and upload only the `post/` folder.
   - **Don't copy the old Emergent history.** It holds about 3 GB of old videos, far beyond what GitHub handles well.
   - The `.gitignore` already keeps videos and the database out.
2. **Server:** create an Ubuntu server and install Node 20+, `ffmpeg` and `pnpm`. Then:
   - run `pnpm install`, then `pnpm build`;
   - run `node dist/index.js` with your settings (see `.env.example`).
3. **Settings:** copy `.env.example` to `.env` and fill it in. Every setting POST reads is listed there. None of your business details or emails are hard-coded; they all come from these settings.
4. **Database:** see section 4.
5. **Login:** today's "Sign in with Google" goes through Emergent (`EMERGENT_AUTH_URL`). Replace it with Supabase Auth Google login. Only the login and callback code in `server/_core` changes; the rest of POST uses POST's own session cookie.
6. **Scheduled jobs:** POST needs these to run on a schedule. Each one calls a POST address with your `WEBHOOK_CRON_SECRET` (the addresses are in `.emergent/crons.yml` at the project root).
   - **every 15 minutes:** scheduled posts, plus the storage sweep;
   - **once a day:** trend scan, and chat cleanup;
   - **once a week:** results review.

   Use the server's own cron, or Supabase `pg_cron`. Vercel's free plan allows only one run a day.
7. **Callback addresses:** after the move, update these in each provider:
   - **Shopify:** App URL `https://your-domain.com`; Allowed redirection URL `https://your-domain.com/api/shopify/callback`. Release a new app version afterwards; just saving the edit doesn't apply it.
   - **TikTok, Instagram, Facebook:** `https://your-domain.com/api/social/callback/{tiktok|instagram|facebook}`
   - **Stripe webhook:** `https://your-domain.com/api/stripe/webhook`

   POST's Settings page (as the owner) shows the exact addresses for whichever domain it's running on.
8. **Remove the Emergent-only parts:** you won't need the Python service in `/app/backend` (it only forwarded requests and held Emergent's AI key), `AI_SIDECAR_URL` or `EMERGENT_AUTH_URL`.

## 4. Database (MariaDB today → Postgres on Supabase)

The difficulty is moderate:
- The table definitions in `drizzle/schema.ts` use MySQL types (`mysqlTable`, `mysqlEnum`, `onUpdateNow`). They need rewriting to Postgres types (`pgTable`, `pgEnum`, plus an update trigger).
- A few spots read MySQL's `insertId` (capture and upload code) and must use `.returning()` instead.
- Two raw-SQL tables (`engine_reports`, `virality_scans`) and a handful of `sql\`IF(...)\`` expressions (edit counter) need Postgres syntax.
- Switch the driver from `mysql2` to `postgres` in `server/db.ts`.

**Only move what's kept long term:** `users`, `core_memories` (brand), `brand_profiles`, `virality_core_rules`, `engine_changes`, `engine_reports`, `post_performance`, `social_connections`, `shopify_connections`, `products`. Everything else rebuilds itself or is temporary. Export with `mysqldump --no-create-info`, convert, then import.

## 5. Limits worth knowing

- **Video length:** 5–20 minutes works today. Videos over 20 minutes, or files over 12 GB, are refused before the upload starts, with a plain message. On an 8 GB / 2-CPU machine, a 10-minute 1080p video takes about 6–9 minutes. Longer videos need more disk (the upload stays until it's edited) and a bigger server. 2-hour support isn't built yet.
- **POST adapts to the machine:**
  - FFmpeg is held to the real CPU allowance, so memory stays around 4–5 GB on that machine;
  - under 12 GB of memory, TikTok and Reels render one after the other; bigger servers render them at the same time.
- **Storage guard:** if there isn't enough free disk for an upload plus editing, POST says so before the upload starts.
- **Saving to phone:**
  - iPhone opens the share sheet ("Save Video"). If that needs a manual tap, POST keeps the edit until the user taps Save.
  - Android and computers download directly.
