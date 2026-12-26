import { Button } from "@/components/ui/button";
import { Lock, X, Zap } from "lucide-react";
import { useLocation } from "wouter";

const LABELS: Record<string, string> = {
  edit: "Video editing", coach: "POST Coach", capture: "Guided Capture", chat: "AI Chat",
  social: "Social posting", schedule: "Scheduling", autopost: "Auto-posting",
  analytics: "Analytics", ecommerce: "E-commerce & Shopify", live: "Live Capture",
};

export type UpgradeInfo = { feature: string; tier: string; reason: "limit" | "tier" };

export function parseUpgradeError(message: string | undefined): UpgradeInfo | null {
  if (!message?.startsWith("UPGRADE_REQUIRED:")) return null;
  const [, feature, tier, reason] = message.split(":");
  return { feature, tier, reason: reason === "limit" ? "limit" : "tier" };
}

export function UpgradePrompt({ info, onClose, overlay }: { info: UpgradeInfo; onClose?: () => void; overlay?: boolean }) {
  const [, navigate] = useLocation();
  const plan = info.tier === "pro" ? "Pro" : "Starter";
  const title = info.reason === "limit" ? "You've used this month's edits" : `${LABELS[info.feature] ?? "This feature"} is a ${plan} feature`;
  const body = info.reason === "limit"
    ? `Upgrade to ${plan} for more edits each month (Starter 30, Pro 100) — keep your momentum going.`
    : `Upgrade to ${plan} to unlock it instantly.`;
  return (
    <div
      data-testid="upgrade-prompt"
      className={`${overlay ? "fixed inset-0 z-[60] bg-background/85 backdrop-blur-md" : "min-h-full"} flex items-center justify-center p-6`}
    >
      <div className="relative w-full max-w-sm rounded-2xl border border-primary/30 bg-card p-8 text-center shadow-2xl animate-in fade-in zoom-in-95 duration-300">
        {onClose && (
          <button data-testid="upgrade-prompt-close" onClick={onClose} className="absolute right-3 top-3 p-1.5 rounded-lg text-muted-foreground hover:bg-muted" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        )}
        <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/15 text-primary">
          <Lock className="w-6 h-6" />
        </div>
        <h2 data-testid="upgrade-prompt-title" className="font-heading text-xl font-bold mb-2">{title}</h2>
        <p data-testid="upgrade-prompt-body" className="text-sm text-muted-foreground mb-7">{body}</p>
        <Button
          data-testid="upgrade-prompt-cta"
          size="lg"
          className="w-full h-12 text-base glow-violet"
          onClick={() => { onClose?.(); navigate(`/pricing?plan=${info.reason === "limit" ? "starter" : info.tier}`); }}
        >
          <Zap className="w-4 h-4 mr-2" /> Upgrade to {plan}
        </Button>
      </div>
    </div>
  );
}
