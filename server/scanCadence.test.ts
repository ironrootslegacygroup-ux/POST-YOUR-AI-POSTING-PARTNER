import { describe, expect, it, vi } from "vitest";
import {
  assessTweakRecovery, buildMonthlyCoreReview, detectStyleDrop,
  getDueScans, resolveScanCadenceConfig, runDueScans,
  summarizeWeeklyPatterns, type OwnPostMetric,
} from "./scanCadence";

const post = (id: number, views: number, day: number, styleKey = "fast-cuts"): OwnPostMetric => ({
  id, views, styleKey, postedAt: new Date(Date.UTC(2026, 11, day)).toISOString(),
});

describe("scan cadence config", () => {
  it("defaults to daily+weekly+monthly, 30% / 500 views", () => {
    const c = resolveScanCadenceConfig();
    expect(c.daily).toEqual({ enabled: true, intervalHours: 24 });
    expect(c.weekly.intervalDays).toBe(7);
    expect(c.monthly.intervalDays).toBe(30);
    expect(c.dropPercentThreshold).toBe(30);
    expect(c.dropViewsThreshold).toBe(500);
  });
  it("is configurable via input and env", () => {
    const c = resolveScanCadenceConfig({ dropViewsThreshold: 100 }, { SCAN_DROP_PERCENT_THRESHOLD: "10", SCAN_WEEKLY_ENABLED: "false" });
    expect(c.dropViewsThreshold).toBe(100);
    expect(c.dropPercentThreshold).toBe(10);
    expect(c.weekly.enabled).toBe(false);
  });
});

describe("detectStyleDrop", () => {
  it("flags a 1000-view same-style drop next day and makes a testing candidate", () => {
    const r = detectStyleDrop([post(1, 2000, 20), post(2, 2100, 21), post(3, 1900, 22), post(4, 1000, 23)]);
    expect(r.flagged).toBe(true);
    expect(r.baselineSource).toBe("same_style");
    expect(r.baselineViews).toBe(2000);
    expect(r.dropViews).toBe(1000);
    expect(r.dropPercent).toBe(50);
    expect(r.testingCandidate?.status).toBe("testing");
    expect(r.testingCandidate?.rule).toContain("exactly one");
    expect(r.coreRulesChanged).toBe(false);
  });
  it("flags >30% even under 500 views, and >500 even under 30%", () => {
    expect(detectStyleDrop([post(1, 1000, 20), post(2, 1000, 21), post(3, 600, 22)]).flagged).toBe(true);
    expect(detectStyleDrop([post(1, 10000, 20), post(2, 10000, 21), post(3, 9400, 22)]).flagged).toBe(true);
  });
  it("does not flag within thresholds or at exactly the thresholds", () => {
    expect(detectStyleDrop([post(1, 2000, 20), post(2, 2000, 21), post(3, 1600, 22)]).flagged).toBe(false);
    expect(detectStyleDrop([post(1, 1000, 20), post(2, 1000, 21), post(3, 700, 22)]).flagged).toBe(false);
  });
  it("honours custom thresholds", () => {
    const posts = [post(1, 2000, 20), post(2, 2000, 21), post(3, 1000, 22)];
    expect(detectStyleDrop(posts, { dropPercentThreshold: 60, dropViewsThreshold: 2000 }).flagged).toBe(false);
  });
  it("falls back to personal baseline when same-style history is thin", () => {
    const r = detectStyleDrop([post(1, 2000, 20, "a"), post(2, 2000, 21, "b"), post(3, 500, 22, "new-style")]);
    expect(r.baselineSource).toBe("personal");
    expect(r.flagged).toBe(true);
  });
  it("ignores other styles when same-style baseline exists", () => {
    const r = detectStyleDrop([post(1, 9000, 19, "other"), post(2, 2000, 20), post(3, 2000, 21), post(4, 1900, 22)]);
    expect(r.baselineViews).toBe(2000);
    expect(r.flagged).toBe(false);
  });
  it("reports insufficient baseline instead of guessing", () => {
    expect(detectStyleDrop([post(1, 100, 22)]).reason).toBe("insufficient_baseline");
    expect(detectStyleDrop([]).reason).toBe("no_posts");
  });
});

