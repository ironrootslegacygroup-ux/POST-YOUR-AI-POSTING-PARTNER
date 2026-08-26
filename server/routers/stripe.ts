import { z } from "zod";
import type Stripe from "stripe";
import { TRPCError } from "@trpc/server";
import { protectedProcedure, router } from "../_core/trpc";
import { getStripe } from "../stripe";
import { STRIPE_PRICES } from "../products";
import { isSuperAdmin } from "../_core/security";
import { getDb } from "../db";
import { users } from "../../drizzle/schema";
import { eq } from "drizzle-orm";

export const stripeRouter = router({
  /**
   * Create a Stripe Checkout Session for upgrading to Pro or Top Tier.
   * Returns the session URL which the frontend opens in a new tab.
   */
  createCheckoutSession: protectedProcedure
    .input(z.object({ tier: z.enum(["pro", "top_tier"]) }))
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
          message: `Stripe price ID for ${input.tier} is not configured. Please set STRIPE_PRICE_PRO or STRIPE_PRICE_TOP_TIER in Settings → Secrets.`,
        });
      }

      const origin = ctx.req.headers.origin as string ?? "https://ai-videopst-jjxu76hj.manus.space";

      // Upsert Stripe customer so we can track subscriptions per user
      const db = await getDb();
      let stripeCustomerId: string | undefined;
      if (db) {
        const rows = await db.select().from(users).where(eq(users.id, ctx.user.id)).limit(1);
        stripeCustomerId = rows[0]?.stripeCustomerId ?? undefined;
      }

      const sessionParams: Parameters<typeof stripe.checkout.sessions.create>[0] = {
        mode: "subscription",
        line_items: [{ price: priceConfig.priceId, quantity: 1 }],
        success_url: `${origin}/dashboard?upgrade=success&tier=${input.tier}`,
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

  /**
   * Get the current user's Stripe subscription status (for billing portal link).
   */
  getSubscriptionStatus: protectedProcedure.query(async ({ ctx }) => {
    if (isSuperAdmin(ctx.user)) {
      return { status: "active", tier: "super_admin", isSuperAdmin: true };
    }
    const db = await getDb();
    if (!db) return { status: "none", tier: ctx.user.tier, isSuperAdmin: false };
    const rows = await db.select().from(users).where(eq(users.id, ctx.user.id)).limit(1);
    const user = rows[0];
    if (!user?.stripeSubscriptionId) {
      return { status: "none", tier: ctx.user.tier, isSuperAdmin: false };
    }
    try {
      const stripe = getStripe();
      const sub = await stripe.subscriptions.retrieve(user.stripeSubscriptionId);
      return { status: sub.status, tier: ctx.user.tier, isSuperAdmin: false };
    } catch {
      return { status: "unknown", tier: ctx.user.tier, isSuperAdmin: false };
    }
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
    const origin = ctx.req.headers.origin as string ?? "https://ai-videopst-jjxu76hj.manus.space";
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
