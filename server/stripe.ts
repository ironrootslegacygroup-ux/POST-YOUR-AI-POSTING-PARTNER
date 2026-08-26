import Stripe from "stripe";
import { ENV } from "./_core/env";
import { TRPCError } from "@trpc/server";

let _stripe: Stripe | null = null;

export function getStripe(): Stripe {
  if (!_stripe) {
    if (!ENV.stripeSecretKey) {
      // Throw TRPCError so tRPC serializes it correctly.
      // A plain Error here bypasses tRPC serialization and causes
      // "Unable to transform response from server" on the client.
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Payment system is not configured. Please contact support.",
      });
    }
    _stripe = new Stripe(ENV.stripeSecretKey, {
      apiVersion: "2026-06-24.dahlia",
    });
  }
  return _stripe;
}