describe("cadence scheduling", () => {
  it("all three are due when never run, with required actions", () => {
    const due = getDueScans("2026-12-23T12:00:00Z", {});
    expect(due.map((d) => [d.kind, d.due])).toEqual([["daily", true], ["weekly", true], ["monthly", true]]);
    expect(due[0].actions).toContain("competitor_scan");
    expect(due[0].actions).toContain("own_analytics_scan");
    expect(due[1].actions).toEqual(["pattern_rollup"]);
    expect(due[2].actions).toEqual(["core_review"]);
    expect(due.every((d) => d.autoChangeCoreRules === false)).toBe(true);
  });
  it("respects last-run intervals and disabled cadences", () => {
    const due = getDueScans("2026-12-23T12:00:00Z", { daily: "2026-12-23T00:00:00Z", weekly: "2026-12-10T12:00:00Z", monthly: "2026-12-01T12:00:00Z" });
    expect(due.map((d) => d.due)).toEqual([false, true, false]);
    expect(getDueScans("2026-12-23T12:00:00Z", {}, { daily: { enabled: false } })[0].due).toBe(false);
  });
  it("runDueScans: daily competitor+own, candidate on drop, weekly+monthly, no core change", async () => {
    const competitorScan = vi.fn(async () => ({ ok: true }));
    const createTestingCandidate = vi.fn(async (c: unknown) => ({ id: 9, c }));
    const recordRun = vi.fn(async () => undefined);
    const posts = [post(1, 2000, 20), post(2, 2000, 21), post(3, 1000, 23)];
    const r = await runDueScans({ now: "2026-12-23T12:00:00Z", hooks: {
      competitorScan, createTestingCandidate, recordRun,
      ownAnalyticsScan: async () => posts,
    } });
    expect(competitorScan).toHaveBeenCalledOnce();
    expect(createTestingCandidate).toHaveBeenCalledOnce();
    expect(recordRun.mock.calls.map((c) => c[0])).toEqual(["daily", "weekly", "monthly"]);
    expect(r.scans.every((s) => s.ran)).toBe(true);
    expect(r.coreRulesChanged).toBe(false);
  });
  it("runDueScans isolates a failing hook", async () => {
    const r = await runDueScans({ now: "2026-12-23T12:00:00Z", hooks: {
      competitorScan: async () => { throw new Error("boom"); },
      ownAnalyticsScan: async () => [],
    } });
    expect(r.scans[0]).toMatchObject({ kind: "daily", ran: false, error: "boom" });
    expect(r.scans[1].ran).toBe(true);
  });
});

describe("weekly, monthly, recovery", () => {
  it("weekly rollup groups styles by median", () => {
    const r = summarizeWeeklyPatterns([post(1, 2000, 22, "a"), post(2, 1000, 22, "b"), post(3, 500, 1, "a")], "2026-12-23T12:00:00Z");
    expect(r.postCount).toBe(2);
    expect(r.bestStyle).toBe("a");
    expect(r.weakestStyle).toBe("b");
  });
  it("monthly review recommends only, never auto-applies", () => {
    const r = buildMonthlyCoreReview({ coreRules: [{ rule: "x" }], candidates: [{ id: 1, rule: "tweak", status: "testing" }, { id: 2, rule: "done", status: "promoted" }] });
    expect(r.autoApply).toBe(false);
    expect(r.coreRulesChanged).toBe(false);
    expect(r.recommendations).toHaveLength(1);
  });
  it("recovery after tweak identifies likely cause", () => {
    expect(assessTweakRecovery({ baselineViews: 2000, droppedViews: 1000, nextViews: 1950 }).recovered).toBe(true);
    expect(assessTweakRecovery({ baselineViews: 2000, droppedViews: 1000, nextViews: 1100 }).recovered).toBe(false);
  });
});
