import AppLayout from "@/components/AppLayout";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Link } from "wouter";
import {
  ClipboardList,
  Video,
  Clock,
  CheckCircle2,
  XCircle,
  Sparkles,
  ArrowRight,
  Upload,
} from "lucide-react";

const STATUS_CONFIG: Record<string, { label: string; color: string; icon: React.ElementType }> = {
  generating: { label: "Generating", color: "text-chart-3", icon: Sparkles },
  pending_review: { label: "Pending Review", color: "text-chart-3", icon: Clock },
  approved: { label: "Approved", color: "text-chart-2", icon: CheckCircle2 },
  rejected: { label: "Rejected", color: "text-destructive", icon: XCircle },
  posted: { label: "Posted", color: "text-primary", icon: CheckCircle2 },
  scheduled: { label: "Scheduled", color: "text-chart-5", icon: Clock },
};

export default function ReviewQueue() {
  const { data: drafts, isLoading } = trpc.video.listDrafts.useQuery();

  const pending = drafts?.filter((d) => d.status === "pending_review") ?? [];
  const approved = drafts?.filter((d) => d.status === "approved") ?? [];
  const all = drafts ?? [];

  const DraftCard = ({ draft }: { draft: (typeof all)[0] }) => {
    const config = STATUS_CONFIG[draft.status] ?? STATUS_CONFIG.pending_review;
    const Icon = config.icon;
    return (
      <Link href={`/review/${draft.id}`}>
        <Card className="bg-card border-border hover:border-primary/30 transition-all cursor-pointer group">
          <CardContent className="p-4">
            <div className="flex items-start gap-3">
              {draft.thumbnailUrl ? (
                <img src={draft.thumbnailUrl} alt="thumbnail" className="w-16 h-10 rounded-lg object-cover shrink-0 bg-muted" />
              ) : (
                <div className="w-16 h-10 rounded-lg bg-muted flex items-center justify-center shrink-0">
                  <Video className="w-5 h-5 text-muted-foreground/50" />
                </div>
              )}
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate group-hover:text-primary transition-colors">
                  {draft.title ?? "Untitled Draft"}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5 line-clamp-1">
                  {draft.caption ?? draft.hookLine ?? "No caption yet"}
                </p>
                <div className="flex items-center gap-2 mt-2">
                  <Badge className={`text-[10px] px-1.5 py-0 ${config.color} bg-transparent border-current/30`}>
                    <Icon className="w-3 h-3 mr-1" />
                    {config.label}
                  </Badge>
                  <span className="text-[10px] text-muted-foreground">
                    {new Date(draft.createdAt).toLocaleDateString()}
                  </span>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-muted-foreground group-hover:text-primary transition-colors shrink-0 mt-1" />
            </div>
          </CardContent>
        </Card>
      </Link>
    );
  };

  const EmptyState = ({ message }: { message: string }) => (
    <div className="text-center py-16">
      <ClipboardList className="w-12 h-12 text-muted-foreground/20 mx-auto mb-4" />
      <p className="text-muted-foreground text-sm">{message}</p>
      <Link href="/upload">
        <Button size="sm" className="mt-4 glow-violet">
          <Upload className="w-4 h-4 mr-2" />
          Generate New Draft
        </Button>
      </Link>
    </div>
  );

  return (
    <AppLayout>
      <div className="p-6 max-w-4xl mx-auto">
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="font-heading text-2xl font-bold">Review Queue</h1>
            <p className="text-muted-foreground text-sm mt-1">Review and approve AI-generated video drafts</p>
          </div>
          <div className="flex items-center gap-2">
            {pending.length > 0 && (
              <Badge className="bg-chart-3/10 text-chart-3 border-chart-3/30">
                <Clock className="w-3 h-3 mr-1" />
                {pending.length} pending
              </Badge>
            )}
            <Link href="/upload">
              <Button size="sm" className="glow-violet">
                <Upload className="w-4 h-4 mr-2" />
                New Draft
              </Button>
            </Link>
          </div>
        </div>

        <Tabs defaultValue="pending">
          <TabsList className="bg-muted/50 border border-border mb-6">
            <TabsTrigger value="pending" className="data-[state=active]:bg-card">
              Pending Review {pending.length > 0 && <Badge className="ml-1.5 text-[10px] px-1.5 py-0 bg-chart-3/20 text-chart-3 border-chart-3/30">{pending.length}</Badge>}
            </TabsTrigger>
            <TabsTrigger value="approved" className="data-[state=active]:bg-card">
              Approved {approved.length > 0 && <Badge className="ml-1.5 text-[10px] px-1.5 py-0 bg-chart-2/20 text-chart-2 border-chart-2/30">{approved.length}</Badge>}
            </TabsTrigger>
            <TabsTrigger value="all" className="data-[state=active]:bg-card">All Drafts</TabsTrigger>
          </TabsList>

          <TabsContent value="pending">
            {isLoading ? (
              <div className="space-y-3">{[1,2,3].map(i => <div key={i} className="h-20 bg-muted/50 rounded-xl animate-pulse" />)}</div>
            ) : pending.length === 0 ? (
              <EmptyState message="No drafts pending review" />
            ) : (
              <div className="space-y-3">{pending.map((d) => <DraftCard key={d.id} draft={d} />)}</div>
            )}
          </TabsContent>

          <TabsContent value="approved">
            {approved.length === 0 ? (
              <EmptyState message="No approved drafts yet" />
            ) : (
              <div className="space-y-3">{approved.map((d) => <DraftCard key={d.id} draft={d} />)}</div>
            )}
          </TabsContent>

          <TabsContent value="all">
            {isLoading ? (
              <div className="space-y-3">{[1,2,3].map(i => <div key={i} className="h-20 bg-muted/50 rounded-xl animate-pulse" />)}</div>
            ) : all.length === 0 ? (
              <EmptyState message="No drafts yet" />
            ) : (
              <div className="space-y-3">{all.map((d) => <DraftCard key={d.id} draft={d} />)}</div>
            )}
          </TabsContent>
        </Tabs>
      </div>
    </AppLayout>
  );
}
