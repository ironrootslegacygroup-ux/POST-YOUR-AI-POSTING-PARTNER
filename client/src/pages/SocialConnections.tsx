import { useEffect, useState, useCallback } from "react";
import AppLayout from "@/components/AppLayout";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { toast } from "sonner";
import { Globe, Trash2, CheckCircle2, Loader2, Link2, RefreshCw, Lock, Info, AlertTriangle } from "lucide-react";
import { useSearch } from "wouter";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";

const PLATFORM_INFO: Record<string, { label: string; color: string; description: string; scopes: string; envKey: string }> = {
  tiktok: { label: "TikTok", color: "text-chart-4", description: "Upload and publish short-form videos directly to TikTok.", scopes: "user.info.basic, video.upload, video.publish", envKey: "TIKTOK_CLIENT_KEY" },
  instagram: { label: "Instagram", color: "text-chart-4", description: "Publish Reels and feed videos to your Instagram Business account.", scopes: "instagram_basic, instagram_content_publish", envKey: "FACEBOOK_APP_ID" },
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
  const [disconnecting, setDisconnecting] = useState<string | null>(null);
  const [credentialModalPlatform, setCredentialModalPlatform] = useState<string | null>(null);

  const disconnect = trpc.social.disconnectPlatform.useMutation({
    onSuccess: () => { toast.success("Platform disconnected"); setDisconnecting(null); refetch(); },
    onError: (err) => { toast.error(err.message); setDisconnecting(null); },
  });

  useEffect(() => {
    const params = new URLSearchParams(search);
    const connectedPlatform = params.get("connected");
    const errorPlatform = params.get("platform");
    const errorCode = params.get("error");
    if (connectedPlatform === "1" && errorPlatform) {
      const label = PLATFORM_INFO[errorPlatform]?.label ?? errorPlatform;
      toast.success(`${label} connected successfully!`);
      refetch(); refetchStatus();
      window.history.replaceState({}, "", "/social");
    } else if (errorCode) {
      const errorMap: Record<string, string> = {
        auth_required: "You must be signed in to connect a platform.",
        not_configured: "This platform's credentials are not yet configured.",
        platform_denied: "You denied access. Try again if this was a mistake.",
        missing_params: "OAuth response was incomplete. Please try again.",
        invalid_state: "OAuth session expired. Please try again.",
        token_exchange_failed: "Could not obtain access from the platform. Please try again.",
        db_error: "A database error occurred. Please try again.",
      };
      const label = errorPlatform ? (PLATFORM_INFO[errorPlatform]?.label ?? errorPlatform) : "";
      const msg = errorMap[errorCode] ?? "Connection failed. Please try again.";
      toast.error(label ? `${label}: ${msg}` : msg);
      window.history.replaceState({}, "", "/social");
    }
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

  const tierOk = subData?.tier === "pro" || subData?.tier === "top_tier" || subData?.isSuperAdmin;
  const connectedPlatforms = new Map(connections?.map((c) => [c.platform, c]) ?? []);

  const handleConnect = useCallback(async (platform: string) => {
    if (!tierOk) { toast.error("Upgrade to Pro or Top Tier to connect social platforms."); return; }
    // Check if platform is configured before attempting OAuth
    const isConfigured = (platformStatus as Record<string, { configured?: boolean }> | undefined)?.[platform]?.configured ?? false;
    if (!isConfigured) {
      setCredentialModalPlatform(platform);
      return;
    }
    setConnecting(platform);
    try {
      const resp = await fetch(`/api/social/initiate/${platform}`, { credentials: "include" });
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
  }, [tierOk, refetch, refetchStatus]);

  const allUnconfigured = !connectionsLoading && Object.values(platformStatus ?? {}).every((s) => !(s as { configured?: boolean })?.configured);

  return (
    <AppLayout>
      <div className="p-6 max-w-3xl mx-auto">
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="font-heading text-2xl font-bold">Social Connections</h1>
            <p className="text-muted-foreground text-sm mt-1">Connect your accounts via a secure in-app authorization popup.</p>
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

        <div className="grid grid-cols-1 gap-4">
          {Object.entries(PLATFORM_INFO).map(([key, info]) => {
            const connection = connectedPlatforms.get(key as "tiktok");
            const isConnected = !!connection;
            const isConfigured = (platformStatus as Record<string, { configured?: boolean }> | undefined)?.[key]?.configured ?? false;
            const isConnectingThis = connecting === key;
            const isDisconnectingThis = disconnecting === key;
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
                        {!isConfigured && !isConnected && (
                          <Badge variant="outline" className="text-xs border-amber-500/40 text-amber-500">
                            <Lock className="w-2.5 h-2.5 mr-1" />Credentials Required
                          </Badge>
                        )}
                      </div>
                      {isConnected
                        ? <p className="text-xs text-chart-2 mt-0.5">{connection.accountHandle ?? connection.accountName ?? "Connected"}</p>
                        : <p className="text-xs text-muted-foreground mt-0.5">{info.description}</p>
                      }
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {isConnected ? (
                        <>
                          <Badge className="bg-chart-2/10 text-chart-2 border-chart-2/30 text-xs">
                            <CheckCircle2 className="w-3 h-3 mr-1" />Connected
                          </Badge>
                          <Button size="sm" variant="ghost" onClick={() => { setDisconnecting(key); disconnect.mutate({ platform: key as "tiktok" }); }} disabled={isDisconnectingThis || disconnect.isPending} className="text-destructive hover:text-destructive hover:bg-destructive/10">
                            {isDisconnectingThis ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                          </Button>
                        </>
                      ) : isConfigured ? (
                        <Button size="sm" disabled={!tierOk || isConnectingThis} onClick={() => handleConnect(key)} className="glow-violet">
                          {isConnectingThis ? <Loader2 className="w-4 h-4 animate-spin" /> : <><Link2 className="w-4 h-4 mr-1.5" />Connect</>}
                        </Button>
                      ) : (
                        <Button size="sm" variant="outline" className="border-amber-500/40 text-amber-500 hover:bg-amber-500/10" onClick={() => setCredentialModalPlatform(key)}>
                          <Lock className="w-4 h-4 mr-1.5" />Setup Required
                        </Button>
                      )}
                    </div>
                  </div>
                  {isConnected && <p className="text-xs text-muted-foreground mt-2 pl-14">Permissions: <span className="text-foreground/60">{info.scopes}</span></p>}
                  {!isConnected && !isConfigured && (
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
