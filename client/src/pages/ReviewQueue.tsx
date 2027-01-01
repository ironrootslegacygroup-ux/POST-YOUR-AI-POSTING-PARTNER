import AppLayout from "@/components/AppLayout";
import { StuckDraftActions } from "@/components/StuckDraftActions";
import { FailedDraftCard, NotPostedBar, UploadProgressLine, draftMeta } from "@/components/DraftAlerts";
import { VersionBadge, groupPairs } from "@/components/VersionBadge";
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
  not_posted: { label: "Not posted", color: "text-amber-400", icon: XCircle },
  scheduled: { label: "Scheduled", color: "text-chart-5", icon: Clock },
  failed: { label: "Processing Failed", color: "text-destructive", icon: XCircle },
};

export default function ReviewQueue() {
  const { data: drafts, isLoading } = trpc.video.listDrafts.useQuery(undefined, {
    refetchInterval: (q) => (q.state.data?.some((d) => d.status === "generating") ? 5000 : false),
  });

  const failed = drafts?.filter((d) => d.status === "failed") ?? [];
  const pending = drafts?.filter((d) => ["pending_review", "generating", "rejected"].includes(d.status)) ?? [];
  const approved = drafts?.filter((d) => d.status === "approved") ?? [];
  const all = drafts ?? [];

  const DraftCard = ({ draft }: { draft: (typeof all)[0] }) => {
    const notPosted = draft.status === "approved" && !!draftMeta(draft).notPosted;
    const config = (notPosted ? STATUS_CONFIG.not_posted : STATUS_CONFIG[draft.status]) ?? STATUS_CONFIG.pending_review;
    const Icon = config.icon;
    return (
      <Link href={`/review/${draft.id}`}>
        <Card className="bg-card border-border hover:border-primary/30 transition-all cursor-pointer group">
          <CardContent className="p-4">
            <div className="flex items-start gap-3">
              {(() => {
                const meta = typeof draft.generationMetadata === "string"
                  ? (() => { try { return JSON.parse(draft.generationMetadata as string); } catch { return {}; } })()
                  : (draft.generationMetadata ?? {});
                const videoUrl = (meta as { videoUrl?: string }).videoUrl
                  || (draft.thumbnailUrl && /\.mp4($|\?)/i.test(draft.thumbnailUrl) ? draft.thumbnailUrl : null);
                return videoUrl ? (
                  <video src={videoUrl} muted playsInline preload="metadata" className="w-16 h-10 rounded-lg object-cover shrink-0 bg-black" data-testid="review-video-thumb" />
                ) : (
                  <div className="w-16 h-10 rounded-lg bg-muted flex items-center justify-center shrink-0">
                    <Video className="w-5 h-5 text-muted-foreground/50" />
                  </div>
                );
              })()}
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate group-hover:text-primary transition-colors">
                  {draft.title ?? "Untitled Draft"}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5 line-clamp-1">
                  {draft.caption ?? draft.hookLine ?? "No caption yet"}
                </p>
                {draft.status === "generating" && <UploadProgressLine draftId={draft.id} />}
                {draft.status === "generating" && (() => { const m = draftMeta(draft) as { stage?: string }; const label = ({ restoring: "Loading footage…", normalizing: "Preparing clips…", analyzing: "Finding strongest moments…", writing: "Writing hook + caption…", planning: "Planning the cut…", "rendering-tiktok": "Rendering TikTok version…", "rendering-reels": "Rendering Reels version…", uploading: "Saving finished video…", scoring: "Scoring…" } as Record<string, string>)[m.stage ?? ""]; return label ? <p className="text-xs text-muted-foreground mt-1">{label}</p> : null; })()}
                <div className="flex flex-wrap items-center gap-2 mt-2">
                  <VersionBadge version={draft.platformVersion} testId={`draft-${draft.id}-version`} />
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

  // The two platform versions of one edit render side by side; each keeps its own actions.
  const Groups = ({ list }: { list: typeof all }) => (
    <div className="space-y-3">{groupPairs(list).map((g) => (
      <div key={g[0].id} data-testid={g.length > 1 ? `draft-pair-${g[0].id}` : undefined}
        className={g.length > 1 ? "rounded-2xl border border-dashed border-primary/25 p-2 space-y-2" : ""}>
        {g.length > 1 && <p className="text-[11px] text-muted-foreground px-1">Same edit · two versions — approve one or both</p>}
        <div className={g.length > 1 ? "grid gap-2 sm:grid-cols-2" : ""}>
          {g.map((d) => (
            <div key={d.id} className="space-y-2">
              {d.status === "failed" ? <FailedDraftCard draft={d} /> : <DraftCard draft={d} />}
              {d.status === "rejected" && <div className="pl-2"><StuckDraftActions draftId={d.id} /></div>}
              {(d.status === "approved" || d.status === "posted") && <NotPostedBar draft={d} />}
            </div>
          ))}
        </div>
      </div>
    ))}</div>
  );

  const EmptyState = ({ message }: { message: string }) => (
    <div className="text-center py-16">
      <ClipboardList className="w-12 h-12 text-muted-foreground/20 mx-auto mb-4" />
      <p className="text-muted-foreground text-sm">{message}</p>
      <Link href="/create">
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
            <Link href="/create">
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
            {failed.length > 0 && (
              <div className="mb-6 space-y-2" data-testid="failed-section">
                <p className="text-sm font-semibold text-destructive">Couldn't be finished ({failed.length})</p>
                {failed.map((d) => <FailedDraftCard key={d.id} draft={d} />)}
              </div>
            )}
            {isLoading ? (
              <div className="space-y-3">{[1,2,3].map(i => <div key={i} className="h-20 bg-muted/50 rounded-xl animate-pulse" />)}</div>
            ) : pending.length === 0 ? (
              failed.length ? null : <EmptyState message="No drafts pending review" />
            ) : (
              <Groups list={pending} />
            )}
          </TabsContent>

          <TabsContent value="approved">
            {approved.length === 0 ? (
              <EmptyState message="No approved drafts yet" />
            ) : (
              <Groups list={approved} />
            )}
          </TabsContent>

          <TabsContent value="all">
            {isLoading ? (
              <div className="space-y-3">{[1,2,3].map(i => <div key={i} className="h-20 bg-muted/50 rounded-xl animate-pulse" />)}</div>
            ) : all.length === 0 ? (
              <EmptyState message="No drafts yet" />
            ) : (
              <Groups list={all} />
            )}
          </TabsContent>
        </Tabs>
      </div>
    </AppLayout>
  );
}
