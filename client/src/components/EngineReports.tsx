import { trpc } from "@/lib/trpc";

type Weekly = {
  accountsChecked: string[]; measuredVideos: number; minSamplesPerRule: number;
  ruleStats: { id: number; samples: number; lift: number | null; verdict: string }[];
  rewrite: { before: number; after: number; changes: { change: string; rule: string }[] } | { skipped: string };
};
type Daily = { profilesRefreshed: number; source: string; profiles: { userId: number; playbooks: { niche: string; avgShotSec: number; transitions: string[]; textAnimation: string; beatSync: boolean; musicMood: string; targetLengthSec: number; evidence?: { source: string; ownSamples: number } }[] }[] };

const when = (t: number) => new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Owner-only: latest weekly metrics scan + daily niche refresh. */
type Stat = { n: number; mean: number };
const POS = ["open", "mid", "end"] as const;
const POS_LABEL = { open: "Opening", mid: "Mid-video", end: "End" };

function CtaLearning() {
  const { data } = trpc.viralityEngine.ctaLearning.useQuery(undefined, { refetchInterval: 300_000 });
  return (
    <div className="rounded-xl border border-border bg-card p-4 space-y-2 text-sm md:col-span-2" data-testid="cta-learning-report">
      <h3 className="font-semibold">CTA placement learning</h3>
      <p className="text-xs text-muted-foreground">Each version tests opening / mid / end. After 2+ measured posts per position POST uses the winner, re-testing another position ~1 in 5 videos.</p>
      {!data?.length ? <p className="text-xs text-muted-foreground" data-testid="cta-learning-empty">No measured POST videos yet — every new edit is still exploring all three positions.</p> : (
        <ul className="text-xs space-y-1">
          {data.map((r, i) => (
            <li key={i} data-testid={`cta-learning-row-${i}`}>
              <b>{r.business}</b> · {r.version === "tiktok" ? "TikTok" : "Reels/Facebook"} · best: {r.best ? POS_LABEL[r.best] : "still testing"} — {POS.map((p) => `${POS_LABEL[p]} ${(r.stats as Record<string, Stat>)[p].n} posts (${(r.stats as Record<string, Stat>)[p].mean}x)`).join(" · ")}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function EngineReports() {
  const { data } = trpc.viralityEngine.reports.useQuery(undefined, { refetchInterval: 120_000 });
  const weekly = data?.find((r) => r.kind === "weekly_metrics");
  const daily = data?.find((r) => r.kind === "daily_niche");
  const w = weekly?.summary as Weekly | undefined;
  const d = daily?.summary as Daily | undefined;
  const card = "rounded-xl border border-border bg-card p-4 space-y-2 text-sm";
  return (
    <div className="grid gap-4 md:grid-cols-2" data-testid="engine-reports">
      <CtaLearning />
      <div className={card} data-testid="weekly-metrics-report">
        <div className="flex justify-between"><h3 className="font-semibold">Weekly metrics scan</h3><span className="text-xs text-muted-foreground">{weekly ? when(weekly.createdAt) : "runs Mondays"}</span></div>
        {!w ? <p className="text-muted-foreground text-xs">No weekly scan yet.</p> : (
          <>
            <p className="text-xs text-muted-foreground">{w.measuredVideos} measured POST videos · rule changes need ≥{w.minSamplesPerRule} samples</p>
            <ul className="text-xs space-y-0.5">{w.accountsChecked.map((a, i) => <li key={i} className="text-muted-foreground">• {a}</li>)}</ul>
            <p className="text-xs">Strong: {w.ruleStats.filter((s) => s.verdict === "strong").length} · Weak: {w.ruleStats.filter((s) => s.verdict === "weak").length} · Not enough data: {w.ruleStats.filter((s) => s.verdict === "insufficient").length}</p>
            {"skipped" in w.rewrite ? <p className="text-xs text-chart-3">{w.rewrite.skipped}</p> : (
              <p className="text-xs">Core rewritten {w.rewrite.before} → {w.rewrite.after} rules ({w.rewrite.changes.filter((c) => c.change !== "kept").length} changed)</p>
            )}
          </>
        )}
      </div>
      <div className={card} data-testid="daily-niche-report">
        <div className="flex justify-between"><h3 className="font-semibold">Daily niche refresh</h3><span className="text-xs text-muted-foreground">{daily ? when(daily.createdAt) : "runs every 24h"}</span></div>
        {!d ? <p className="text-muted-foreground text-xs">No niche refresh yet.</p> : (
          <>
            <p className="text-xs text-muted-foreground">{d.profilesRefreshed} profile(s) refreshed · {d.source}</p>
            <ul className="text-xs space-y-1">
              {d.profiles.flatMap((p) => p.playbooks.map((b, i) => (
                <li key={`${p.userId}-${i}`}><b>{b.niche}</b>: {b.avgShotSec}s shots, {b.transitions.join("/")}, {b.textAnimation} text, {b.beatSync ? "beat-synced" : "free"} cuts, {b.musicMood}, ~{b.targetLengthSec}s{b.evidence?.ownSamples ? ` · ${b.evidence.ownSamples} own results` : ""}</li>
              )))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
