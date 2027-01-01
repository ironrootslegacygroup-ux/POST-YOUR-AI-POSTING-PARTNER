import { describe, expect, it, vi } from "vitest";
import { pickBestSlot, sampleFromMetrics, personalBestHourFromLabel, zonedParts, localDayKey } from "./scheduler";
import { countOnLocalDay, processScheduledPost, type ProcessDeps, type ScheduledRow } from "./autopublish";

const TZ = "America/New_York";
// Fri Jan 1 2027, 10:00 ET = 15:00 UTC.
const NOW = new Date("2027-01-01T15:00:00Z");
const et = (d: Date) => zonedParts(d, TZ);

describe("slot picker: cap + queue awareness", () => {
  it("skips a day already at 2 posts and never reuses an occupied slot", () => {
    const occupied = [new Date("2027-01-01T22:00:00Z"), new Date("2027-01-01T23:00:00Z")]; // Fri 5pm, 6pm ET
    const slot = pickBestSlot({ now: NOW, timeZone: TZ, occupied, personalBestHour: 17 });
    expect(localDayKey(slot.at, TZ)).not.toBe(localDayKey(NOW, TZ));
    expect(occupied.map((o) => +o)).not.toContain(+slot.at);
  });

  it("as the queue grows, later picks work around earlier ones (no overlap, max 2/day)", () => {
    const occupied: Date[] = [new Date("2027-01-01T22:00:00Z"), new Date("2027-01-01T23:00:00Z")];
    for (let i = 0; i < 8; i++) {
      const slot = pickBestSlot({ now: NOW, timeZone: TZ, occupied, personalBestHour: 17 });
      expect(occupied.map((o) => +o)).not.toContain(+slot.at);
      occupied.push(slot.at);
      expect(countOnLocalDay(occupied, slot.at)).toBeLessThanOrEqual(2);
    }
    const perDay = new Map<string, number>();
    for (const o of occupied) perDay.set(localDayKey(o, TZ), (perDay.get(localDayKey(o, TZ)) ?? 0) + 1);
    expect(Math.max(...perDay.values())).toBeLessThanOrEqual(2);
  });

  it("spreads a second same-day slot away from the first", () => {
    const occupied = [new Date("2027-01-02T22:00:00Z")]; // Sat 5pm ET, queue otherwise empty, today full
    occupied.push(new Date("2027-01-01T22:00:00Z"), new Date("2027-01-01T23:00:00Z"));
    const slot = pickBestSlot({ now: NOW, timeZone: TZ, occupied, personalBestHour: 17 });
    if (localDayKey(slot.at, TZ) === "2027-1-2") expect(Math.abs(et(slot.at).hour - 17)).toBeGreaterThanOrEqual(3);
  });
});

describe("slot picker: engagement ranking", () => {
  it("ranks by measured weekday+hour engagement", () => {
    // Strong history: Saturdays 6pm ET huge, everything else small.
    const samples = [
      { postedAt: new Date("2026-12-05T23:00:00Z"), views: 5000, likes: 400 }, // Sat 6pm ET
      { postedAt: new Date("2026-12-12T23:00:00Z"), views: 6000, likes: 500 },
      { postedAt: new Date("2026-12-19T23:00:00Z"), views: 5500, likes: 450 },
      { postedAt: new Date("2026-12-07T15:00:00Z"), views: 100, likes: 5 }, // Mon 10am
      { postedAt: new Date("2026-12-08T15:00:00Z"), views: 120, likes: 6 },
      { postedAt: new Date("2026-12-09T15:00:00Z"), views: 90, likes: 4 },
    ];
    const slot = pickBestSlot({ now: NOW, timeZone: TZ, samples });
    expect(slot.source).toBe("engagement");
    expect(slot.sampleCount).toBe(6);
    expect(et(slot.at).weekday).toBe(6); // Saturday
    expect(et(slot.at).hour).toBe(18);
  });

  it("falls back to personal best, then defaults, labeled estimated", () => {
    const personal = pickBestSlot({ now: NOW, timeZone: TZ, samples: [], personalBestHour: 17 });
    expect(personal.source).toBe("personal_best");
    expect(personal.reason).toMatch(/estimated/);
    const dflt = pickBestSlot({ now: NOW, timeZone: TZ, samples: [] });
    expect(dflt.source).toBe("default");
    expect(dflt.reason).toMatch(/estimated/);
  });

  it("unavailable metrics are excluded, never treated as zero", () => {
    expect(sampleFromMetrics(NOW, JSON.stringify({ views: null, likes: null }))).toBeNull();
    expect(sampleFromMetrics(NOW, "not json")).toBeNull();
    expect(sampleFromMetrics(NOW, JSON.stringify({ views: 100 }))?.views).toBe(100);
  });

  it("parses personal-layer best-time labels", () => {
    expect(personalBestHourFromLabel("afternoon (3-7pm ET)")).toBe(17);
    expect(personalBestHourFromLabel("morning (6-11am ET)")).toBe(9); // 8.5 rounds to 9? Math.round(8.5)=9
    expect(personalBestHourFromLabel(null)).toBeNull();
  });
});

describe("due processor honesty", () => {
  const row: ScheduledRow = { id: 1, userId: 87, draftId: 218, platform: "instagram", connectionId: 5, status: "pending" };
  const deps = (publish: ProcessDeps["publish"]): ProcessDeps & { rows: Record<string, unknown>[]; drafts: string[]; notes: string[] } => {
    const rows: Record<string, unknown>[] = [], drafts: string[] = [], notes: string[] = [];
    return {
      rows, drafts, notes, publish,
      setRow: async (_id, patch) => { rows.push(patch); },
      setDraftStatus: async (_d, _u, s) => { drafts.push(s); },
      notify: async (_u, title) => { notes.push(title); },
      getUser: async () => ({ id: 87 }) as never,
    };
  };

  it("marks posted only after platform confirmation, no invented ID", async () => {
    const d = deps(async () => ({ success: true, failures: [] }));
    expect(await processScheduledPost(row, d)).toBe("posted");
    const posted = d.rows.find((r) => r.status === "posted");
    expect(posted).toBeTruthy();
    expect(posted).not.toHaveProperty("platformPostId");
    expect(JSON.stringify(d.rows)).not.toMatch(/sim_/);
  });

  it("failure is marked failed with reason, draft back to approved, creator notified", async () => {
    const d = deps(async () => ({ success: false, failures: [{ platform: "instagram", reason: "Brand routing blocked: no allowed truck connection for instagram." }] }));
    expect(await processScheduledPost(row, d)).toBe("failed");
    const failed = d.rows.find((r) => r.status === "failed");
    expect(String(failed?.errorMessage)).toMatch(/Brand routing blocked/);
    expect(d.rows.some((r) => r.status === "posted")).toBe(false);
    expect(d.drafts[d.drafts.length - 1]).toBe("approved");
    expect(d.notes.join(" ")).toMatch(/didn't go out/);
  });

  it("thrown publish errors (incl. brand routing) fail honestly", async () => {
    const d = deps(async () => { throw new Error("Brand routing blocked"); });
    expect(await processScheduledPost(row, d)).toBe("failed");
    expect(d.rows.some((r) => r.status === "posted")).toBe(false);
  });

  it("non-pending rows are skipped, publish never called", async () => {
    const publish = vi.fn(async () => ({ success: true, failures: [] }));
    const d = deps(publish);
    expect(await processScheduledPost({ ...row, status: "posted" }, d)).toBe("skipped");
    expect(publish).not.toHaveBeenCalled();
  });
});
