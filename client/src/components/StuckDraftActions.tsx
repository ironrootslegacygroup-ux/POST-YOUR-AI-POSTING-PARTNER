import { useLocation } from "wouter";
import { Edit3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { RejectButton } from "@/components/RejectFeedbackDialog";

/** Rejected / failed drafts always offer Edit and Reject — never a dead end. */
export function StuckDraftActions({ draftId, onQueued }: { draftId: number; onQueued?: () => void }) {
  const [, navigate] = useLocation();
  const utils = trpc.useUtils();
  return (
    <div className="flex gap-2" data-testid={`stuck-actions-${draftId}`}>
      <Button size="sm" onClick={() => navigate(`/review/${draftId}?edit=1`)} className="glow-violet" data-testid={`stuck-edit-btn-${draftId}`}>
        <Edit3 className="w-4 h-4 mr-1.5" />Edit
      </Button>
      <RejectButton draftId={draftId} testId={`stuck-reject-btn-${draftId}`}
        onQueued={() => { utils.video.getDraft.invalidate({ id: draftId }); onQueued?.(); }} />
    </div>
  );
}
