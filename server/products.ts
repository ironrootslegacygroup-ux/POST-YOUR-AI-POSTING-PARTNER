/**
 * POST subscription products. Free = no active Stripe subscription.
 * Creator $79/mo (env STRIPE_PRICE_PRO) · Business $179/mo (env STRIPE_PRICE_TOP_TIER).
 * First 20 sign-ups get 30 days free (see stripe router checkout trial logic).
 * No hardcoded fallbacks so a misconfigured account fails loudly.
 */
export const STRIPE_PRICES = {
  starter: {
    priceId: process.env.STRIPE_PRICE_PRO ?? "",
    name: "Creator",
    amount: 7900,
    interval: "month" as const,
    tier: "starter" as const,
  },
  pro: {
    priceId: process.env.STRIPE_PRICE_TOP_TIER ?? "",
    name: "Business",
    amount: 17900,
    interval: "month" as const,
    tier: "pro" as const,
  },
} as const;

export type StripePriceTier = keyof typeof STRIPE_PRICES;

/** Reverse-lookup: given a Stripe Price ID, return the internal tier. */
export function tierFromPriceId(priceId: string): "starter" | "pro" | null {
  if (priceId && priceId === STRIPE_PRICES.starter.priceId) return "starter";
  if (priceId && priceId === STRIPE_PRICES.pro.priceId) return "pro";
  return null;
}
