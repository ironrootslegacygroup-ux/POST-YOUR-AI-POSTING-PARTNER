import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { VIDEO_FONTS, type TextLayerStyle, type VideoFontId } from "@shared/videoStyle";
import { Check } from "lucide-react";

export const fontFamily = (id: VideoFontId) => (id === "classic" ? "'Helvetica Neue', Arial, sans-serif" : `"Post-${id}", sans-serif`);
const SWATCHES = ["#FFFFFF", "#FFD60A", "#FF2D55", "#25F4EE", "#34C759", "#FF9F0A", "#BF5AF2", "#000000"];

export function TextLayerControls({ label, value, onChange, testPrefix }: {
  label: string; value: TextLayerStyle; onChange: (v: TextLayerStyle) => void; testPrefix: string;
}) {
  const set = (p: Partial<TextLayerStyle>) => onChange({ ...value, ...p });
  return (
    <div className="space-y-3 rounded-xl border border-border bg-background/40 p-3" data-testid={`${testPrefix}-controls`}>
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
      <div className="space-y-1.5">
        <Label className="text-xs">Font</Label>
        <Select value={value.font} onValueChange={(f) => set({ font: f as VideoFontId })}>
          <SelectTrigger className="h-9 bg-input" data-testid={`${testPrefix}-font-select`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {VIDEO_FONTS.map((f) => (
              <SelectItem key={f.id} value={f.id} data-testid={`${testPrefix}-font-${f.id}`}>
                <span style={{ fontFamily: fontFamily(f.id), fontWeight: f.id === "classic" ? 800 : undefined }}>{f.label}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs">Color</Label>
        <div className="flex flex-wrap items-center gap-1.5">
          {SWATCHES.map((c) => (
            <button key={c} type="button" onClick={() => set({ color: c })} aria-label={c} data-testid={`${testPrefix}-color-${c.slice(1)}`}
              className="relative h-7 w-7 rounded-full border border-white/20 transition-transform hover:scale-110" style={{ background: c }}>
              {value.color.toUpperCase() === c && <Check className={`absolute inset-0 m-auto h-3.5 w-3.5 ${c === "#FFFFFF" || c === "#FFD60A" ? "text-black" : "text-white"}`} />}
            </button>
          ))}
          <label className="relative h-7 w-7 cursor-pointer overflow-hidden rounded-full border border-dashed border-white/40" title="Custom color"
            style={{ background: "conic-gradient(red, yellow, lime, cyan, blue, magenta, red)" }}>
            <input type="color" value={value.color} onChange={(e) => set({ color: e.target.value.toUpperCase() })}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0" data-testid={`${testPrefix}-color-picker`} />
          </label>
          <span className="ml-1 font-mono text-[11px] text-muted-foreground" data-testid={`${testPrefix}-color-value`}>{value.color.toUpperCase()}</span>
        </div>
      </div>
      <div className="flex items-center justify-between">
        <Label className="text-xs" htmlFor={`${testPrefix}-box`}>Background box</Label>
        <Switch id={`${testPrefix}-box`} checked={value.box} onCheckedChange={(b) => set({ box: b })} data-testid={`${testPrefix}-box-toggle`} />
      </div>
    </div>
  );
}
