import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { CheckCircle2, Zap, ArrowLeft } from "lucide-react";
import { Link, useLocation } from "wouter";
import { toast } from "sonner";
import { startLogin } from "@/const";

const TIERS = [
  {
    id: "starter" as const,
    name: "Starter",
    price: "$0",
    period: "forever",
    description: "For creators just getting started.",
    features: ["5 AI drafts/month", "Video upload & ingestion", "AI script & caption generation", "HITL review queue", "AI thumbnail generation", "Local file download"],
    locked: ["Social platform posting", "Scheduling", "Analytics", "Shoppable video"],
    highlight: false,
  },
  {
    id: "pro" as const,
    name: "Pro",
    price: "$49",
    period: "/month",
    description: "For professional creators who need full automation.",
    features: ["50 AI drafts/month", "Everything in Starter", "Connect up to 3 social platforms", "Automated multi-platform posting", "Video scheduling with cron", "Performance analytics dashboard"],
    locked: ["Shoppable video", "Shopify sync", "Product tagging"],
    highlight: true,
  },
  {
    id: "top_tier" as const,
    name: "Top Tier",
    price: "$149",
    period: "/month",
    description: "For brands running content-to-commerce pipelines.",
    features: ["Unlimited AI drafts", "Everything in Pro", "All 6 social platforms", "Shoppable video engine", "Shopify catalog sync", "Product tagging & buy overlays"],
    locked: [],
    highlight: false,
  },
];

export default function Pricing() {
  const { isAuthenticated } = useAuth();
  const [, navigate] = useLocation();
  const { data: subData } = trpc.subscription.getMyTier.useQuery(undefined, { enabled: isAuthenticated });
  const checkout = trpc.stripe.createCheckoutSession.useMutation({
    onSuccess: (data) => {
      if (data.isSuperAdmin) {
        toast.success("You already have unlimited super admin access!");
        navigate("/dashboard");
        return;
      }
      if (data.url) {
        toast.success("Redirecting to secure checkout…");
        window.open(data.url, "_blank");
      } else {
        toast.error("Stripe is not yet configured. Please set STRIPE_PRICE_PRO / STRIPE_PRICE_TOP_TIER in Settings → Secrets.");
      }
    },
    onError: (err) => {
      const msg = err.message ?? "";
      if (msg.includes("STRIPE") || msg.includes("stripe") || msg.includes("price") || msg.includes("API key")) {
        toast.error("Payment system is being configured. Please try again later or contact support.");
      } else {
        toast.error(msg || "Checkout failed. Please try again.");
      }
    },
  });

  const currentTier = subData?.tier ?? "starter";

  const handleSelect = (tierId: "starter" | "pro" | "top_tier") => {
    if (!isAuthenticated) { startLogin(); return; }
    if (tierId === "starter") { navigate("/dashboard"); return; }
    checkout.mutate({ tier: tierId });
  };

  return (
    <div className="min-h-screen bg-background p-6">
      <div className="max-w-5xl mx-auto">
        <div className="mb-8">
          <Link href="/dashboard">
            <Button variant="ghost" size="sm" className="text-muted-foreground mb-4">
              <ArrowLeft className="w-4 h-4 mr-2" />
              Back to Dashboard
            </Button>
          </Link>
          <h1 className="font-heading text-3xl font-bold">Choose Your Plan</h1>
          <p className="text-muted-foreground mt-2">Upgrade to unlock more features and automation power</p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {TIERS.map((tier) => {
            const isCurrent = currentTier === tier.id;
            return (
              <div key={tier.id} className={`relative rounded-2xl p-6 border transition-all ${tier.highlight ? "border-primary bg-primary/5 glow-violet" : "border-border bg-card"}`}>
                {tier.highlight && <div className="absolute -top-3 left-1/2 -translate-x-1/2"><Badge className="bg-primary text-primary-foreground px-3">Most Popular</Badge></div>}
                {isCurrent && <div className="absolute -top-3 right-4"><Badge className="bg-chart-2/20 text-chart-2 border-chart-2/30 px-3">Current Plan</Badge></div>}
                <div className="mb-6">
                  <h3 className="font-heading font-bold text-lg mb-1">{tier.name}</h3>
                  <div className="flex items-baseline gap-1 mb-2">
                    <span className="font-heading text-3xl font-bold">{tier.price}</span>
                    <span className="text-muted-foreground text-sm">{tier.period}</span>
                  </div>
                  <p className="text-sm text-muted-foreground">{tier.description}</p>
                </div>
                <Button
                  className={`w-full mb-6 ${tier.highlight ? "glow-violet" : ""}`}
                  variant={tier.highlight ? "default" : "outline"}
                  disabled={isCurrent || checkout.isPending}
                  onClick={() => handleSelect(tier.id)}
                >
                  {isCurrent ? "Current Plan" : tier.id === "starter" ? "Downgrade" : `Upgrade to ${tier.name}`}
                </Button>
                <div className="space-y-2.5">
                  {tier.features.map((f) => (
                    <div key={f} className="flex items-start gap-2 text-sm">
                      <CheckCircle2 className="w-4 h-4 text-chart-2 shrink-0 mt-0.5" />
                      <span>{f}</span>
                    </div>
                  ))}
                  {tier.locked.map((f) => (
                    <div key={f} className="flex items-start gap-2 text-sm text-muted-foreground/50">
                      <div className="w-4 h-4 rounded-full border border-border shrink-0 mt-0.5" />
                      <span>{f}</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
