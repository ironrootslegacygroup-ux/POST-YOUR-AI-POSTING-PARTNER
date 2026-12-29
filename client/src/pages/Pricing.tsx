import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { CheckCircle2, Zap, ArrowLeft } from "lucide-react";
import { Link, useLocation } from "wouter";
import { useEffect } from "react";
import { toast } from "sonner";
import { startLogin } from "@/const";

const TIERS = [
  {
    id: "free" as const,
    name: "Free",
    price: "$0",
    period: "forever",
    description: "Try POST with real edits.",
    features: ["5 video edits per month", "POST Coach & Guided Capture", "Review Queue", "Download to your phone"],
    locked: ["More edits each month", "Scheduling & auto-posting", "E-commerce & Shopify"],
    highlight: false,
  },
  {
    id: "starter" as const,
    name: "Creator",
    price: "$79",
    period: "/month",
    description: "For creators posting every day.",
    features: ["30 video edits per month", "500 chat messages per month", "Everything in Free", "Scheduling (2 posts/day/platform)", "Social posting & auto-post", "Analytics"],
    locked: ["E-commerce & Shopify"],
    highlight: true,
  },
  {
    id: "pro" as const,
    name: "Business",
    price: "$179",
    period: "/month",
    description: "Everything POST can do, including commerce.",
    features: ["100 video edits per month", "1,500 chat messages per month", "Everything in Creator", "Shoppable video engine", "Shopify catalog sync", "Product tagging & product videos"],
    locked: [],
    highlight: false,
  },
];

export default function Pricing() {
  const { isAuthenticated } = useAuth();
  const [, navigate] = useLocation();
  const { data: subData, refetch } = trpc.subscription.getMyTier.useQuery(undefined, { enabled: isAuthenticated });
  const confirm = trpc.stripe.confirmCheckout.useMutation({
    onSuccess: (a) => {
      refetch();
      if (a.tier !== "free") toast.success(a.packCredited ? "Pack credited — bonus added to your account." : `You're on ${a.tier === "pro" ? "Business" : "Creator"} — everything is unlocked.`);
      else toast.info("Payment received — Stripe is still confirming your subscription. This updates automatically.");
      window.history.replaceState({}, "", "/pricing");
    },
  });
  const params = new URLSearchParams(window.location.search);
  const sessionId = params.get("session_id");
  const wanted = params.get("plan");
  useEffect(() => {
    if (isAuthenticated && sessionId && !confirm.isPending && !confirm.isSuccess) confirm.mutate({ sessionId });
  }, [isAuthenticated, sessionId]); // eslint-disable-line react-hooks/exhaustive-deps
  const checkout = trpc.stripe.createCheckoutSession.useMutation({
    onSuccess: (data) => {
      if (data.isSuperAdmin) {
        toast.success("You already have unlimited super admin access!");
        navigate("/dashboard");
        return;
      }
      if (data.url) {
        toast.success("Redirecting to secure checkout…");
        window.location.href = data.url;
      } else {
        toast.error("Payments are not configured yet. Please try again later.");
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

  const { data: packData } = trpc.stripe.listPacks.useQuery(undefined, { enabled: isAuthenticated });
  const packCheckout = trpc.stripe.createPackCheckout.useMutation({
    onSuccess: (data) => {
      if (data.isSuperAdmin) { toast.success("You already have unlimited super admin access!"); return; }
      if (data.url) window.location.href = data.url;
    },
    onError: (err) => toast.error(err.message || "Pack checkout failed. Please try again."),
  });
  const buyPack = (packId: string) => {
    if (!isAuthenticated) { startLogin(); return; }
    packCheckout.mutate({ packId });
  };

  const currentTier = subData?.tier ?? "free";
  const rank = { free: 0, starter: 1, pro: 2 };

  const handleSelect = (tierId: "free" | "starter" | "pro") => {
    if (!isAuthenticated) { startLogin(); return; }
    // Already subscribed: plan changes go through Stripe's billing portal (no duplicate subscriptions).
    if (tierId === "free" || currentTier !== "free") { navigate("/settings#billing"); return; }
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
          {subData?.tier === "free" && (
            <p data-testid="pricing-free-usage" className="text-sm text-muted-foreground mt-2">
              {subData.editsUsed} of {subData.editLimit} free edits used this month
            </p>
          )}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {TIERS.map((tier) => {
            const isCurrent = subData?.isSuperAdmin ? tier.id === "pro" : currentTier === tier.id;
            const highlight = wanted ? wanted === tier.id : tier.highlight;
            return (
              <div key={tier.id} className={`relative rounded-2xl p-6 border transition-all ${highlight ? "border-primary bg-primary/5 glow-violet" : "border-border bg-card"}`} data-testid={`plan-card-${tier.id}`}>
                {highlight && <div className="absolute -top-3 left-1/2 -translate-x-1/2"><Badge className="bg-primary text-primary-foreground px-3">{wanted ? "Recommended" : "Most Popular"}</Badge></div>}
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
                  className={`w-full mb-6 ${highlight ? "glow-violet" : ""}`}
                  variant={highlight ? "default" : "outline"}
                  disabled={isCurrent || checkout.isPending || (tier.id === "free" && currentTier === "free")}
                  data-testid={`plan-select-${tier.id}`}
                  onClick={() => handleSelect(tier.id)}
                >
                  {isCurrent ? "Current Plan" : rank[tier.id] < rank[currentTier] ? (tier.id === "free" ? "Manage billing" : `Switch to ${tier.name}`) : `Upgrade to ${tier.name}`}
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

        <div className="mt-12">
          <h2 className="font-heading text-2xl font-bold">Need more? Add a fair pack</h2>
          <p className="text-muted-foreground mt-2">
            One-time, no subscription. Bonus credits carry over month to month.
            {packData && (packData.chatBonus > 0 || packData.editBonus > 0) &&
              ` You have ${packData.chatBonus} bonus chat messages and ${packData.editBonus} bonus edits.`}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-6">
            {(packData?.packs ?? []).map((pack) => (
              <div key={pack.id} className="rounded-2xl p-5 border border-border bg-card" data-testid={`pack-card-${pack.id}`}>
                <div className="flex items-baseline gap-1 mb-1">
                  <span className="font-heading text-2xl font-bold">${(pack.amountCents / 100).toFixed(0)}</span>
                  <span className="text-sm text-muted-foreground">one-time</span>
                </div>
                <p className="text-sm mb-4">{pack.label}</p>
                <Button className="w-full" variant="outline" disabled={packCheckout.isPending}
                  data-testid={`pack-buy-${pack.id}`} onClick={() => buyPack(pack.id)}>
                  Add {pack.label}
                </Button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
