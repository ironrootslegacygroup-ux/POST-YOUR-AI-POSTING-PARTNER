import { useState } from "react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { AlertTriangle, Loader2, Send, XCircle } from "lucide-react";

type Mode = "check" | "anyway" | "optimize";

/** The one Reject button: asks why, then POST redoes the whole edit with that answer (third reject clears it). */
export function RejectButton({ draftId, onQueued, onDeleted, className, testId }: {
  draftId: number; onQueued: () => void; onDeleted?: () => void; className?: string; testId: string;
}) {
  const [open, setOpen] = useState(false);
  const [, navigate] = useLocation();
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} className={`border-destructive/30 text-destructive hover:bg-destructive/10 ${className ?? ""}`} data-testid={testId}>
        <XCircle className="w-4 h-4 mr-1.5" />Reject
      </Button>
      <RejectFeedbackDialog draftId={draftId} open={open} onClose={() => setOpen(false)}
        onQueued={() => { setOpen(false); onQueued(); }}
        onDeleted={() => {
          setOpen(false);
          onDeleted?.();
          toast.success("Third time's the charm — let's give POST more to work with.");
          navigate("/create?more=1");
        }} />
    </>
  );
}

/** Reject = one feedback line. POST silently re-edits back to Pending Review. */
function RejectFeedbackDialog({ draftId, open, onClose, onQueued, onDeleted }: {
  draftId: number; open: boolean; onClose: () => void; onQueued: () => void; onDeleted: () => void;
}) {
  const [feedback, setFeedback] = useState("");
  const [warning, setWarning] = useState<string | null>(null);
  const reject = trpc.editor.rejectWithFeedback.useMutation();
  const utils = trpc.useUtils();

  const send = async (mode: Mode) => {
    try {
      const r = await reject.mutateAsync({ draftId, feedback, mode });
      if (r.needsConfirm) { setWarning(r.warning); return; }
      setFeedback(""); setWarning(null);
      utils.video.listDrafts.invalidate();
      if (r.deleted) onDeleted(); else onQueued();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Couldn't re-edit"); }
  };

  const close = () => { setWarning(null); onClose(); };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="bg-card border-border" data-testid="reject-dialog">
        <DialogHeader><DialogTitle className="font-heading">What didn't you like?</DialogTitle></DialogHeader>
        {warning ? (
          <div className="space-y-3" data-testid="virality-warning">
            <p className="text-sm flex items-start gap-2 text-chart-3"><AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />{warning}</p>
            <div className="flex flex-col gap-2">
              <Button variant="outline" onClick={() => send("anyway")} disabled={reject.isPending} data-testid="generate-anyway-btn">Generate anyway</Button>
              <Button className="glow-violet" onClick={() => send("optimize")} disabled={reject.isPending} data-testid="optimize-my-way-btn">Optimize my way</Button>
              <Button variant="ghost" onClick={() => setWarning(null)} disabled={reject.isPending} data-testid="change-feedback-btn">Change feedback</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <textarea value={feedback} onChange={(e) => setFeedback(e.target.value)} rows={3} autoFocus data-testid="reject-feedback-input"
              placeholder="e.g. Start on the flip, shorter captions…"
              className="w-full rounded-lg bg-muted border border-border p-3 text-sm resize-none" />
            <Button className="w-full glow-violet" onClick={() => send("check")} disabled={reject.isPending} data-testid="reject-send-btn">
              {reject.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <><Send className="w-4 h-4 mr-1.5" />Send</>}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
