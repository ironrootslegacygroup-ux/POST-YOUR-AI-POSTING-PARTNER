import { History, Loader2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";

const KIND: Record<string, string> = { proposal: "Approved suggestion", weekly_rewrite: "Weekly results review", undo: "Undo" };

/** What changed in the Virality Core, why, and a one-tap undo for the latest change. */
export function EngineChangeLog() {
  const utils = trpc.useUtils();
  const { data = [], isLoading } = trpc.viralityEngine.changes.useQuery();
  const undo = trpc.viralityEngine.undoChange.useMutation({
    onSuccess: () => { toast.success("Change undone — the previous rules are active again."); utils.viralityEngine.invalidate(); },
    onError: (e) => toast.error(e.message),
  });
  return (
    <section className="rounded-2xl border border-border bg-card p-5 space-y-3" data-testid="engine-change-log">
      <div className="flex items-center gap-2"><History className="h-4 w-4 text-primary" /><h2 className="font-semibold">Change log</h2></div>
      {isLoading && <div className="h-16 animate-pulse rounded-xl bg-muted/40" />}
      {!isLoading && data.length === 0 && <p className="text-sm text-muted-foreground" data-testid="engine-change-log-empty">No changes yet. Every update to the Core will be listed here with the reason.</p>}
      {data.map((c) => (
        <div key={c.id} className={`rounded-xl border border-border/70 p-3 ${c.undone ? "opacity-50" : ""}`} data-testid={`engine-change-${c.id}`}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">{KIND[c.kind] ?? c.kind} · {new Date(c.createdAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}{c.undone ? " · undone" : ""}</p>
              <p className="text-sm font-medium">{c.summary}</p>
              <p className="text-xs text-muted-foreground">{c.reason}</p>
            </div>
            {c.canUndo && (
              <Button size="sm" variant="outline" disabled={undo.isPending} onClick={() => undo.mutate({ id: c.id })} data-testid={`engine-change-${c.id}-undo`}>
                {undo.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <><Undo2 className="mr-1 h-3.5 w-3.5" />Undo</>}
              </Button>
            )}
          </div>
          {(c.added.length > 0 || c.removed.length > 0) && (
            <ul className="mt-2 space-y-0.5 text-[11px]">
              {c.added.slice(0, 6).map((r, i) => <li key={`a${i}`} className="text-emerald-400">+ {r}</li>)}
              {c.removed.slice(0, 6).map((r, i) => <li key={`r${i}`} className="text-red-400">− {r}</li>)}
            </ul>
          )}
        </div>
      ))}
    </section>
  );
}
