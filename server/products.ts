/**
 * POST subscription products. Free = no active Stripe subscription.
 * Starter $49/mo (env STRIPE_PRICE_PRO) · Pro $149/mo (env STRIPE_PRICE_TOP_TIER).
 * No hardcoded fallbacks so a misconfigured account fails loudly.
 */
export const STRIPE_PRICES = {
  starter: {
    priceId: process.env.STRIPE_PRICE_PRO ?? "",
    name: "POST Starter",
    amount: 4900,
    interval: "month" as const,
    tier: "starter" as const,
  },
  pro: {
    priceId: process.env.STRIPE_PRICE_TOP_TIER ?? "",
    name: "POST Pro",
    amount: 14900,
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
