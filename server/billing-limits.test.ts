import { describe, expect, it } from "vitest";
import { CHAT_LIMITS, EDIT_LIMITS } from "./billing";

describe("billing limits", () => {
  it("has the expected chat limits", () => {
    expect(CHAT_LIMITS).toEqual({ free: 25, starter: 500, pro: 1500 });
  });

  it("has the expected edit limits", () => {
    expect(EDIT_LIMITS).toEqual({ free: 5, starter: 30, pro: 100 });
  });
});
