# Supabase Postgres migration (branch only)

This branch converts Drizzle from MySQL to Postgres for Supabase:
- 33 tables: pgTable, serial ids, integer, jsonb, pgEnum (33 enum types), timestamp $onUpdate.
- Driver: drizzle-orm/node-postgres + pg Pool (SSL for Supabase/sslmode=require). DATABASE_URL must be a Postgres/Supabase connection string (use the transaction pooler for serverless/Vercel preview).
- Upserts use onConflictDoUpdate; inserts needing ids use returning; rowCount replaces affectedRows; raw SQL quoted for camelCase columns.
- Baseline SQL generated (not applied): drizzle-pg/0000_supabase_postgres_baseline.sql via pnpm db:generate.
- Old MySQL migrations remain in drizzle/ for history; drizzle.config.ts now points to postgresql + drizzle-pg/.

Do NOT run db:push/migrate against production from this branch until a Supabase project, DATABASE_URL, data migration and cutover are approved. Vercel preview only.
