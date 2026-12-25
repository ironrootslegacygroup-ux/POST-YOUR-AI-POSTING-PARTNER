import { useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { AlertTriangle, Loader2 } from "lucide-react";

const GOALS = ["Grow my audience", "Make money from content", "Save time and automate"];

/** Brand description (rebuilds brand memory) + goal selector (silent update). */
export function BrandSettingsCard() {
  const utils = trpc.useUtils();
  const { data, isLoading } = trpc.brand.profile.useQuery();
  const rebuild = trpc.brand.buildFromDescription.useMutation();
  const setGoal = trpc.brand.setGoal.useMutation();
  const [desc, setDesc] = useState("");
  const [goal, setGoalState] = useState("");
  useEffect(() => { if (data) { setDesc(data.description); setGoalState(data.goal); } }, [data]);

  const changed = !!data && desc.trim() !== data.description.trim();
  const save = async () => {
    if (desc.trim().length < 10) { toast.error("Add a little more detail about your business."); return; }
    try {
      await rebuild.mutateAsync({ description: desc.trim() });
      await Promise.all([utils.brand.profile.invalidate(), utils.brand.status.invalidate()]);
      toast.success("Brand memory rebuilt.");
    } catch { toast.error("Couldn't save. Please try again."); }
  };
  const onGoal = (g: string) => { setGoalState(g); setGoal.mutate({ goal: g }); };

  if (isLoading) return <Card className="bg-card border-border"><CardContent className="py-6 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-primary" /></CardContent></Card>;

  return (
    <Card className="bg-card border-border" data-testid="brand-settings-card">
      <CardContent className="pt-5 space-y-5">
        <div className="space-y-2">
          <label className="text-sm font-medium">About you & your businesses</label>
          <p className="text-xs text-muted-foreground">Who you are, what you do, what you sell. Add new businesses here as you grow.</p>
          <textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={6} data-testid="settings-description-input"
            className="w-full rounded-xl bg-muted border border-border p-3 text-sm resize-none" />
          {changed && (
            <p className="text-xs text-chart-3 flex items-start gap-1.5" data-testid="rebuild-warning">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />Saving a new description rebuilds POST's brand memory from scratch.
            </p>
          )}
          <Button size="sm" onClick={save} disabled={!changed || rebuild.isPending} className="glow-violet" data-testid="settings-description-save">
            {rebuild.isPending ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : null}Save & rebuild
          </Button>
        </div>
        <div className="space-y-2">
          <label className="text-sm font-medium">Current goal</label>
          <Select value={goal} onValueChange={onGoal}>
            <SelectTrigger className="w-full" data-testid="settings-goal-select"><SelectValue placeholder="Pick a goal" /></SelectTrigger>
            <SelectContent>
              {GOALS.map((g) => <SelectItem key={g} value={g} data-testid={`goal-option-${g.toLowerCase().replace(/[^a-z]+/g, "-")}`}>{g}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </CardContent>
    </Card>
  );
}
