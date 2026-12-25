import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { Loader2, Rocket } from "lucide-react";
import { Link } from "wouter";

type Account = { id: number; platform: string; handle: string };

/** Before publishing: POST picks the matching account; the user confirms. */
export function PublishConfirmDialog({ draftId, open, onClose, onConfirm }: {
  draftId: number; open: boolean; onClose: () => void; onConfirm: (connectionId: number) => void;
}) {
  const match = trpc.brand.matchTargetHandle.useQuery({ draftId }, { enabled: open, staleTime: 0 });
  const [sel, setSel] = useState(0);
  useEffect(() => { if (match.data) setSel(match.data.recommendedIndex); }, [match.data]);
  if (!open) return null;
  const accounts = (match.data?.accounts ?? []) as Account[];

  return (
    <div className="fixed inset-0 z-[90] bg-background/80 backdrop-blur-sm flex items-center justify-center p-4" data-testid="post-confirm-dialog">
      <div className="w-full max-w-sm bg-card border border-border rounded-2xl p-5 space-y-4">
        <div>
          <h3 className="text-lg font-bold">Post to which account?</h3>
          <p className="text-sm text-muted-foreground">POST matched this video to the account below. Confirm or switch.</p>
        </div>
        {match.isLoading ? (
          <div className="py-6 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-primary" /></div>
        ) : accounts.length === 0 ? (
          <div className="text-sm text-muted-foreground space-y-3" data-testid="no-accounts-msg">
            <p>No social account connected yet.</p>
            <Link href="/social"><Button size="sm" className="w-full">Connect an account</Button></Link>
          </div>
        ) : (
          <div className="space-y-2">
            {accounts.map((a, i) => (
              <button key={a.id} onClick={() => setSel(i)} data-testid={`confirm-account-${i}`}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg border text-sm transition-colors ${sel === i ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-muted"}`}>
                <span>@{a.handle} <span className="text-muted-foreground capitalize">· {a.platform}</span></span>
                {i === match.data?.recommendedIndex && <span className="text-[10px] uppercase tracking-wide">Recommended</span>}
              </button>
            ))}
          </div>
        )}
        <div className="flex gap-2">
          {accounts.length > 0 && (
            <Button className="flex-1 glow-violet" onClick={() => onConfirm(accounts[sel].id)} data-testid="confirm-post-btn">
              <Rocket className="w-4 h-4 mr-1" />Post to this account
            </Button>
          )}
          <Button variant="outline" onClick={onClose} data-testid="confirm-cancel-btn">Cancel</Button>
        </div>
      </div>
    </div>
  );
}
