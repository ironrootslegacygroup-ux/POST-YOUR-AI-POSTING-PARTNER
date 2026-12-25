import { Button } from "@/components/ui/button";
import { Loader2, Rocket, Save, Sparkles, AlertTriangle, Trophy, TrendingUp } from "lucide-react";

export type Grade = { score: number; band: "top" | "mid" | "low"; message: string };

const STYLE = {
  top: { ring: "border-chart-2/50 bg-chart-2/5", text: "text-chart-2", Icon: Trophy },
  mid: { ring: "border-primary/40 bg-primary/5", text: "text-primary", Icon: TrendingUp },
  low: { ring: "border-chart-3/50 bg-chart-3/5", text: "text-chart-3", Icon: AlertTriangle },
};

/** Virality score for a finished hand edit. 80+ goes straight through; under 80 offers "Optimize for me". */
export function EditGradePanel({ grade, busy, mode, onGo, onHelp }: {
  grade: Grade; busy: boolean; mode: "post" | "save"; onGo: () => void; onHelp: () => void;
}) {
  const s = STYLE[grade.band];
  return (
    <div className={`rounded-xl border p-4 space-y-3 ${s.ring}`} data-testid="edit-grade-panel">
      <div className="flex items-center gap-3">
        <s.Icon className={`w-5 h-5 ${s.text}`} />
        <span className={`text-2xl font-bold ${s.text}`} data-testid="edit-grade-score">{grade.score}</span>
        <span className="text-xs text-muted-foreground">/ 100 virality</span>
      </div>
      <p className="text-sm leading-relaxed" data-testid="edit-grade-message">{grade.message}</p>
      {grade.band === "top" ? (
        <p className="text-xs text-muted-foreground flex items-center gap-1.5" data-testid="edit-grade-autopost">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />{mode === "post" ? "Posting it for you…" : "Saving it for you…"}
        </p>
      ) : (
        <div className="flex flex-col sm:flex-row gap-2">
          <Button variant="outline" onClick={onGo} disabled={busy} data-testid="edit-post-anyway-btn">
            {mode === "post" ? <><Rocket className="w-4 h-4 mr-1.5" />Post anyway</> : <><Save className="w-4 h-4 mr-1.5" />Save as is</>}
          </Button>
          <Button className="glow-violet" onClick={onHelp} disabled={busy} data-testid="edit-help-btn">
            {busy ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Sparkles className="w-4 h-4 mr-1.5" />}Optimize for me
          </Button>
        </div>
      )}
    </div>
  );
}
