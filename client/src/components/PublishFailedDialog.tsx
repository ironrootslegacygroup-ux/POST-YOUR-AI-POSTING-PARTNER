import { AlertTriangle, Inbox, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { trpc } from "@/lib/trpc";

export type Failure = { platform: string; reason: string };
const NAMES: Record<string, string> = { tiktok: "TikTok", instagram: "Instagram", facebook: "Facebook", youtube: "YouTube", twitter: "X", linkedin: "LinkedIn" };
export const platformName = (p: string) => NAMES[p] ?? (p || "Posting");

/** A post didn't publish: name the platform, say why, offer Retry or Save to queue. */
export function PublishFailedDialog({ draftId, failures, onClose }: { draftId: number; failures: Failure[]; onClose: () => void }) {
  const utils = trpc.useUtils();
  const refresh = () => { utils.video.listDrafts.invalidate(); utils.video.getDraft.invalidate({ id: draftId }); };
  const retry = trpc.video.retryPublish.useMutation({
    onSuccess: (r) => {
      refresh();
      if (r.failures.length) toast.error(`Still not posted to ${r.failures.map((f) => platformName(f.platform)).join(", ")}: ${r.failures[0].reason}`);
      else { toast.success(`Posted to ${r.platforms.map(platformName).join(", ")}.`); onClose(); }
    },
    onError: (e) => toast.error(e.message),
  });
  const keep = trpc.video.keepNotPosted.useMutation({
    onSuccess: () => { refresh(); toast.success("Saved in your Review Queue, marked “Not posted”."); onClose(); },
    onError: (e) => toast.error(e.message),
  });
  const shown = retry.data?.failures.length ? retry.data.failures : failures;

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !retry.isPending) keep.mutate({ draftId }); }}>
      <DialogContent className="max-w-md" data-testid="publish-failed-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><AlertTriangle className="h-5 w-5 text-destructive" />Not posted</DialogTitle>
          <DialogDescription>Your video is safe. Here's what didn't go through:</DialogDescription>
        </DialogHeader>
        <ul className="space-y-2">
          {shown.map((f) => (
            <li key={f.platform} className="rounded-xl border border-destructive/30 bg-destructive/5 p-3" data-testid={`publish-failure-${f.platform}`}>
              <p className="text-sm font-semibold">{platformName(f.platform)}</p>
              <p className="text-xs text-muted-foreground" data-testid={`publish-failure-${f.platform}-reason`}>{f.reason}</p>
            </li>
          ))}
        </ul>
        <div className="grid grid-cols-2 gap-2 pt-1">
          <Button onClick={() => retry.mutate({ draftId })} disabled={retry.isPending || keep.isPending} className="glow-violet" data-testid="publish-retry-btn">
            {retry.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <><RefreshCw className="mr-1.5 h-4 w-4" />Retry</>}
          </Button>
          <Button variant="outline" onClick={() => keep.mutate({ draftId })} disabled={retry.isPending || keep.isPending} data-testid="publish-save-queue-btn">
            {keep.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Inbox className="mr-1.5 h-4 w-4" />Save to queue</>}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
