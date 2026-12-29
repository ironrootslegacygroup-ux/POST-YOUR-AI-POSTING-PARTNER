-- Apply to Supabase Post BEFORE deploying pack checkout/webhook code.
CREATE TABLE IF NOT EXISTS "pack_purchases" (
  "id" serial PRIMARY KEY,
  "stripeSessionId" varchar(255) NOT NULL UNIQUE,
  "userId" integer NOT NULL,
  "packId" varchar(32) NOT NULL,
  "kind" varchar(8) NOT NULL,
  "qty" integer NOT NULL,
  "amountCents" integer NOT NULL,
  "createdAt" timestamp DEFAULT now() NOT NULL
);
