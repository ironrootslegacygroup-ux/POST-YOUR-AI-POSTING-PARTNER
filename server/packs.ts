/** One-time fair packs approved by Joseph Dec 26, 2026. No Stripe products needed: inline price_data. */
export const PACKS = {
  chat_250: { kind: "chat", qty: 250, amountCents: 500, label: "250 chat messages" },
  chat_600: { kind: "chat", qty: 600, amountCents: 1000, label: "600 chat messages" },
  chat_1400: { kind: "chat", qty: 1400, amountCents: 2000, label: "1,400 chat messages" },
  edit_5: { kind: "edit", qty: 5, amountCents: 1500, label: "5 video edits" },
  edit_10: { kind: "edit", qty: 10, amountCents: 2500, label: "10 video edits" },
  edit_20: { kind: "edit", qty: 20, amountCents: 4500, label: "20 video edits" },
} as const;

export type PackId = keyof typeof PACKS;
export const PACK_IDS = Object.keys(PACKS) as PackId[];
export const isPackId = (v: unknown): v is PackId => typeof v === "string" && v in PACKS;

/** Validate a completed Stripe Checkout session really is a paid pack at catalog price. */
export function packFromSession(s: {
  mode?: string | null;
  payment_status?: string | null;
  amount_total?: number | null;
  metadata?: Record<string, string> | null;
}): { packId: PackId; kind: "chat" | "edit"; qty: number; amountCents: number; userId: number } | null {
  const packId = s.metadata?.pack_id;
  if (!isPackId(packId)) return null;
  const pack = PACKS[packId];
  const userId = Number(s.metadata?.user_id);
  if (!Number.isInteger(userId) || userId <= 0) return null;
  if (s.mode !== "payment" || s.payment_status !== "paid") return null;
  if (s.amount_total !== pack.amountCents) return null;
  if (s.metadata?.pack_kind !== pack.kind || Number(s.metadata?.qty) !== pack.qty) return null;
  return { packId, kind: pack.kind, qty: pack.qty, amountCents: pack.amountCents, userId };
}
