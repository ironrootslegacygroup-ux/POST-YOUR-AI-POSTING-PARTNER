import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

type Props = {
  appUrl: string;
  redirectUri: string;
  clientIdHint: string;
  socialCallbacks: { platform: string; url: string }[];
};

function UrlRow({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <div className="space-y-1">
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <div className="flex items-center gap-2">
        <code data-testid={testId} className="bg-muted px-1.5 py-1 rounded text-[11px] flex-1 break-all">{value}</code>
        <Button
          data-testid={`${testId}-copy`}
          variant="ghost" size="sm" className="h-6 w-6 p-0 shrink-0"
          onClick={() => navigator.clipboard.writeText(value).then(() => toast.success("Copied"))}
        >
          <Copy className="w-3 h-3" />
        </Button>
      </div>
    </div>
  );
}

export function OAuthUrlsPanel({ appUrl, redirectUri, clientIdHint, socialCallbacks }: Props) {
  return (
    <div data-testid="oauth-urls-panel" className="rounded-xl border border-border p-4 space-y-4">
      <div>
        <p className="text-sm font-semibold">OAuth URLs for this server</p>
        <p className="text-xs text-muted-foreground">Paste these exactly into each provider's app settings. All hosts must match.</p>
      </div>
      <div className="space-y-3">
        <p className="text-xs font-semibold">Shopify (Partner/Dev Dashboard → Configuration)</p>
        <UrlRow label="App URL" value={appUrl} testId="shopify-app-url" />
        <UrlRow label="Allowed redirection URL" value={redirectUri} testId="shopify-redirect-url" />
        <p data-testid="shopify-client-id-hint" className="text-[11px] text-muted-foreground">
          POST is using Client ID <code className="bg-muted px-1 rounded">{clientIdHint || "not set"}</code>. It must match the Client ID of the app where you saved these URLs.
        </p>
      </div>
      <div className="space-y-3">
        <p className="text-xs font-semibold">Social platforms (redirect / callback URLs)</p>
        {socialCallbacks.map((c) => (
          <UrlRow key={c.platform} label={c.platform} value={c.url} testId={`social-callback-${c.platform}`} />
        ))}
      </div>
    </div>
  );
}
