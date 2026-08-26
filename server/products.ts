/**
 * Post subscription products — live Stripe Price IDs.
 *
 * Post Pro Creator      $79/mo  → price_1TxtzxIZVIhtV1T37deZmKPr
 * Post Business Suite  $179/mo  → price_1Txu4OIZVIhtV1T3N7IUyHLQ
 *
 * Env vars STRIPE_PRICE_PRO / STRIPE_PRICE_TOP_TIER override the hardcoded
 * fallbacks so IDs can be rotated without a code deploy.
 */
export const STRIPE_PRICES = {
  pro: {
    priceId: process.env.STRIPE_PRICE_PRO ?? "price_1TxtzxIZVIhtV1T37deZmKPr",
    name: "Post Pro Creator",
    amount: 7900, // $79.00 in cents
    interval: "month" as const,
    tier: "pro" as const,
  },
  top_tier: {
    priceId: process.env.STRIPE_PRICE_TOP_TIER ?? "price_1Txu4OIZVIhtV1T3N7IUyHLQ",
    name: "Post Business Suite",
    amount: 17900, // $179.00 in cents
    interval: "month" as const,
    tier: "top_tier" as const,
  },
} as const;

export type StripePriceTier = keyof typeof STRIPE_PRICES;

/** Reverse-lookup: given a Stripe Price ID, return the internal tier. */
export function tierFromPriceId(priceId: string): "pro" | "top_tier" | null {
  if (priceId === STRIPE_PRICES.pro.priceId) return "pro";
  if (priceId === STRIPE_PRICES.top_tier.priceId) return "top_tier";
  return null;
}
