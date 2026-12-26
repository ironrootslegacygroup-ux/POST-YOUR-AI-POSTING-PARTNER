import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { trpc } from "@/lib/trpc";
import { saveToPhone } from "@/lib/saveToPhone";
import { CheckCircle2, Download, Loader2, Play, Sparkles } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

const BIG = 350 * 1024 * 1024;

/**
 * After Stop Capture: "Save original and edit" or "Continue recording".
 * The full unedited session goes to the phone FIRST, then POST edits and queues the highlights.
 */
export function StopSessionDialog({ sessionId, recordedSec, events, onContinue, onClose }: {
  sessionId: number; recordedSec: number; events: number; onContinue: () => void; onClose: () => void;
}) {
  const utils = trpc.useUtils();
  const build = trpc.capture.saveOriginal.useMutation();
  const confirm = trpc.capture.confirmOriginalSaved.useMutation();
  const [orig, setOrig] = useState<{ url: string; bytes: number } | null>(null);
  const [step, setStep] = useState<"ask" | "building" | "tap" | "confirm" | "editing">("ask");

  const finish = async () => {
    setStep("editing");
    try {
      const r = await confirm.mutateAsync({ sessionId });
      utils.capture.listSources.invalidate();
      toast.success(r.parts > 1 ? "Original saved. POST is cutting Part 1 and Part 2 — you'll get a notification." : "Original saved. POST is editing your highlights — you'll get a notification.");
      onClose();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Couldn't start the edit"); setStep("confirm"); }
  };
  const saveNow = async (o: { url: string; bytes: number }) => {
    if (o.bytes > BIG) { window.open(o.url, "_blank"); setStep("confirm"); return; } // huge file: browser download / iOS share from the player
    const r = await saveToPhone(o.url);
    if (r === "saved") await finish();
    else setStep(r === "needs_tap" ? "tap" : "confirm");
  };
  const start = async () => {
    setStep("building");
    try {
      const o = await build.mutateAsync({ sessionId });
      setOrig(o);
      await saveNow(o);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Couldn't prepare the original"); setStep("ask"); }
  };
  const mins = Math.floor(recordedSec / 60), secs = recordedSec % 60;

  return (
    <Dialog open onOpenChange={(o) => !o && step === "ask" && onClose()}>
      <DialogContent className="max-w-sm" data-testid="stop-session-dialog">
        <DialogHeader>
          <DialogTitle>Capture stopped</DialogTitle>
          <DialogDescription data-testid="stop-session-summary">{mins}m {secs}s recorded · {events} high-energy moment{events === 1 ? "" : "s"} logged</DialogDescription>
        </DialogHeader>
        {step === "ask" && (
          <div className="grid gap-2">
            <Button className="h-12 glow-violet" onClick={start} data-testid="save-original-and-edit-btn"><Sparkles className="mr-2 h-4 w-4" />Save original and edit</Button>
            <Button variant="outline" className="h-11" onClick={onContinue} data-testid="continue-recording-btn"><Play className="mr-2 h-4 w-4" />Continue recording</Button>
            <p className="text-center text-[11px] text-muted-foreground">Your full unedited footage saves to your phone first. Always.</p>
          </div>
        )}
        {(step === "building" || step === "editing") && (
          <div className="flex flex-col items-center gap-2 py-4 text-sm text-muted-foreground" data-testid="stop-session-working">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />{step === "building" ? "Preparing your full original…" : "Handing your moments to the editor…"}
          </div>
        )}
        {step === "tap" && orig && (
          <Button className="h-12" onClick={() => saveNow(orig)} data-testid="save-original-tap-btn"><Download className="mr-2 h-4 w-4" />Save original to Photos</Button>
        )}
        {step === "confirm" && orig && (
          <div className="grid gap-2">
            <a href={orig.url} target="_blank" rel="noreferrer" className="text-center text-xs text-primary underline" data-testid="original-download-link">Open the original again</a>
            <Button className="h-12" onClick={finish} data-testid="original-saved-confirm-btn"><CheckCircle2 className="mr-2 h-4 w-4" />I've saved it — edit now</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
