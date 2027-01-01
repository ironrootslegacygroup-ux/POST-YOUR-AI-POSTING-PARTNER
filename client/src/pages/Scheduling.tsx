import AppLayout from "@/components/AppLayout";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "sonner";
import { Calendar, Clock, Trash2, CheckCircle2, XCircle, Loader2, Globe } from "lucide-react";

const STATUS_COLOR: Record<string, string> = {
  pending: "text-chart-3",
  processing: "text-primary",
  posted: "text-chart-2",
  failed: "text-destructive",
};

export default function Scheduling() {
  const { data: scheduled, isLoading, refetch } = trpc.scheduling.listScheduled.useQuery();
  const cancel = trpc.scheduling.cancelScheduled.useMutation({
    onSuccess: () => { toast.success("Scheduled post cancelled"); refetch(); },
    onError: (err) => toast.error(err.message),
  });

  return (
    <AppLayout>
      <div className="p-6 max-w-4xl mx-auto">
        <div className="mb-8">
          <h1 className="font-heading text-2xl font-bold">Scheduled Posts</h1>
          <p className="text-muted-foreground text-sm mt-1">Max 2 posts a day per platform. Overflow is scheduled for your best upcoming day and time from your past engagement, working around this queue.</p>
        </div>

        <Card className="bg-card border-border">
          <CardHeader>
            <CardTitle className="font-heading text-base flex items-center gap-2">
              <Calendar className="w-4 h-4 text-primary" />
              Post Queue ({scheduled?.length ?? 0})
            </CardTitle>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="space-y-3">{[1,2,3].map(i => <div key={i} className="h-16 bg-muted/50 rounded-lg animate-pulse" />)}</div>
            ) : (scheduled?.length ?? 0) === 0 ? (
              <div className="text-center py-12">
                <Calendar className="w-10 h-10 text-muted-foreground/20 mx-auto mb-3" />
                <p className="text-sm text-muted-foreground">No scheduled posts</p>
                <p className="text-xs text-muted-foreground mt-1">Approve a draft — if you hit 2 posts today on a platform, POST queues it here at your best slot</p>
              </div>
            ) : (
              <div className="space-y-3">
                {scheduled?.map((post) => (
                  <div key={post.id} className="flex items-center gap-4 p-4 bg-muted/30 rounded-xl border border-border">
                    <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                      <Globe className="w-5 h-5 text-primary" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <Badge className="text-xs bg-muted text-muted-foreground border-border capitalize">{post.platform}</Badge>
                        <Badge className={`text-xs bg-transparent border-current/30 ${STATUS_COLOR[post.status] ?? "text-muted-foreground"}`}>
                          {post.status}
                        </Badge>
                      </div>
                      <div className="flex items-center gap-1.5 mt-1 text-xs text-muted-foreground">
                        <Clock className="w-3 h-3" />
                        {new Date(post.scheduledAt).toLocaleString()}
                      </div>
                      {post.postedAt && (
                        <p className="text-xs text-chart-2 mt-0.5">
                          <CheckCircle2 className="w-3 h-3 inline mr-1" />
                          Posted at {new Date(post.postedAt).toLocaleString()}
                        </p>
                      )}
                      {post.errorMessage && (
                        <p className="text-xs text-destructive mt-0.5">
                          <XCircle className="w-3 h-3 inline mr-1" />
                          {post.errorMessage}
                        </p>
                      )}
                    </div>
                    {post.status === "pending" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => cancel.mutate({ id: post.id })}
                        disabled={cancel.isPending}
                        className="text-destructive hover:bg-destructive/10 shrink-0"
                      >
                        {cancel.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </AppLayout>
  );
}
