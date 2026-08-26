import AppLayout from "@/components/AppLayout";
import { trpc } from "@/lib/trpc";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { BarChart3, TrendingUp, Eye, Heart, Share2, MousePointer } from "lucide-react";

export default function Analytics() {
  const { data, isLoading } = trpc.analytics.getMyAnalytics.useQuery();

  return (
    <AppLayout>
      <div className="p-6 max-w-6xl mx-auto">
        <div className="mb-8">
          <h1 className="font-heading text-2xl font-bold">Analytics</h1>
          <p className="text-muted-foreground text-sm mt-1">Track your content performance across all platforms</p>
        </div>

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

        {/* Recent analytics records */}
        <Card className="bg-card border-border">
          <CardHeader>
            <CardTitle className="font-heading text-base flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-primary" />
              Post Performance Records
            </CardTitle>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="space-y-3">{[1,2,3].map(i => <div key={i} className="h-12 bg-muted/50 rounded-lg animate-pulse" />)}</div>
            ) : (data?.recentAnalytics?.length ?? 0) === 0 ? (
              <div className="text-center py-12">
                <TrendingUp className="w-10 h-10 text-muted-foreground/30 mx-auto mb-3" />
                <p className="text-sm text-muted-foreground">No analytics data yet</p>
                <p className="text-xs text-muted-foreground mt-1">Analytics will appear once your posts start getting engagement</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-muted-foreground text-xs">
                      <th className="text-left py-2 pr-4">Platform</th>
                      <th className="text-right py-2 px-4">Views</th>
                      <th className="text-right py-2 px-4">Likes</th>
                      <th className="text-right py-2 px-4">Shares</th>
                      <th className="text-right py-2 px-4">Clicks</th>
                      <th className="text-right py-2 pl-4">Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data?.recentAnalytics?.map((a) => (
                      <tr key={a.id} className="border-b border-border/50 hover:bg-muted/30">
                        <td className="py-3 pr-4">
                          <Badge className="text-xs bg-primary/10 text-primary border-primary/20">{a.platform}</Badge>
                        </td>
                        <td className="text-right py-3 px-4 text-muted-foreground">{a.views.toLocaleString()}</td>
                        <td className="text-right py-3 px-4 text-muted-foreground">{a.likes.toLocaleString()}</td>
                        <td className="text-right py-3 px-4 text-muted-foreground">{a.shares.toLocaleString()}</td>
                        <td className="text-right py-3 px-4 text-muted-foreground">{a.clicks.toLocaleString()}</td>
                        <td className="text-right py-3 pl-4 text-muted-foreground">{new Date(a.fetchedAt).toLocaleDateString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </AppLayout>
  );
}
