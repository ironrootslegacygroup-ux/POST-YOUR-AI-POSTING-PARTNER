import { describe, expect, it } from "vitest";
import { anonymizeForPooledCore, normalizeHandle, normalizeHashtag, routeCreatorNiches, slugifyNiche } from "./nicheRegistry";
import { buildBusinessDiscoveryUrl, canPromoteToCore, fetchHashtagMedia, hashtagScanEnabled, parseBusinessDiscovery, validateTikTokManual } from "./competitorScan";

describe("niche routing (niche-agnostic)", () => {
  it("food is a seed, any new niche routes without code changes", () => {
    const r = routeCreatorNiches(["Food", "Underwater Basket Weaving", "fitness", "food"]);
    expect(r.map(x => x.slug)).toEqual(["food", "underwater-basket-weaving", "fitness"]);
    expect(r[0]).toMatchObject({ isPrimary: true, isSeed: true });
    expect(r[1].isSeed).toBe(false);
  });
  it("slugifies shoppable and normalizes handles/hashtags", () => {
    expect(slugifyNiche("Products / Shoppable")).toBe("products-shoppable");
    expect(normalizeHandle("https://instagram.com/@Some.Creator/")).toBe("some.creator");
    expect(normalizeHashtag("#FoodTok")).toBe("foodtok");
  });
  it("pooled core rows are anonymized", () => {
    const out: any = anonymizeForPooledCore({ userId: 7, accountHandle: "x", nicheId: 1, likeCount: 5 });
    expect(out).toEqual({ nicheId: 1, likeCount: 5 });
  });
});
describe("real scan parsing", () => {
  it("parses Business Discovery measured media, views never guessed", () => {
    const rows = parseBusinessDiscovery({ business_discovery: { username: "ChefX", followers_count: 1000, media: { data: [
      { id: "1", caption: "hi", media_type: "VIDEO", permalink: "https://instagram.com/reel/1", timestamp: "2026-12-20T00:00:00+0000", like_count: 50, comments_count: 4 } ] } } });
    expect(rows[0]).toMatchObject({ accountHandle: "chefx", likeCount: 50, commentsCount: 4, viewCount: null, source: "ig_business_discovery" });
    expect(decodeURIComponent(buildBusinessDiscoveryUrl("123", "@ChefX", "TOKEN"))).toContain("business_discovery.username(chefx)");
  });
  it("hashtag scan is off until App Review flag", async () => {
    expect(hashtagScanEnabled({})).toBe(false);
    await expect(fetchHashtagMedia({ hashtag: "foodtok", env: {} })).rejects.toThrow(/App Review/);
  });
  it("TikTok is manual only", () => {
    expect(validateTikTokManual({ url: "https://www.tiktok.com/@x/video/1", viewCount: 10 }).source).toBe("tiktok_manual");
    expect(() => validateTikTokManual({ url: "https://example.com/x" })).toThrow();
    expect(() => validateTikTokManual({})).toThrow(/manual/);
  });
});
describe("testing-layer promotion gate", () => {
  const ev = { mediaCount: 30, accountCount: 5, nicheCount: 2, source: "ig_business_discovery", measuredAt: "2026-12-22" };
  it("scan candidate with thin evidence cannot promote", () => {
    expect(canPromoteToCore({ rule: "Open on the payoff moment", nicheId: 1, status: "testing", evidence: { mediaCount: 2, accountCount: 1, nicheCount: 1 } }).ok).toBe(false);
    expect(canPromoteToCore({ rule: "Open on the payoff moment", nicheId: 1, status: "testing", evidence: null }).ok).toBe(false);
  });
  it("measured pooled candidate passes; clutter/invented metric still blocked by classifier", () => {
    expect(canPromoteToCore({ rule: "Open on the payoff moment, one caption line", nicheId: null, status: "testing", evidence: ev }).ok).toBe(true);
    expect(canPromoteToCore({ rule: "Add HOOK LAB pinned label", nicheId: null, status: "testing", evidence: ev }).ok).toBe(false);
    expect(canPromoteToCore({ rule: "This gets 40% more retention", nicheId: null, status: "testing", evidence: ev }).ok).toBe(false);
  });
  it("pooled rule needs cross-niche evidence", () => {
    expect(canPromoteToCore({ rule: "Open on the payoff moment", nicheId: null, status: "testing", evidence: { ...ev, nicheCount: 1 } }).ok).toBe(false);
  });
});
