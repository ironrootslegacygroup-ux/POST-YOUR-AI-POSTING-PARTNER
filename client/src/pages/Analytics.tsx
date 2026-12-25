import AppLayout from "@/components/AppLayout";
import ManualBaseline from "@/components/ManualBaseline";
import { trpc } from "@/lib/trpc";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { BarChart3, TrendingUp, Eye, Heart, Share2, MousePointer } from "lucide-react";

export default function Analytics() {
  const { data } = trpc.analytics.getMyAnalytics.useQuery();
  const records = trpc.analytics.performanceRecords.useQuery();
  const profileQ = trpc.analytics.profile.useQuery();
  const prof: any = (profileQ.data as any)?.profile ?? null;
  const utils = trpc.useUtils();
  const sync = trpc.analytics.syncMetrics.useMutation({ onSuccess: (r: any) => { toast.success(r?.message || "Analytics sync started"); [10000,25000,45000,75000,110000].forEach(ms => setTimeout(() => { void records.refetch(); void utils.analytics.getMyAnalytics.invalidate(); }, ms)); }, onError: (e: any) => toast.error(e.message) });

  const scan = trpc.analytics.scanProfile.useMutation({ onSuccess: () => { toast.success("Profile scan complete"); void profileQ.refetch(); void records.refetch(); void utils.analytics.getMyAnalytics.invalidate(); }, onError: (e: any) => toast.error(e.message) });
  return (
    <AppLayout>
      <div className="p-6 max-w-6xl mx-auto">
        <div className="mb-8">
          <h1 className="font-heading text-2xl font-bold">Analytics</h1>
          <p className="text-muted-foreground text-sm mt-1">Track your content performance across all platforms</p>
          <Button className="mt-4" disabled={sync.isPending} onClick={() => sync.mutate()}>{sync.isPending ? "Syncing..." : "Sync Analytics"}</Button>
          <Button className="mt-4 ml-2" variant="secondary" disabled={scan.isPending} onClick={() => scan.mutate()}>{scan.isPending ? "Scanning profile..." : "Scan Profile"}</Button>
        </div>

        <Card className="bg-card border-border mb-8"><CardHeader><CardTitle className="text-base">Profile Scan{prof?.handle ? ` - ${String(prof.handle).startsWith("@") ? prof.handle : "@" + prof.handle}` : ""}</CardTitle></CardHeader><CardContent className="space-y-3 text-sm">
          <ManualBaseline />{!prof ? <p className="text-muted-foreground">No profile scan yet. Tap Scan Profile to sync your full recent Instagram history (up to 200 posts) and build your personal baselines. It also runs automatically when you connect Instagram.</p> : (<>
            {(prof.summary ?? []).map((line: string, i: number) => <p key={i}>{line}</p>)}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div><p className="text-muted-foreground">Food posts</p><p className="font-bold text-lg">{prof.baselines?.food?.posts ?? "-"}</p><p className="text-xs text-muted-foreground">avg likes {prof.baselines?.food?.likes?.avg ?? "-"} - views {prof.baselines?.food?.views?.avg ?? "unavailable"}</p></div>
              <div><p className="text-muted-foreground">Product / other</p><p className="font-bold text-lg">{prof.baselines?.productOther?.posts ?? "-"}</p><p className="text-xs text-muted-foreground">avg likes {prof.baselines?.productOther?.likes?.avg ?? "-"} - views avg {prof.baselines?.productOther?.views?.avg ?? "-"}</p></div>
              <div><p className="text-muted-foreground">Median views</p><p className="font-bold text-lg">{prof.baselines?.all?.views?.median ?? "-"}</p><p className="text-xs text-muted-foreground">target {prof.goals?.targetViewsPerPost ?? "-"} / post</p></div>
              <div><p className="text-muted-foreground">Top post views</p><p className="font-bold text-lg">{prof.baselines?.all?.views?.max ?? "-"}</p><p className="text-xs text-muted-foreground">{prof.audit?.viewsAvailable ?? 0} measured, {prof.audit?.viewsUnavailable ?? 0} unavailable</p></div>
            </div>
            <p className="text-xs text-muted-foreground">{prof.audit?.note}</p>
            <p className="text-xs text-muted-foreground">Style: avg caption {prof.style?.avgCaptionChars ?? "-"} chars, {prof.style?.avgHashtags ?? "-"} hashtags. Top tags: {(prof.style?.topHashtags ?? []).slice(0, 6).map((t: any) => t.value).join(" ")}. Goal: {prof.goals?.focus} {prof.goals?.suggestedCadence}</p>
            <p className="text-xs text-muted-foreground">Last scanned {prof.scannedAt ? new Date(prof.scannedAt).toLocaleString() : "-"} - {prof.audit?.syncedPosts ?? 0} posts</p>
          </>)}
        </CardContent></Card>

        {/* Pipeline status */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4 mb-8">
          {[
            { label: "Total Drafts", value: data?.pipeline.totalDrafts ?? 0, color: "text-primary" },
            { label: "Pending Review", value: data?.pipeline.pending ?? 0, color: "text-chart-3" },
            { label: "Approved", value: data?.pipeline.approved ?? 0, color: "text-chart-2" },
            { label: "Scheduled", value: data?.pipeline.scheduled ?? 0, color: "text-chart-5" },
            { label: "Published", value: data?.pipeline.posted ?? 0, color: "text-primary" },
          ].map((stat) => (
            <Card key={stat.label} className="bg-card border-border">
              <CardContent className="p-4 text-center">
                <p className={`font-heading text-2xl font-bold ${stat.color}`}>{stat.value}</p>
                <p className="text-xs text-muted-foreground mt-1">{stat.label}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Engagement totals */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
          {[
            { label: "Total Views", value: data?.totals.views ?? 0, icon: Eye, color: "text-primary" },
            { label: "Total Likes", value: data?.totals.likes ?? 0, icon: Heart, color: "text-chart-4" },
            { label: "Total Shares", value: data?.totals.shares ?? 0, icon: Share2, color: "text-chart-2" },
            { label: "Total Clicks", value: data?.totals.clicks ?? 0, icon: MousePointer, color: "text-chart-3" },
          ].map((stat) => (
            <Card key={stat.label} className="bg-card border-border">
              <CardContent className="p-5 flex items-center gap-4">
                <div className="w-10 h-10 rounded-lg bg-muted flex items-center justify-center">
                  <stat.icon className={`w-5 h-5 ${stat.color}`} />
                </div>
                <div>
                  <p className={`font-heading text-xl font-bold ${stat.color}`}>{stat.value.toLocaleString()}</p>
                  <p className="text-xs text-muted-foreground">{stat.label}</p>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        <Card className="bg-card border-border mb-8" data-testid="performance-records-card">
          <CardHeader>
            <CardTitle className="font-heading text-base flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-primary" />
              Post Performance Records
            </CardTitle>
          </CardHeader>
          <CardContent>
            {records.isLoading ? (
              <div className="space-y-3">{[1, 2, 3].map((i) => <div key={i} className="h-12 bg-muted/50 rounded-lg animate-pulse" />)}</div>
            ) : !records.data?.length ? (
              <div className="text-center py-12">
                <TrendingUp className="w-10 h-10 text-muted-foreground/30 mx-auto mb-3" />
                <p className="text-sm text-muted-foreground">No performance records yet. Tap Sync Analytics to pull Facebook and Instagram video metrics.</p>
              </div>
            ) : (
              <div className="space-y-2">
                {records.data.map((r) => {
                  const m = (r.metrics ?? {}) as Record<string, unknown>;
                  const n = (k: string) => typeof m[k] === "number" && Number.isFinite(m[k]) ? (m[k] as number).toLocaleString() : k === "views" ? "unavailable" : "0";
                  return (
                    <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2 text-sm" data-testid={`performance-record-${r.id}`}>
                      <span className="min-w-0 truncate"><Badge variant="outline" className="mr-2">{r.platform}</Badge>{r.title || r.externalPostId}</span>
                      <span className="text-muted-foreground" data-testid={`performance-record-${r.id}-metrics`}>views {n("views")} · likes {n("likes")} · comments {n("comments")} · shares {n("shares")}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </AppLayout>
  );
}
