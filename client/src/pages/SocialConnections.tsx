import { useEffect, useState, useCallback } from "react";
import AppLayout from "@/components/AppLayout";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { toast } from "sonner";
import { Globe, Trash2, CheckCircle2, Loader2, Link2, RefreshCw, Lock, Info, AlertTriangle, Plus } from "lucide-react";
import { useSearch } from "wouter";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";

const PLATFORM_INFO: Record<string, { label: string; color: string; description: string; scopes: string; envKey: string }> = {
  tiktok: { label: "TikTok", color: "text-chart-4", description: "Upload and publish short-form videos directly to TikTok.", scopes: "user.info.basic, video.upload, video.publish", envKey: "TIKTOK_CLIENT_KEY" },
  instagram: { label: "Instagram", color: "text-chart-4", description: "Publish Reels and feed videos to your Instagram Business account.", scopes: "instagram_basic, instagram_content_publish, instagram_manage_insights", envKey: "FACEBOOK_APP_ID" },
  youtube: { label: "YouTube", color: "text-destructive", description: "Upload videos and Shorts to your YouTube channel.", scopes: "youtube.upload, youtube.readonly", envKey: "YOUTUBE_CLIENT_ID" },
  facebook: { label: "Facebook", color: "text-chart-5", description: "Post videos to your Facebook Pages.", scopes: "pages_manage_posts, publish_video", envKey: "FACEBOOK_APP_ID" },
  twitter: { label: "X / Twitter", color: "text-foreground", description: "Post video tweets to your X (Twitter) account.", scopes: "tweet.read, tweet.write, users.read", envKey: "TWITTER_CLIENT_ID" },
  linkedin: { label: "LinkedIn", color: "text-chart-5", description: "Share video content to your LinkedIn profile or company page.", scopes: "openid, profile, w_member_social", envKey: "LINKEDIN_CLIENT_ID" },
};

function openOAuthPopup(url: string, platform: string): Promise<void> {
  return new Promise((resolve) => {
    const width = 520, height = 680;
    const left = Math.round(window.screenX + (window.outerWidth - width) / 2);
    const top = Math.round(window.screenY + (window.outerHeight - height) / 2);
    const popup = window.open(url, `oauth_${platform}`, `width=${width},height=${height},left=${left},top=${top},toolbar=0,scrollbars=1,status=1,resizable=1`);
    if (!popup) { window.location.href = url; resolve(); return; }
    const timer = setInterval(() => { if (popup.closed) { clearInterval(timer); resolve(); } }, 400);
    setTimeout(() => { clearInterval(timer); if (!popup.closed) popup.close(); resolve(); }, 5 * 60 * 1000);
  });
}

