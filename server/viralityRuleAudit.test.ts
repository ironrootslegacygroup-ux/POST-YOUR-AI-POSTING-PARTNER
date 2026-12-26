import { describe, expect, it } from "vitest";
import { KEPT_CRAFT_RULES, classifyViralityRule, isRuleAllowedForEditor } from "./viralityRuleAudit";
import { sanitizePersonalPlan } from "./coreEnforce";

describe("virality rule audit quarantine", () => {
  it("keeps canonical craft small and complete", () => {
    expect(KEPT_CRAFT_RULES.length).toBeLessThanOrEqual(10);
    const all = KEPT_CRAFT_RULES.map(r => r.rule).join(" ");
    expect(all).toMatch(/first 2 seconds/); expect(all).toMatch(/cut dead parts/);
    expect(all).toMatch(/One caption line/); expect(all).toMatch(/2 videos per day/);
    expect(all).toMatch(/1151/);
  });
  it("quarantines evolved/trend fake-scan rules even if active", () => {
    for (const source of ["evolved", "trend"]) {
      const r = { rule: "Competitors use a search fakeout; trending audio lifts views 3x", category: "trend", source, isActive: true };
      expect(classifyViralityRule(r).verdict).toBe("quarantine");
      expect(isRuleAllowedForEditor(r)).toBe(false);
    }
  });
  it("quarantines clutter and invented metrics even from core", () => {
    expect(isRuleAllowedForEditor({ rule: "Add HOOK LAB pinned label, WAIT FOR IT", source: "core", isActive: true })).toBe(false);
    expect(isRuleAllowedForEditor({ rule: "This hook gets 40% more retention", source: "core", isActive: true })).toBe(false);
  });
  it("allows a plain core craft rule", () => {
    expect(isRuleAllowedForEditor({ rule: "Open on the payoff moment, keep captions to one line", source: "core", isActive: true })).toBe(true);
    expect(isRuleAllowedForEditor({ rule: "Open on the payoff moment", source: "core", isActive: false })).toBe(false);
  });
  it("editor plan sanitization still strips clutter beats", () => {
    const plan: any = { hook: "WAIT FOR IT", lines: ["HOOK LAB"], hashtags: ["food"], cta: "Stitch your take", endPrompt: "Pinned comment", pinned: "HOOK LAB", beats: [{text:"Search: best",start:0,end:1},{text:"Egg or meat wins?",start:0.2,end:1.8},{text:"Sizzle",start:1.5,end:2.5},{text:"Stitch",start:3,end:4},{text:"Save this",start:9,end:11}], targetLengthSec: 26, maxShotSec: 2.5, openingFlash: true, cards: [], reactions: [] };
    const out: any = sanitizePersonalPlan(plan);
    expect(JSON.stringify(out)).not.toMatch(/search fakeout|HOOK LAB|WAIT FOR IT/i);
  });
});
