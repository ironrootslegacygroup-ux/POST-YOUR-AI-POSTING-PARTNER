import { z } from "zod";
import type Stripe from "stripe";
import { TRPCError } from "@trpc/server";
import { protectedProcedure, router } from "../_core/trpc";
import { getStripe } from "../stripe";
import { STRIPE_PRICES } from "../products";
import { isSuperAdmin } from "../_core/security";
import { getAccess, syncSubscription } from "../billing";
import { getDb } from "../db";
import { users } from "../../drizzle/schema";
import { count, eq } from "drizzle-orm";
import { ENV } from "../_core/env";

export const stripeRouter = router({
  /**
   * Create a Stripe Checkout Session for upgrading to Pro or Top Tier.
   * Returns the session URL which the frontend opens in a new tab.
   */
  createCheckoutSession: protectedProcedure
    .input(z.object({ tier: z.enum(["starter", "pro"]) }))
    .mutation(async ({ ctx, input }) => {
      // Super admins never need to pay
      if (isSuperAdmin(ctx.user)) {
        return { url: null, isSuperAdmin: true };
      }

      const stripe = getStripe();
      const priceConfig = STRIPE_PRICES[input.tier];

      if (!priceConfig.priceId) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: `Stripe price ID for ${input.tier} is not configured. Please configure the Stripe price in Settings → Secrets.`,
        });
      }

      const origin = ctx.req.headers.origin as string ?? ENV.appBaseUrl;

      // Upsert Stripe customer so we can track subscriptions per user
      const db = await getDb();
      let stripeCustomerId: string | undefined;
      if (db) {
        const rows = await db.select().from(users).where(eq(users.id, ctx.user.id)).limit(1);
        stripeCustomerId = rows[0]?.stripeCustomerId ?? undefined;
      }

      const dbForTrial = await getDb(); const [{ value: totalUsers }] = dbForTrial ? await dbForTrial.select({ value: count() }).from(users) : [{ value: Number.MAX_SAFE_INTEGER }]; const sessionParams: Parameters<typeof stripe.checkout.sessions.create>[0] = {
        mode: "subscription", ...(totalUsers <= 25 ? { subscription_data: { trial_period_days: 30 } } : {}),
        line_items: [{ price: priceConfig.priceId, quantity: 1 }],
        success_url: `${origin}/pricing?upgrade=success&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/pricing?upgrade=cancelled`,
        allow_promotion_codes: true,
        client_reference_id: ctx.user.id.toString(),
        metadata: {
          user_id: ctx.user.id.toString(),
          customer_email: ctx.user.email ?? "",
          customer_name: ctx.user.name ?? "",
          target_tier: input.tier,
        },
      };

      if (stripeCustomerId) {
        sessionParams.customer = stripeCustomerId;
      } else if (ctx.user.email) {
        sessionParams.customer_email = ctx.user.email;
      }

      const session = await stripe.checkout.sessions.create(sessionParams);
      if (!session.url) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Stripe did not return a checkout URL. Please try again.",
        });
      }
      return { url: session.url as string, isSuperAdmin: false };
    }),

  /** After Checkout redirect: confirm the session with Stripe and sync the tier immediately. */
  confirmCheckout: protectedProcedure
    .input(z.object({ sessionId: z.string().min(1).max(255) }))
    .mutation(async ({ ctx, input }) => {
      const session = await getStripe().checkout.sessions.retrieve(input.sessionId);
      if (session.client_reference_id !== ctx.user.id.toString()) {
        throw new TRPCError({ code: "FORBIDDEN", message: "This checkout belongs to another account." });
      }
      const subId = typeof session.subscription === "string" ? session.subscription : session.subscription?.id ?? null;
      if (session.status === "complete" && subId) await syncSubscription(ctx.user.id, subId);
      return getAccess(ctx.user);
    }),

  getSubscriptionStatus: protectedProcedure.query(async ({ ctx }) => {
    const a = await getAccess(ctx.user);
    return { status: a.status, tier: a.tier, isSuperAdmin: a.isSuperAdmin };
  }),

  /**
   * Create a Stripe Customer Portal session for managing billing.
   */
  createPortalSession: protectedProcedure.mutation(async ({ ctx }) => {
    if (isSuperAdmin(ctx.user)) {
      return { url: null, isSuperAdmin: true };
    }
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
    const rows = await db.select().from(users).where(eq(users.id, ctx.user.id)).limit(1);
    const stripeCustomerId = rows[0]?.stripeCustomerId;
    if (!stripeCustomerId) throw new TRPCError({ code: "NOT_FOUND", message: "No Stripe customer found. Please complete a checkout first." });
    const stripe = getStripe();
    const origin = ctx.req.headers.origin as string ?? ENV.appBaseUrl;
    const session = await stripe.billingPortal.sessions.create({
      customer: stripeCustomerId,
      return_url: `${origin}/settings`,
    });
    return { url: session.url, isSuperAdmin: false };
  }),

  /**
   * Fetch the last 5 Stripe invoices for the authenticated user.
   * Returns a safe, minimal shape — no raw Stripe objects exposed.
   */
  getInvoices: protectedProcedure.query(async ({ ctx }) => {
    if (isSuperAdmin(ctx.user)) {
      return { invoices: [], isSuperAdmin: true };
    }
    const db = await getDb();
    if (!db) return { invoices: [], isSuperAdmin: false };
    const rows = await db.select().from(users).where(eq(users.id, ctx.user.id)).limit(1);
    const stripeCustomerId = rows[0]?.stripeCustomerId;
    if (!stripeCustomerId) return { invoices: [], isSuperAdmin: false };
    try {
      const stripe = getStripe();
      const list = await stripe.invoices.list({ customer: stripeCustomerId, limit: 5 });
      const invoices = list.data.map((inv: Stripe.Invoice) => ({
        id: inv.id,
        number: inv.number ?? "—",
        date: inv.created,           // Unix timestamp (seconds)
        amountPaid: inv.amount_paid, // cents
        currency: inv.currency.toUpperCase(),
        status: inv.status ?? "unknown",
        pdfUrl: inv.invoice_pdf ?? null,
        hostedUrl: inv.hosted_invoice_url ?? null,
      }));
      return { invoices, isSuperAdmin: false };
    } catch (err) {
      console.warn("[Stripe] getInvoices failed:", err);
      return { invoices: [], isSuperAdmin: false };
    }
  }),
});
