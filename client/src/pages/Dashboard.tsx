import AppLayout from "@/components/AppLayout";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Link } from "wouter";
import {
  Upload,
  ClipboardList,
  TrendingUp,
  Video,
  CheckCircle2,
  Clock,
  XCircle,
  Zap,
  ArrowRight,
  Sparkles,
} from "lucide-react";

function StatCard({ label, value, icon: Icon, color }: { label: string; value: number | string; icon: React.ElementType; color: string }) {
  return (
    <Card className="bg-card border-border">
      <CardContent className="p-5">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs text-muted-foreground mb-1">{label}</p>
            <p className={`font-heading text-2xl font-bold ${color}`}>{value}</p>
          </div>
          <div className={`w-10 h-10 rounded-lg flex items-center justify-center bg-current/10`} style={{ background: `color-mix(in oklch, ${color} 10%, transparent)` }}>
            <Icon className="w-5 h-5" style={{ color }} />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  const { data: analytics, isLoading } = trpc.analytics.getMyAnalytics.useQuery();
  const { data: drafts } = trpc.video.listDrafts.useQuery();
  const { data: subData } = trpc.subscription.getMyTier.useQuery();

  const recentDrafts = drafts?.slice(0, 5) ?? [];
  const pendingCount = drafts?.filter((d) => d.status === "pending_review").length ?? 0;

  const statusColor: Record<string, string> = {
    generating: "text-chart-3",
    pending_review: "text-chart-3",
    approved: "text-chart-2",
    rejected: "text-destructive",
    posted: "text-primary",
    scheduled: "text-chart-5",
  };

  const statusIcon: Record<string, React.ElementType> = {
    generating: Sparkles,
    pending_review: Clock,
    approved: CheckCircle2,
    rejected: XCircle,
    posted: CheckCircle2,
    scheduled: Clock,
  };

  return (
    <AppLayout>
      <div className="p-6 max-w-6xl mx-auto">
        {/* Header */}
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="font-heading text-2xl font-bold text-foreground">
              Welcome back, {user?.name?.split(" ")[0] ?? "Creator"} 👋
            </h1>
            <p className="text-muted-foreground text-sm mt-1">
              Here's your content pipeline overview
            </p>
          </div>
          <div className="flex items-center gap-3">
            {pendingCount > 0 && (
              <Link href="/review">
                <Button variant="outline" size="sm" className="border-chart-3/50 text-chart-3">
                  <ClipboardList className="w-4 h-4 mr-2" />
                  {pendingCount} Pending Review
                </Button>
              </Link>
            )}
            <Link href="/upload">
              <Button size="sm" className="glow-violet">
                <Upload className="w-4 h-4 mr-2" />
                New Video
              </Button>
            </Link>
          </div>
        </div>

        {/* Stats grid */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
          <StatCard label="Total Drafts" value={analytics?.pipeline.totalDrafts ?? 0} icon={Video} color="oklch(0.60 0.22 290)" />
          <StatCard label="Pending Review" value={analytics?.pipeline.pending ?? 0} icon={Clock} color="oklch(0.70 0.18 60)" />
          <StatCard label="Posts Published" value={analytics?.pipeline.posted ?? 0} icon={CheckCircle2} color="oklch(0.65 0.20 170)" />
          <StatCard label="Scheduled" value={analytics?.pipeline.scheduled ?? 0} icon={TrendingUp} color="oklch(0.60 0.18 210)" />
        </div>

        {/* Engagement totals */}
        {subData?.tier !== "starter" && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
            <StatCard label="Total Views" value={(analytics?.totals.views ?? 0).toLocaleString()} icon={TrendingUp} color="oklch(0.60 0.22 290)" />
            <StatCard label="Total Likes" value={(analytics?.totals.likes ?? 0).toLocaleString()} icon={CheckCircle2} color="oklch(0.60 0.20 340)" />
            <StatCard label="Total Shares" value={(analytics?.totals.shares ?? 0).toLocaleString()} icon={Zap} color="oklch(0.65 0.20 170)" />
            <StatCard label="Total Clicks" value={(analytics?.totals.clicks ?? 0).toLocaleString()} icon={TrendingUp} color="oklch(0.70 0.18 60)" />
          </div>
        )}

        {/* Quick actions */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
          <Link href="/upload">
            <Card className="bg-card border-border hover:border-primary/40 transition-colors cursor-pointer group">
              <CardContent className="p-5 flex items-center gap-4">
                <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center group-hover:bg-primary/20 transition-colors">
                  <Upload className="w-5 h-5 text-primary" />
                </div>
                <div>
                  <p className="font-medium text-sm">Upload & Generate</p>
                  <p className="text-xs text-muted-foreground">Upload footage and generate AI draft</p>
                </div>
                <ArrowRight className="w-4 h-4 text-muted-foreground ml-auto group-hover:text-primary transition-colors" />
              </CardContent>
            </Card>
          </Link>
          <Link href="/review">
            <Card className="bg-card border-border hover:border-chart-3/40 transition-colors cursor-pointer group">
              <CardContent className="p-5 flex items-center gap-4">
                <div className="w-10 h-10 rounded-lg bg-chart-3/10 flex items-center justify-center group-hover:bg-chart-3/20 transition-colors">
                  <ClipboardList className="w-5 h-5 text-chart-3" />
                </div>
                <div>
                  <p className="font-medium text-sm">Review Queue</p>
                  <p className="text-xs text-muted-foreground">{pendingCount} drafts awaiting approval</p>
                </div>
                <ArrowRight className="w-4 h-4 text-muted-foreground ml-auto group-hover:text-chart-3 transition-colors" />
              </CardContent>
            </Card>
          </Link>
          <Link href="/analytics">
            <Card className="bg-card border-border hover:border-chart-2/40 transition-colors cursor-pointer group">
              <CardContent className="p-5 flex items-center gap-4">
                <div className="w-10 h-10 rounded-lg bg-chart-2/10 flex items-center justify-center group-hover:bg-chart-2/20 transition-colors">
                  <TrendingUp className="w-5 h-5 text-chart-2" />
                </div>
                <div>
                  <p className="font-medium text-sm">Analytics</p>
                  <p className="text-xs text-muted-foreground">Track post performance</p>
                </div>
                <ArrowRight className="w-4 h-4 text-muted-foreground ml-auto group-hover:text-chart-2 transition-colors" />
              </CardContent>
            </Card>
          </Link>
        </div>

        {/* Recent drafts */}
        <Card className="bg-card border-border">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <CardTitle className="font-heading text-base">Recent Drafts</CardTitle>
              <Link href="/review">
                <Button variant="ghost" size="sm" className="text-xs text-muted-foreground hover:text-foreground">
                  View all <ArrowRight className="w-3 h-3 ml-1" />
                </Button>
              </Link>
            </div>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="space-y-3">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-12 bg-muted/50 rounded-lg animate-pulse" />
                ))}
              </div>
            ) : recentDrafts.length === 0 ? (
              <div className="text-center py-10">
                <Video className="w-10 h-10 text-muted-foreground/30 mx-auto mb-3" />
                <p className="text-sm text-muted-foreground">No drafts yet</p>
                <Link href="/upload">
                  <Button size="sm" className="mt-3 glow-violet">
                    <Upload className="w-4 h-4 mr-2" />
                    Upload your first video
                  </Button>
                </Link>
              </div>
            ) : (
              <div className="space-y-2">
                {recentDrafts.map((draft) => {
                  const Icon = statusIcon[draft.status] ?? Video;
                  return (
                    <Link key={draft.id} href={`/review/${draft.id}`}>
                      <div className="flex items-center gap-3 p-3 rounded-lg hover:bg-muted/50 transition-colors cursor-pointer">
                        <div className="w-8 h-8 rounded-lg bg-muted flex items-center justify-center shrink-0">
                          <Video className="w-4 h-4 text-muted-foreground" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium truncate">{draft.title ?? "Untitled Draft"}</p>
                          <p className="text-xs text-muted-foreground">
                            {new Date(draft.createdAt).toLocaleDateString()}
                          </p>
                        </div>
                        <Badge className={`text-xs ${statusColor[draft.status] ?? ""} bg-transparent border-current/30`}>
                          <Icon className="w-3 h-3 mr-1" />
                          {draft.status.replace("_", " ")}
                        </Badge>
                      </div>
                    </Link>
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
