import { describe, expect, it } from "vitest";
import { PACKS, packFromSession } from "./packs";

describe("fair packs", () => {
  it("catalog matches approved pricing", () => {
    expect(PACKS.chat_250).toMatchObject({ kind: "chat", qty: 250, amountCents: 500 });
    expect(PACKS.chat_600).toMatchObject({ kind: "chat", qty: 600, amountCents: 1000 });
    expect(PACKS.chat_1400).toMatchObject({ kind: "chat", qty: 1400, amountCents: 2000 });
    expect(PACKS.edit_5).toMatchObject({ kind: "edit", qty: 5, amountCents: 1500 });
    expect(PACKS.edit_10).toMatchObject({ kind: "edit", qty: 10, amountCents: 2500 });
    expect(PACKS.edit_20).toMatchObject({ kind: "edit", qty: 20, amountCents: 4500 });
  });

  const paid = {
    mode: "payment", payment_status: "paid", amount_total: 1000,
    metadata: { user_id: "42", pack_id: "chat_600", pack_kind: "chat", qty: "600" },
  };
  it("accepts a paid pack session at catalog price", () => {
    expect(packFromSession(paid)).toEqual({ packId: "chat_600", kind: "chat", qty: 600, amountCents: 1000, userId: 42 });
  });
  it("rejects unpaid, wrong amount, tampered qty, subscription mode, unknown pack", () => {
    expect(packFromSession({ ...paid, payment_status: "unpaid" })).toBeNull();
    expect(packFromSession({ ...paid, amount_total: 100 })).toBeNull();
    expect(packFromSession({ ...paid, metadata: { ...paid.metadata, qty: "99999" } })).toBeNull();
    expect(packFromSession({ ...paid, mode: "subscription" })).toBeNull();
    expect(packFromSession({ ...paid, metadata: { ...paid.metadata, pack_id: "free_money" } })).toBeNull();
    expect(packFromSession({ ...paid, metadata: { ...paid.metadata, user_id: "x" } })).toBeNull();
  });
});
