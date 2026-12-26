import { useEffect, useRef } from "react";
import AppLayout from "@/components/AppLayout";
import NotFound from "./NotFound";
import { EngineReports } from "@/components/EngineReports";
import { EngineChangeLog } from "@/components/EngineChangeLog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { Loader2, RadarIcon, Check, X, TrendingUp } from "lucide-react";

/** Only the engine owner's account can see this page; everyone else gets the standard 404. */
export default function ViralityEngine() {
  const { data: access, isLoading } = trpc.viralityEngine.access.useQuery();
  if (isLoading) return null;
  return access?.allowed ? <EngineContent /> : <NotFound />;
}

function EngineContent() {
  const utils = trpc.useUtils();
  const { data: core } = trpc.viralityEngine.getCore.useQuery();
  const { data: proposals } = trpc.viralityEngine.listProposals.useQuery();
  const { data: status } = trpc.viralityEngine.status.useQuery(undefined, { refetchInterval: (q) => (q.state.data?.scanning ? 8000 : 60_000) });
  const wasScanning = useRef(false);
  const apply = trpc.viralityEngine.applyProposal.useMutation();
  const dismiss = trpc.viralityEngine.dismissProposal.useMutation();

  const refresh = () => Promise.all([utils.viralityEngine.getCore.invalidate(), utils.viralityEngine.listProposals.invalidate()]);

  useEffect(() => {
    if (wasScanning.current && status && !status.scanning) refresh();
    wasScanning.current = !!status?.scanning;
  }, [status?.scanning]); // eslint-disable-line react-hooks/exhaustive-deps
  const doApply = async (id: number) => { await apply.mutateAsync({ id }); await refresh(); toast.success("Rule added to the virality core."); };
  const doDismiss = async (id: number) => { await dismiss.mutateAsync({ id }); await refresh(); };

  const pending = (proposals ?? []).filter((p) => p.status === "pending");

  return (
    <AppLayout>
      <div className="max-w-3xl mx-auto py-6 px-4 space-y-6" data-testid="virality-engine-page">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">Self-Evolving Virality Engine</h1>
            <p className="text-sm text-muted-foreground">A permanent core of what always works, upgraded by reviewable proposals as competitors and formats evolve.</p>
          </div>
          <div className="shrink-0 text-right text-xs text-muted-foreground" data-testid="scan-status">
            {status?.scanning ? (
              <span className="inline-flex items-center gap-1.5 text-primary"><Loader2 className="w-3.5 h-3.5 animate-spin" />Scanning trends…</span>
            ) : (
              <span className="inline-flex items-center gap-1.5"><RadarIcon className="w-3.5 h-3.5" />Auto-refreshes every 24h</span>
            )}
            {status?.lastScanAt && <p className="mt-0.5">Last scan {new Date(status.lastScanAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</p>}
          </div>
        </div>

        <section>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground mb-2">Self-learning reports</h2>
          <EngineChangeLog />
          <EngineReports />
        </section>

        <section>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground mb-2">Proposed upgrades ({pending.length})</h2>
          <div className="space-y-3">
            {pending.map((p) => (
              <div key={p.id} className="rounded-2xl border border-primary/30 bg-primary/5 p-4 space-y-2" data-testid={`proposal-${p.id}`}>
                <div className="flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-primary" />
                  <h3 className="font-bold">{p.title}</h3>
                  <Badge className="bg-muted text-muted-foreground border-border text-[10px] ml-auto">{p.category}</Badge>
                </div>
                <p className="text-sm">{p.proposedRule}</p>
                <p className="text-xs text-muted-foreground">{p.rationale}</p>
                {p.competitorSignal && <p className="text-xs text-amber-400">Signal: {p.competitorSignal}</p>}
                <div className="flex gap-2 pt-1">
                  <Button size="sm" onClick={() => doApply(p.id)} data-testid={`apply-${p.id}`}><Check className="w-4 h-4 mr-1" />Apply to core</Button>
                  <Button size="sm" variant="outline" onClick={() => doDismiss(p.id)} data-testid={`dismiss-${p.id}`}><X className="w-4 h-4 mr-1" />Dismiss</Button>
                </div>
              </div>
            ))}
            {pending.length === 0 && <p className="text-sm text-muted-foreground py-2">No pending proposals. POST checks for new upgrades automatically every 24 hours.</p>}
          </div>
        </section>

        <section>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground mb-2">Virality core ({(core ?? []).length})</h2>
          <div className="space-y-2">
            {(core ?? []).map((r) => (
              <div key={r.id} className="flex items-start gap-2 rounded-xl border border-border bg-card px-4 py-3" data-testid={`core-rule-${r.id}`}>
                <span className="text-sm flex-1">{r.rule}</span>
                <Badge className={`text-[10px] shrink-0 ${r.source === "evolved" ? "bg-chart-3/20 text-chart-3 border-chart-3/30" : "bg-muted text-muted-foreground border-border"}`}>{r.source}</Badge>
              </div>
            ))}
          </div>
        </section>
      </div>
    </AppLayout>
  );
}
