import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { ManualShot } from "@shared/videoStyle";
import { ChevronDown, ChevronUp, Copy, GripVertical, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

export type Source = { src: number; url: string; duration: number; isImage: boolean; available: boolean };
export const frameUrl = (draftId: number, src: number, t: number, w: 180 | 540 = 180) => `${import.meta.env.BASE_URL}api/frames/${draftId}/${src}?t=${Math.max(0, t).toFixed(2)}&w=${w}`;

function Thumb({ draftId, source, at }: { draftId: number; source?: Source; at: number }) {
  if (!source) return <div className="h-[72px] w-[40px] rounded bg-muted" />;
  return <img src={frameUrl(draftId, source.src, at)} alt="" loading="lazy" className="h-[72px] w-[40px] shrink-0 rounded bg-black object-cover" />;
}

export function ShotTimeline({ draftId, sources, shots, selected, onSelect, onChange }: {
  draftId: number; sources: Source[]; shots: ManualShot[]; selected: number; onSelect: (i: number) => void; onChange: (s: ManualShot[]) => void;
}) {
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const move = (from: number, to: number) => {
    if (to < 0 || to >= shots.length || from === to) return;
    const next = [...shots];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x);
    onChange(next);
    onSelect(to);
  };
  const total = shots.reduce((a, s) => a + s.dur, 0);
  const avail = sources.filter((s) => s.available);
  return (
    <div className="space-y-2" data-testid="shot-timeline">
      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground"><b className="text-foreground" data-testid="timeline-shot-count">{shots.length}</b> shots · <span data-testid="timeline-total">{total.toFixed(1)}s</span> + hook intro</p>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline" className="h-8" data-testid="timeline-add-shot-btn"><Plus className="mr-1 h-3.5 w-3.5" />Add shot</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {avail.map((s) => (
              <DropdownMenuItem key={s.src} data-testid={`timeline-add-from-${s.src}`}
                onClick={() => { onChange([...shots, { src: s.src, start: 0, dur: Math.min(2, s.isImage ? 2 : s.duration) }]); onSelect(shots.length); }}>
                From clip {s.src + 1} {s.isImage ? "(photo)" : `(${s.duration.toFixed(0)}s)`}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <ol className="space-y-1.5">
        {shots.map((s, i) => (
          <li key={`${i}-${s.src}-${s.start}`} draggable onDragStart={() => setDragFrom(i)} onDragOver={(e) => e.preventDefault()}
            onDrop={() => { if (dragFrom !== null) move(dragFrom, i); setDragFrom(null); }}
            onClick={() => onSelect(i)} data-testid={`timeline-shot-${i}`}
            className={`group flex items-center gap-2 rounded-xl border p-1.5 pr-2 transition-colors ${i === selected ? "border-primary bg-primary/10" : "border-border bg-background/40 hover:border-primary/40"}`}>
            <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-muted-foreground" />
            <span className="w-4 text-center text-xs tabular-nums text-muted-foreground">{i + 1}</span>
            <Thumb draftId={draftId} source={sources[s.src]} at={s.start + 0.05} />
            <div className="min-w-0 flex-1 text-xs">
              <p className="font-medium">Clip {s.src + 1}{i === 0 && <span className="ml-1.5 rounded bg-primary/20 px-1 text-[10px] text-primary">opener</span>}</p>
              <p className="tabular-nums text-muted-foreground" data-testid={`timeline-shot-${i}-range`}>{s.start.toFixed(2)}s → {(s.start + s.dur).toFixed(2)}s · {s.dur.toFixed(1)}s</p>
            </div>
            <div className="flex items-center">
              <Button size="icon" variant="ghost" className="h-7 w-7" onClick={(e) => { e.stopPropagation(); move(i, i - 1); }} disabled={i === 0} data-testid={`timeline-shot-${i}-up`} aria-label="Move up"><ChevronUp className="h-4 w-4" /></Button>
              <Button size="icon" variant="ghost" className="h-7 w-7" onClick={(e) => { e.stopPropagation(); move(i, i + 1); }} disabled={i === shots.length - 1} data-testid={`timeline-shot-${i}-down`} aria-label="Move down"><ChevronDown className="h-4 w-4" /></Button>
              <Button size="icon" variant="ghost" className="h-7 w-7" onClick={(e) => { e.stopPropagation(); const n = [...shots]; n.splice(i + 1, 0, { ...s }); onChange(n); }} data-testid={`timeline-shot-${i}-duplicate`} aria-label="Duplicate"><Copy className="h-3.5 w-3.5" /></Button>
              <Button size="icon" variant="ghost" className="h-7 w-7 text-destructive" disabled={shots.length <= 1}
                onClick={(e) => { e.stopPropagation(); onChange(shots.filter((_, k) => k !== i)); onSelect(Math.max(0, Math.min(selected, shots.length - 2))); }}
                data-testid={`timeline-shot-${i}-remove`} aria-label="Remove"><Trash2 className="h-3.5 w-3.5" /></Button>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
