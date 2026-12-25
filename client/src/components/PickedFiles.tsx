import { Film, ImageIcon, Plus, Rocket, X } from "lucide-react";
import { Button } from "@/components/ui/button";

const mb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);

/** The photos/videos chosen so far. Nothing uploads until Start edit is tapped. */
export function PickedFiles({ files, onRemove, onAdd, onStart }: { files: File[]; onRemove: (i: number) => void; onAdd: () => void; onStart: () => void }) {
  return (
    <div className="space-y-3 text-left" data-testid="picked-files">
      <p className="text-sm font-medium" data-testid="picked-count">{files.length} selected — take your time, nothing uploads until you tap Start edit.</p>
      <ul className="space-y-1.5 max-h-72 overflow-y-auto">
        {files.map((f, i) => (
          <li key={`${f.name}-${f.size}-${i}`} className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm" data-testid={`picked-file-${i}`}>
            {f.type.startsWith("image/") ? <ImageIcon className="w-4 h-4 text-muted-foreground shrink-0" /> : <Film className="w-4 h-4 text-muted-foreground shrink-0" />}
            <span className="flex-1 truncate">{f.name}</span>
            <span className="text-xs text-muted-foreground">{mb(f.size)}</span>
            <button onClick={() => onRemove(i)} className="p-1 rounded hover:bg-background text-muted-foreground hover:text-destructive" aria-label={`Remove ${f.name}`} data-testid={`picked-remove-${i}`}>
              <X className="w-3.5 h-3.5" />
            </button>
          </li>
        ))}
      </ul>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" onClick={onAdd} disabled={files.length >= 20} data-testid="add-more-btn"><Plus className="w-4 h-4 mr-1" />Add more</Button>
        <Button onClick={onStart} className="glow-violet" data-testid="start-edit-btn"><Rocket className="w-4 h-4 mr-1" />Start edit</Button>
      </div>
      {files.length >= 20 && <p className="text-xs text-muted-foreground">20 is the most POST can mix into one edit.</p>}
    </div>
  );
}