export default function SocialConnections() {
  const search = useSearch();
  const { data: connections, refetch, isLoading: connectionsLoading } = trpc.social.listConnections.useQuery();
  const { data: subData } = trpc.subscription.getMyTier.useQuery();
  const { data: platformStatus, refetch: refetchStatus } = trpc.social.platformStatus.useQuery();
  const [connecting, setConnecting] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState<number | null>(null);
  const [credentialModalPlatform, setCredentialModalPlatform] = useState<string | null>(null);
  const [noPage, setNoPage] = useState(false);
  const [noInstagram, setNoInstagram] = useState(false);

  const disconnect = trpc.social.disconnectAccount.useMutation({
    onSuccess: () => { toast.success("Account disconnected"); setDisconnecting(null); refetch(); },
    onError: (err) => { toast.error(err.message); setDisconnecting(null); },
  });

  useEffect(() => {
    const params = new URLSearchParams(search);
    const connectedPlatform = params.get("connected");
    const errorPlatform = params.get("platform");
    const errorCode = params.get("error");
    if ((connectedPlatform || errorCode) && window.opener) window.opener.postMessage({ type: "post-social-oauth", connected: connectedPlatform, platform: errorPlatform, error: errorCode }, window.location.origin);
    if (connectedPlatform === "1" && errorPlatform) {
      const label = PLATFORM_INFO[errorPlatform]?.label ?? errorPlatform;
      toast.success(`${label} connected successfully!`);
      refetch(); refetchStatus();
      window.history.replaceState({}, "", "/social");
    } else if (errorCode) {
      const errorMap: Record<string, string> = {
        auth_required: "You must be signed in to connect a platform.",
        not_configured: "This platform's credentials are not yet configured.",
        coming_soon: "This platform is coming soon.",
        platform_denied: "You denied access. Try again if this was a mistake.",
        missing_params: "OAuth response was incomplete. Please try again.",
        invalid_state: "OAuth session expired. Please try again.",
        token_exchange_failed: "Could not obtain access from the platform. Please try again.",
        db_error: "A database error occurred. Please try again.",
        no_page: "No Page shared, reconnect and select your Page",
        no_instagram: "No Instagram professional account found. Reconnect Instagram and, when Facebook asks, select your Facebook Page and the Instagram account linked to it.",
      };
      const label = errorPlatform ? (PLATFORM_INFO[errorPlatform]?.label ?? errorPlatform) : "";
      const msg = errorMap[errorCode] ?? "Connection failed. Please try again.";
      if (errorCode === "no_page") setNoPage(true);
      if (errorCode === "no_instagram") setNoInstagram(true);
      toast.error(label ? `${label}: ${msg}` : msg);
      window.history.replaceState({}, "", "/social");
    }
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.data?.type !== "post-social-oauth") return;
      if (event.data.error === "no_page") { setNoPage(true); toast.error("Meta connected your profile but returned no Facebook Page. Check Page access, then try Connect again."); }
      if (event.data.error === "no_instagram") setNoInstagram(true);
      else if (event.data.error) toast.error("Connection failed: " + event.data.error);
      else if (event.data.connected) toast.success("Connected successfully");
      void refetch();
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);
  const tierOk = !!subData?.features.social;
  const accountsByPlatform = new Map<string, NonNullable<typeof connections>>();
  for (const c of connections ?? []) accountsByPlatform.set(c.platform, [...(accountsByPlatform.get(c.platform) ?? []), c]);

  const handleConnect = useCallback(async (platform: string, add = false) => {
    const soon = (platformStatus as Record<string, { comingSoon?: boolean }> | undefined)?.[platform]?.comingSoon ?? false;
    if (soon) { toast.info(`${PLATFORM_INFO[platform]?.label ?? platform} publishing is coming soon.`); return; }
    if (!tierOk) { window.dispatchEvent(new CustomEvent("post:upgrade", { detail: "UPGRADE_REQUIRED:social:starter:tier" })); return; }
    // Check if platform is configured before attempting OAuth
    const isConfigured = (platformStatus as Record<string, { configured?: boolean }> | undefined)?.[platform]?.configured ?? false;
    if (!isConfigured) {
      setCredentialModalPlatform(platform);
      return;
    }
    setConnecting(platform);
    try {
      const resp = await fetch(`${import.meta.env.BASE_URL}api/social/initiate/${platform}${add ? "?add=1" : ""}`, { credentials: "include" });
      if (!resp.ok) {
        const body = await resp.json().catch(() => ({})) as { error?: string };
        if (body.error === "not_configured") {
          setCredentialModalPlatform(platform);
          return;
        }
        throw new Error(body.error ?? `Server error ${resp.status}`);
      }
      const { url } = await resp.json() as { url: string };
      toast.info(`Opening ${PLATFORM_INFO[platform]?.label ?? platform} authorization...`);
      await openOAuthPopup(url, platform);
      await new Promise((r) => setTimeout(r, 800));
      await refetch(); await refetchStatus();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Connection failed. Please try again.");
    } finally {
      setConnecting(null);
    }
  }, [tierOk, refetch, refetchStatus, platformStatus]);

  const allUnconfigured = !connectionsLoading && Object.values(platformStatus ?? {}).every((s) => !(s as { configured?: boolean })?.configured);

  return (
    <AppLayout>
      <div className="p-6 max-w-3xl mx-auto">
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="font-heading text-2xl font-bold">Social Connections</h1>
            <p className="text-muted-foreground text-sm mt-1">Connect an account for each business — add as many per platform as you need. POST picks the right one before posting and asks you to confirm.</p>
          </div>
          <Button size="sm" variant="outline" onClick={() => { refetch(); refetchStatus(); }} disabled={connectionsLoading} className="border-border">
            <RefreshCw className={`w-4 h-4 mr-2 ${connectionsLoading ? "animate-spin" : ""}`} />Refresh
          </Button>
        </div>

        {allUnconfigured && (
          <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-4 mb-6 flex items-start gap-3">
            <Info className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-amber-500">Platform credentials not yet configured</p>
              <p className="text-xs text-amber-500/80 mt-1">Add your developer app credentials in <strong>Settings &rarr; Secrets</strong>. Each platform requires a Client ID + Secret. Once added, the Connect button activates immediately.</p>
            </div>
          </div>
        )}

        {!tierOk && (
          <div className="bg-primary/5 border border-primary/20 rounded-xl p-4 mb-6 flex items-start gap-3">
            <Info className="w-5 h-5 text-primary shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-medium text-primary">Pro or Top Tier required</p>
              <p className="text-xs text-primary/70 mt-1">Upgrade your plan to connect social platforms and enable automated posting.</p>
              <Button size="sm" variant="outline" className="mt-2 border-primary/30 text-primary" onClick={() => (window.location.href = "/pricing")}>View Plans</Button>
            </div>
          </div>
        )}

        {noPage && (
          <div className="bg-destructive/10 border border-destructive/30 rounded-xl p-4 mb-6 flex items-start gap-3" data-testid="facebook-no-page-alert">
            <Info className="w-5 h-5 text-destructive shrink-0 mt-0.5" />
            <p className="text-sm font-semibold text-destructive">No Page shared, reconnect and select your Page</p>
          </div>
        )}

        {noInstagram && (
          <div className="bg-destructive/10 border border-destructive/30 rounded-xl p-4 mb-6 flex items-start gap-3" data-testid="instagram-no-account-alert">
            <Info className="w-5 h-5 text-destructive shrink-0 mt-0.5" />
            <p className="text-sm font-semibold text-destructive">No Instagram professional account found. Reconnect Instagram and, when Facebook asks, select your Facebook Page and the Instagram account linked to it.</p>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4">
          {Object.entries(PLATFORM_INFO).map(([key, info]) => {
            const accounts = accountsByPlatform.get(key) ?? [];
            const isConnected = accounts.length > 0;
            const isConfigured = (platformStatus as Record<string, { configured?: boolean }> | undefined)?.[key]?.configured ?? false;
            const isComingSoon = (platformStatus as Record<string, { comingSoon?: boolean }> | undefined)?.[key]?.comingSoon ?? false;
            const isConnectingThis = connecting === key;
            return (
              <Card key={key} className="bg-card border-border">
                <CardContent className="p-4">
                  <div className="flex items-center gap-4">
                    <div className="w-10 h-10 rounded-lg bg-muted flex items-center justify-center shrink-0">
                      <Globe className={`w-5 h-5 ${info.color}`} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-medium text-sm">{info.label}</p>
                        {isComingSoon ? (
                          <Badge variant="outline" className="text-xs border-muted-foreground/40 text-muted-foreground">
                            Coming Soon
                          </Badge>
                        ) : (!isConfigured && !isConnected && (
                          <Badge variant="outline" className="text-xs border-amber-500/40 text-amber-500">
                            <Lock className="w-2.5 h-2.5 mr-1" />Credentials Required
                          </Badge>
                        ))}
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">{isConnected ? `${accounts.length} account${accounts.length > 1 ? "s" : ""} connected` : info.description}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {isComingSoon ? (
                        <Button size="sm" variant="outline" disabled className="border-border text-muted-foreground cursor-not-allowed" data-testid={`social-comingsoon-${key}`}>
                          Coming Soon
                        </Button>
                      ) : isConnected ? (
                        <Button size="sm" variant="outline" disabled={!tierOk || isConnectingThis} onClick={() => handleConnect(key, true)} data-testid={`add-account-${key}`}>
                          {isConnectingThis ? <Loader2 className="w-4 h-4 animate-spin" /> : <><Plus className="w-4 h-4 mr-1.5" />Add Account</>}
                        </Button>
                      ) : isConfigured ? (
                        <Button size="sm" disabled={!tierOk || isConnectingThis} onClick={() => handleConnect(key)} className="glow-violet" data-testid={`connect-${key}`}>
                          {isConnectingThis ? <Loader2 className="w-4 h-4 animate-spin" /> : <><Link2 className="w-4 h-4 mr-1.5" />Connect</>}
                        </Button>
                      ) : (
                        <Button size="sm" variant="outline" className="border-amber-500/40 text-amber-500 hover:bg-amber-500/10" onClick={() => setCredentialModalPlatform(key)}>
                          <Lock className="w-4 h-4 mr-1.5" />Setup Required
                        </Button>
                      )}
                    </div>
                  </div>
                  {isConnected && (
                    <div className="mt-3 pl-14 space-y-1.5" data-testid={`accounts-${key}`}>
                      {accounts.map((a) => (
                        <div key={a.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2" data-testid={`account-row-${a.id}`}>
                          <span className="text-sm flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5 text-chart-2" />{a.accountHandle ?? a.accountName ?? "Connected"}</span>
                          <Button size="sm" variant="ghost" onClick={() => { setDisconnecting(a.id); disconnect.mutate({ id: a.id }); }} disabled={disconnecting === a.id}
                            className="h-7 text-destructive hover:text-destructive hover:bg-destructive/10" data-testid={`disconnect-account-${a.id}`}>
                            {disconnecting === a.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                          </Button>
                        </div>
                      ))}
                      {(key === "instagram" || key === "facebook") && <p className="text-[11px] text-muted-foreground">Adding another business? In the Meta prompt, select every Page / Instagram account you want POST to use.</p>}
                    </div>
                  )}
                  {!isConnected && !isConfigured && !isComingSoon && (
                    <p className="text-xs text-muted-foreground mt-2 pl-14">
                      Add <code className="text-xs bg-muted px-1 rounded">{info.envKey}</code> in <strong>Settings &rarr; Secrets</strong> to activate.
                    </p>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>

      {/* ── API Credentials Required Modal ── */}
      <Dialog open={!!credentialModalPlatform} onOpenChange={() => setCredentialModalPlatform(null)}>
        <DialogContent className="bg-card border-border max-w-md">
          <DialogHeader>
            <DialogTitle className="font-heading flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-amber-500" />
              API Credentials Required
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              <strong className="text-foreground">{credentialModalPlatform ? PLATFORM_INFO[credentialModalPlatform]?.label : ""}</strong> requires
              developer API credentials before you can connect your account.
            </p>
            <div className="bg-muted/30 border border-border rounded-lg p-3 space-y-2">
              <p className="text-xs font-semibold text-foreground">What you need:</p>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Lock className="w-3 h-3 shrink-0" />
                <span>Client ID (or App ID)</span>
              </div>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Lock className="w-3 h-3 shrink-0" />
                <span>Client Secret (or App Secret)</span>
              </div>
            </div>
            <div className="bg-primary/5 border border-primary/20 rounded-lg p-3">
              <p className="text-xs text-muted-foreground">
                <strong className="text-primary">How to add:</strong> Go to{" "}
                <strong>Settings → Secrets</strong> and add the environment variable{" "}
                <code className="text-xs bg-muted px-1 rounded">{credentialModalPlatform ? PLATFORM_INFO[credentialModalPlatform]?.envKey : ""}</code>{" "}
                along with its corresponding secret key. Once added, the Connect button activates immediately.
              </p>
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setCredentialModalPlatform(null)}>
              Close
            </Button>
            <Button className="glow-violet" onClick={() => { setCredentialModalPlatform(null); window.location.href = "/settings"; }}>
              Go to Settings
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}
