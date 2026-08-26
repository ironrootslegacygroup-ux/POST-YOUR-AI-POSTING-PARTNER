import AppLayout from "@/components/AppLayout";
import { useAuth } from "@/_core/hooks/useAuth";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import {
  User, Mail, Shield, CreditCard, Bell, ExternalLink,
  ReceiptText, LayoutDashboard, Lock, ChevronRight, Zap,
} from "lucide-react";
import { ShoppingBag, CheckCircle2, XCircle, AlertCircle, RefreshCw, Copy, Sparkles, Target, Megaphone } from "lucide-react";
import { Link } from "wouter";
import { format } from "date-fns";
import { useState } from "react";
import { Input } from "@/components/ui/input";
export default function Settings() {
  const { user } = useAuth();
  const { data: subData } = trpc.subscription.getMyTier.useQuery();
  const tier = subData?.tier ?? "starter";
  const isSuperAdmin = subData?.isSuperAdmin ?? false;

  const { data: shopifyStatus, isLoading: shopifyStatusLoading, refetch: refetchShopifyStatus } =
    trpc.shoppable.getShopifyConfigStatus.useQuery(undefined, { enabled: isSuperAdmin });
  const [shopDomain, setShopDomain] = useState("");
  const [connectingShopify, setConnectingShopify] = useState(false);

  // Brand Profile
  const { data: brandProfile, isLoading: brandProfileLoading } = trpc.onboarding.getProfile.useQuery();

  function handleShopifyConnect() {
    const raw = shopDomain.trim().toLowerCase();
    const domain = raw.includes(".myshopify.com") ? raw : `${raw}.myshopify.com`;
    if (!domain.match(/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/)) {
      toast.error("Enter a valid .myshopify.com domain");
      return;
    }
    setConnectingShopify(true);
    window.location.href = `/api/shopify/connect?shop=${encodeURIComponent(domain)}`;
  }

  function copyToClipboard(text: string) {
    navigator.clipboard.writeText(text).then(() => toast.success("Copied to clipboard"));
  }

  // Invoice history — only fetched for paying subscribers
  const { data: invoiceData, isLoading: invoicesLoading } = trpc.stripe.getInvoices.useQuery(
    undefined,
    { enabled: !isSuperAdmin && (tier === "pro" || tier === "top_tier") }
  );

  const tierLabel =
    isSuperAdmin ? "Super Admin" :
    tier === "top_tier" ? "Top Tier" :
    tier === "pro" ? "Pro" : "Starter";

  const tierColor =
    isSuperAdmin
      ? "bg-yellow-500/20 text-yellow-400 border-yellow-500/30"
      : tier === "top_tier"
      ? "bg-chart-3/20 text-chart-3 border-chart-3/30"
      : tier === "pro"
      ? "bg-primary/20 text-primary border-primary/30"
      : "bg-muted text-muted-foreground border-border";

  const portalMutation = trpc.stripe.createPortalSession.useMutation({
    onSuccess: (data) => {
      if (data.isSuperAdmin) {
        toast.info("Super admins have lifetime access — no billing portal needed.");
        return;
      }
      if (data.url) {
        window.open(data.url, "_blank");
      } else {
        toast.error("No Stripe customer found. Please upgrade first.");
      }
    },
    onError: (err) => toast.error(err.message ?? "Could not open billing portal."),
  });

  const planDescription =
    isSuperAdmin
      ? "Unlimited lifetime access · All features · No billing"
      : tier === "starter"
      ? "5 AI drafts/month · No social posting"
      : tier === "pro"
      ? "50 AI drafts/month · 3 platform connections · Scheduling"
      : "Unlimited drafts · 6 platforms · Shoppable video · Shopify sync";

  return (
    <AppLayout>
      <div className="p-6 max-w-2xl mx-auto space-y-8">
        {/* Page header */}
        <div>
          <h1 className="font-heading text-2xl font-bold">Account Settings</h1>
          <p className="text-muted-foreground text-sm mt-1">
            Manage your Post profile, billing, and security preferences.
          </p>
        </div>

        {/* ── SECTION 0: Brand Profile ──────────────────────────────────── */}
        <section>
          <div className="flex items-center gap-2 mb-3">
            <Sparkles className="w-4 h-4 text-primary" />
            <h2 className="font-heading font-semibold text-sm uppercase tracking-wider text-muted-foreground">
              Brand Profile
            </h2>
          </div>
          <Card className="bg-card border-border">
            <CardContent className="pt-5 space-y-0">
              {brandProfileLoading ? (
                <p className="text-sm text-muted-foreground py-3">Loading brand profile…</p>
              ) : brandProfile ? (
                <>
                  <div className="flex items-center justify-between py-3">
                    <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
                      <Target className="w-3.5 h-3.5 shrink-0" />
                      <span>Niche</span>
                    </div>
                    <span className="text-sm font-medium">{brandProfile.niche ?? "Not set"}</span>
                  </div>
                  <Separator />
                  <div className="flex items-center justify-between py-3">
                    <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
                      <Megaphone className="w-3.5 h-3.5 shrink-0" />
                      <span>Brand Voice</span>
                    </div>
                    <span className="text-sm font-medium truncate max-w-[200px]">{brandProfile.brandVoice ?? "Not set"}</span>
                  </div>
                  <Separator />
                  <div className="flex items-center justify-between py-3">
                    <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
                      <User className="w-3.5 h-3.5 shrink-0" />
                      <span>Target Audience</span>
                    </div>
                    <span className="text-sm font-medium truncate max-w-[200px]">{brandProfile.targetAudience ?? "Not set"}</span>
                  </div>
                  <Separator />
                  <div className="flex items-center justify-between py-3">
                    <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
                      <Zap className="w-3.5 h-3.5 shrink-0" />
                      <span>Content Goals</span>
                    </div>
                    <span className="text-sm font-medium truncate max-w-[200px]">{brandProfile.contentGoals ?? "Not set"}</span>
                  </div>
                  <Separator />
                  <div className="py-3">
                    <Link href="/onboarding">
                      <Button size="sm" variant="outline" className="w-full">
                        <Sparkles className="w-3.5 h-3.5 mr-2" />
                        Edit Brand Profile
                      </Button>
                    </Link>
                  </div>
                </>
              ) : (
                <div className="py-4 text-center">
                  <Sparkles className="w-8 h-8 text-muted-foreground/20 mx-auto mb-2" />
                  <p className="text-sm text-muted-foreground mb-3">No brand profile set up yet</p>
                  <p className="text-xs text-muted-foreground/60 mb-4">
                    Your brand profile powers all AI-generated content — hooks, scripts, captions, and video packages are personalized to your niche and voice.
                  </p>
                  <Link href="/onboarding">
                    <Button size="sm" className="glow-violet">
                      <Sparkles className="w-3.5 h-3.5 mr-2" />
                      Set Up Brand Profile
                    </Button>
                  </Link>
                </div>
              )}
            </CardContent>
          </Card>
        </section>

        {/* ── SECTION 1: Profile ─────────────────────────────────────────── */}
        <section>
          <div className="flex items-center gap-2 mb-3">
            <User className="w-4 h-4 text-primary" />
            <h2 className="font-heading font-semibold text-sm uppercase tracking-wider text-muted-foreground">
              Profile
            </h2>
          </div>
          <Card className="bg-card border-border">
            <CardContent className="pt-5 space-y-0">
              <div className="flex items-center justify-between py-3">
                <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
                  <User className="w-3.5 h-3.5 shrink-0" />
                  <span>Display Name</span>
                </div>
                <span className="text-sm font-medium">{user?.name ?? "—"}</span>
              </div>
              <Separator />
              <div className="flex items-center justify-between py-3">
                <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
                  <Mail className="w-3.5 h-3.5 shrink-0" />
                  <span>Email</span>
                </div>
                <span className="text-sm font-medium">{user?.email ?? "—"}</span>
              </div>
              <Separator />
              <div className="flex items-center justify-between py-3">
                <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
                  <Shield className="w-3.5 h-3.5 shrink-0" />
                  <span>Account Role</span>
                </div>
                <Badge className="text-xs capitalize bg-muted text-muted-foreground border-border">
                  {user?.role ?? "user"}
                </Badge>
              </div>
            </CardContent>
          </Card>
        </section>

        {/* ── SECTION 2: Billing & Subscription ─────────────────────────── */}
        <section>
          <div className="flex items-center gap-2 mb-3">
            <CreditCard className="w-4 h-4 text-primary" />
            <h2 className="font-heading font-semibold text-sm uppercase tracking-wider text-muted-foreground">
              Billing &amp; Subscription
            </h2>
          </div>
          <Card className="bg-card border-border">
            <CardContent className="pt-5 space-y-5">
              {/* Current plan row */}
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold">Current Plan</p>
                  <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                    {planDescription}
                  </p>
                </div>
                <Badge className={`text-xs px-2.5 py-1 shrink-0 ${tierColor}`}>
                  {tierLabel}
                </Badge>
              </div>

              <Separator />

              {/* Upgrade CTA — hidden for super_admin and top_tier */}
              {!isSuperAdmin && tier !== "top_tier" && (
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium">Upgrade Your Plan</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Unlock social posting, scheduling, and shoppable video.
                    </p>
                  </div>
                  <Button asChild size="sm" className="glow-violet shrink-0">
                    <Link href="/pricing">
                      <Zap className="w-3.5 h-3.5 mr-1.5" />
                      Upgrade
                    </Link>
                  </Button>
                </div>
              )}

              {/* Stripe Customer Portal — only shown for paying subscribers */}
              {!isSuperAdmin && (tier === "pro" || tier === "top_tier") && (
                <>
                  {!isSuperAdmin && tier !== "top_tier" && <Separator />}
                  <div className="rounded-xl border border-primary/20 bg-primary/5 p-4 space-y-3">
                    <div className="flex items-center gap-2">
                      <ReceiptText className="w-4 h-4 text-primary shrink-0" />
                      <p className="text-sm font-semibold">Stripe Billing Portal</p>
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      View invoices, update your payment method, change your billing cycle,
                      or cancel your subscription — all managed securely through Stripe.
                    </p>
                    <div className="flex flex-col sm:flex-row gap-2 pt-1">
                      <Button
                        size="sm"
                        variant="outline"
                        className="flex-1 border-primary/30 hover:bg-primary/10"
                        onClick={() => portalMutation.mutate()}
                        disabled={portalMutation.isPending}
                      >
                        <ReceiptText className="w-3.5 h-3.5 mr-1.5" />
                        {portalMutation.isPending ? "Opening…" : "View Invoices & Billing"}
                        <ExternalLink className="w-3 h-3 ml-1.5 opacity-60" />
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="flex-1 border-primary/30 hover:bg-primary/10"
                        onClick={() => portalMutation.mutate()}
                        disabled={portalMutation.isPending}
                      >
                        <CreditCard className="w-3.5 h-3.5 mr-1.5" />
                        Update Payment Method
                        <ExternalLink className="w-3 h-3 ml-1.5 opacity-60" />
                      </Button>
                    </div>
                    <p className="text-xs text-muted-foreground/60 pt-1">
                      You will be redirected to a secure Stripe-hosted page. Your card details are never stored on Post servers.
                    </p>
                  </div>
                </>
              )}

              {/* Super admin note */}
              {isSuperAdmin && (
                <div className="rounded-xl border border-yellow-500/20 bg-yellow-500/5 p-4 flex items-start gap-3">
                  <Shield className="w-4 h-4 text-yellow-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-yellow-400">Super Admin — Lifetime Access</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Your account has unlimited access to all features with no billing required.
                      No Stripe subscription is associated with this account.
                    </p>
                  </div>
                </div>
              )}
              {/* Invoice History — shown for Pro and Top Tier subscribers */}
              {!isSuperAdmin && (tier === "pro" || tier === "top_tier") && (
                <>
                  <Separator />
                  <div className="pt-1">
                    <div className="flex items-center gap-2 mb-3">
                      <ReceiptText className="w-4 h-4 text-muted-foreground" />
                      <p className="text-sm font-semibold">Invoice History</p>
                      <span className="text-xs text-muted-foreground ml-auto">Last 5 invoices</span>
                    </div>
                    {invoicesLoading ? (
                      <div className="flex items-center justify-center py-6">
                        <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                      </div>
                    ) : !invoiceData?.invoices?.length ? (
                      <div className="text-center py-6 text-muted-foreground text-sm">
                        No invoices found yet. They will appear here after your first billing cycle.
                      </div>
                    ) : (
                      <div className="rounded-lg border border-border overflow-hidden">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b border-border bg-muted/30">
                              <th className="text-left px-4 py-2.5 text-xs font-medium text-muted-foreground">Invoice #</th>
                              <th className="text-left px-4 py-2.5 text-xs font-medium text-muted-foreground">Date</th>
                              <th className="text-left px-4 py-2.5 text-xs font-medium text-muted-foreground">Amount</th>
                              <th className="text-left px-4 py-2.5 text-xs font-medium text-muted-foreground">Status</th>
                              <th className="text-right px-4 py-2.5 text-xs font-medium text-muted-foreground">PDF</th>
                            </tr>
                          </thead>
                          <tbody>
                            {invoiceData.invoices.map((inv, i) => (
                              <tr key={inv.id} className={`border-b border-border last:border-0 ${i % 2 === 0 ? "" : "bg-muted/10"}`}>
                                <td className="px-4 py-3 font-mono text-xs text-muted-foreground">{inv.number}</td>
                                <td className="px-4 py-3 text-xs">
                                  {format(new Date(inv.date * 1000), "MMM d, yyyy")}
                                </td>
                                <td className="px-4 py-3 text-xs font-medium">
                                  {(inv.amountPaid / 100).toLocaleString("en-US", { style: "currency", currency: inv.currency })}
                                </td>
                                <td className="px-4 py-3">
                                  <Badge className={`text-[10px] px-1.5 py-0 ${
                                    inv.status === "paid"
                                      ? "bg-chart-2/20 text-chart-2 border-chart-2/30"
                                      : inv.status === "open"
                                      ? "bg-yellow-500/20 text-yellow-400 border-yellow-500/30"
                                      : "bg-muted text-muted-foreground border-border"
                                  }`}>
                                    {inv.status}
                                  </Badge>
                                </td>
                                <td className="px-4 py-3 text-right">
                                  {inv.pdfUrl ? (
                                    <a
                                      href={inv.pdfUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                                    >
                                      <ExternalLink className="w-3 h-3" />
                                      PDF
                                    </a>
                                  ) : (
                                    <span className="text-xs text-muted-foreground">—</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </section>

        {/* ── SECTION 3: Security ────────────────────────────────────────── */}
        <section>
          <div className="flex items-center gap-2 mb-3">
            <Lock className="w-4 h-4 text-primary" />
            <h2 className="font-heading font-semibold text-sm uppercase tracking-wider text-muted-foreground">
              Security
            </h2>
          </div>
          <Card className="bg-card border-border">
            <CardContent className="pt-5 space-y-0">
              <div className="flex items-center justify-between py-3">
                <div>
                  <p className="text-sm font-medium">Authentication Method</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Signed in via Manus OAuth. Session is secured with an HTTP-only cookie.
                  </p>
                </div>
                <Badge className="text-xs bg-chart-2/20 text-chart-2 border-chart-2/30">
                  OAuth 2.0
                </Badge>
              </div>
              <Separator />
              <div className="flex items-center justify-between py-3">
                <div>
                  <p className="text-sm font-medium">API Security</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    All endpoints are protected by server-side RLS. Admin escalation attempts are auto-blocked.
                  </p>
                </div>
                <Badge className="text-xs bg-chart-2/20 text-chart-2 border-chart-2/30">
                  Active
                </Badge>
              </div>
              <Separator />
              <div className="flex items-center justify-between py-3">
                <div>
                  <p className="text-sm font-medium">Connected Platforms</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Manage your linked social accounts and OAuth tokens.
                  </p>
                </div>
                <Button asChild variant="ghost" size="sm" className="text-primary hover:text-primary">
                  <Link href="/social">
                    Manage
                    <ChevronRight className="w-3.5 h-3.5 ml-1" />
                  </Link>
                </Button>
              </div>
            </CardContent>
          </Card>
        </section>

        {/* ── SECTION 4: Notifications ───────────────────────────────────── */}
        {/* ── SECTION 5: Shopify Platform Configuration (super_admin only) ─ */}
        {isSuperAdmin && (
          <section>
            <div className="flex items-center gap-2 mb-3">
              <ShoppingBag className="w-4 h-4 text-primary" />
              <h2 className="font-heading font-semibold text-sm uppercase tracking-wider text-muted-foreground">
                Shopify Platform Configuration
              </h2>
              <Badge className="text-[10px] px-1.5 py-0 bg-yellow-500/20 text-yellow-400 border-yellow-500/30 ml-1">
                Super Admin
              </Badge>
            </div>
            <Card className="bg-card border-border">
              <CardContent className="pt-5 space-y-5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold">Shopify Partner App Credentials</p>
                    <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                      Platform-level API key &amp; secret registered once in{" "}
                      <a href="https://partners.shopify.com" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">Shopify Partners</a>.
                      Required before any user can connect their store.
                    </p>
                  </div>
                  {shopifyStatusLoading ? (
                    <div className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin shrink-0 mt-1" />
                  ) : shopifyStatus?.appConfigured ? (
                    <Badge className="text-xs bg-chart-2/20 text-chart-2 border-chart-2/30 shrink-0">
                      <CheckCircle2 className="w-3 h-3 mr-1" /> Configured
                    </Badge>
                  ) : (
                    <Badge className="text-xs bg-destructive/20 text-destructive border-destructive/30 shrink-0">
                      <XCircle className="w-3 h-3 mr-1" /> Missing
                    </Badge>
                  )}
                </div>
                {!shopifyStatusLoading && !shopifyStatus?.appConfigured && (
                  <div className="rounded-xl border border-yellow-500/20 bg-yellow-500/5 p-4 space-y-3">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-yellow-400 shrink-0" />
                      <p className="text-sm font-semibold text-yellow-400">One-time setup required</p>
                    </div>
                    <ol className="text-xs text-muted-foreground space-y-2 list-decimal list-inside leading-relaxed">
                      <li>Go to <a href="https://partners.shopify.com/organizations" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">partners.shopify.com</a> → Apps → <strong>Create App</strong>.</li>
                      <li>Set <strong>App URL</strong> to: <code className="bg-muted px-1 py-0.5 rounded text-[10px]">https://ai-videopst-jjxu76hj.manus.space</code></li>
                      <li>
                        Add this <strong>Allowed Redirect URL</strong>:
                        <div className="flex items-center gap-2 mt-1">
                          <code className="bg-muted px-1.5 py-1 rounded text-[10px] flex-1 break-all">
                            {shopifyStatus?.redirectUri ?? "https://ai-videopst-jjxu76hj.manus.space/api/shopify/callback"}
                          </code>
                          <Button variant="ghost" size="sm" className="h-6 w-6 p-0 shrink-0"
                            onClick={() => copyToClipboard(shopifyStatus?.redirectUri ?? "https://ai-videopst-jjxu76hj.manus.space/api/shopify/callback")}>
                            <Copy className="w-3 h-3" />
                          </Button>
                        </div>
                      </li>
                      <li>Add <code className="bg-muted px-1 py-0.5 rounded text-[10px]">SHOPIFY_API_KEY</code> and <code className="bg-muted px-1 py-0.5 rounded text-[10px]">SHOPIFY_API_SECRET</code> in <strong>Management UI → Settings → Secrets</strong>.</li>
                    </ol>
                    <p className="text-xs text-muted-foreground/70 pt-1">
                      One-time action. Once set, every account connects their own store independently — no cross-account permission sharing.
                    </p>
                  </div>
                )}
                <Separator />
                <div>
                  <p className="text-sm font-semibold mb-1">Your Store Connection</p>
                  {shopifyStatusLoading ? (
                    <div className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                  ) : shopifyStatus?.connection ? (
                    <div className="rounded-lg border border-border p-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-sm font-medium">{shopifyStatus.connection.shopName ?? shopifyStatus.connection.shopDomain}</p>
                          <p className="text-xs text-muted-foreground font-mono">{shopifyStatus.connection.shopDomain}</p>
                        </div>
                        {shopifyStatus.connection.tokenValid === true ? (
                          <Badge className="text-xs bg-chart-2/20 text-chart-2 border-chart-2/30">
                            <CheckCircle2 className="w-3 h-3 mr-1" /> Token Valid
                          </Badge>
                        ) : shopifyStatus.connection.tokenValid === false ? (
                          <Badge className="text-xs bg-destructive/20 text-destructive border-destructive/30">
                            <XCircle className="w-3 h-3 mr-1" /> Token Expired
                          </Badge>
                        ) : null}
                      </div>
                      {shopifyStatus.connection.lastSyncedAt && (
                        <p className="text-xs text-muted-foreground">
                          Last synced: {format(new Date(shopifyStatus.connection.lastSyncedAt), "MMM d, yyyy 'at' h:mm a")}
                        </p>
                      )}
                      <Button variant="outline" size="sm" className="mt-1 border-primary/30 hover:bg-primary/10 text-xs"
                        onClick={() => refetchShopifyStatus()}>
                        <RefreshCw className="w-3 h-3 mr-1.5" /> Refresh Status
                      </Button>
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">No store connected yet. Use the form below to connect your Shopify store.</p>
                  )}
                </div>
                {shopifyStatus?.appConfigured && (
                  <>
                    <Separator />
                    <div>
                      <p className="text-sm font-semibold mb-1">{shopifyStatus.connection ? "Reconnect Store" : "Connect Your Store"}</p>
                      <p className="text-xs text-muted-foreground mb-3">
                        Enter your .myshopify.com domain. You will be redirected to Shopify to authorize, then returned here automatically.
                      </p>
                      <div className="flex gap-2">
                        <Input
                          placeholder="yourstore.myshopify.com"
                          value={shopDomain}
                          onChange={(e) => setShopDomain(e.target.value)}
                          className="text-sm h-9"
                          onKeyDown={(e) => e.key === "Enter" && handleShopifyConnect()}
                        />
                        <Button size="sm" className="glow-violet shrink-0"
                          onClick={handleShopifyConnect}
                          disabled={connectingShopify || !shopDomain.trim()}>
                          <ShoppingBag className="w-3.5 h-3.5 mr-1.5" />
                          {connectingShopify ? "Redirecting…" : "Connect"}
                        </Button>
                      </div>
                      <p className="text-xs text-muted-foreground/60 mt-2">
                        Scopes: <code className="bg-muted px-1 py-0.5 rounded text-[10px]">read_products</code> (read-only)
                      </p>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </section>
        )}

        <section>
          <div className="flex items-center gap-2 mb-3">
            <Bell className="w-4 h-4 text-primary" />
            <h2 className="font-heading font-semibold text-sm uppercase tracking-wider text-muted-foreground">
              Notifications
            </h2>
          </div>
          <Card className="bg-card border-border">
            <CardContent className="pt-5">
              <div className="flex items-start gap-3">
                <Bell className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-medium">Owner Notifications</p>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                    You receive automatic push alerts when a new video draft is ready for HITL review,
                    when a scheduled post is published, and when a post fails. Notifications are
                    delivered to the platform owner account — no additional configuration required.
                  </p>
                </div>
                <Badge className="text-xs bg-chart-2/20 text-chart-2 border-chart-2/30 shrink-0">
                  Enabled
                </Badge>
              </div>
            </CardContent>
          </Card>
        </section>

      </div>
    </AppLayout>
  );
}
