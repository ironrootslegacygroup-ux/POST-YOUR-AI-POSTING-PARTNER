import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { Sparkles, Loader2 } from "lucide-react";

const GUIDANCE = "Tell POST about yourself — who you are, what you do, what you sell. As you grow and open new businesses, come back to settings and add it in and POST will update automatically.";

/** One-time welcome shown on first open (all tiers), before any feature. */
export default function WelcomeOnboarding({ onDone }: { onDone: () => void }) {
  const utils = trpc.useUtils();
  const build = trpc.brand.buildFromDescription.useMutation();
  const [handle, setHandle] = useState("");
  const [desc, setDesc] = useState("");

  const submit = async () => {
    if (desc.trim().length < 10) { toast.error("Add a little more about yourself so POST can learn your brand."); return; }
    try {
      await build.mutateAsync({ description: desc, socialHandle: handle.trim() || undefined });
      await utils.brand.status.invalidate();
      toast.success("Brand saved — POST is now tuned to you.");
      onDone();
    } catch { toast.error("Couldn't save. Please try again."); }
  };

  return (
    <div className="fixed inset-0 z-[100] bg-background/95 backdrop-blur-sm overflow-y-auto" data-testid="welcome-onboarding">
      <div className="min-h-full flex items-center justify-center p-4">
        <div className="w-full max-w-lg bg-card border border-border rounded-2xl p-6 space-y-5 my-8">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-primary/15 flex items-center justify-center">
              <Sparkles className="w-6 h-6 text-primary" />
            </div>
            <div>
              <h1 className="text-2xl font-bold">Welcome to POST</h1>
              <p className="text-sm text-muted-foreground">Let's tune POST to your brand — takes 30 seconds.</p>
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium">Social handle <span className="text-muted-foreground font-normal">(optional, recommended)</span></label>
            <Input value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="@yourhandle" data-testid="onboarding-handle-input" />
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium">About you</label>
            <p className="text-xs text-muted-foreground">{GUIDANCE}</p>
            <textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={6} data-testid="onboarding-description-input"
              placeholder="e.g. I run a neighborhood bakery and sell gift boxes online. I want more weekend foot traffic and online orders…"
              className="w-full rounded-xl bg-muted border border-border p-3 text-sm resize-none" />
          </div>

          <Button onClick={submit} disabled={build.isPending} className="w-full glow-violet" size="lg" data-testid="onboarding-submit-btn">
            {build.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Sparkles className="w-4 h-4 mr-2" />}
            Start using POST
          </Button>
        </div>
      </div>
    </div>
  );
}
