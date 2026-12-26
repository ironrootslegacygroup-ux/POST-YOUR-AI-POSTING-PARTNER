import { useEffect, useRef, useState } from "react";
import type { TextLayerStyle, VideoStyle } from "@shared/videoStyle";
import { fontFamily } from "./TextLayerControls";
import { Move } from "lucide-react";

const ACCENT = "rgba(255,45,85,0.92)";

function wrap(text: string, max: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if ((cur + " " + w).trim().length > max && cur) { out.push(cur); cur = w; } else cur = (cur + " " + w).trim();
  }
  if (cur) out.push(cur);
  return out.slice(0, 3);
}

/** One draggable text block, sized exactly like the 1080x1920 render (scaled). */
function Layer({ id, lines, layer, size, boxBg, scale, frame, onMove, single }: {
  id: string; lines: string[]; layer: TextLayerStyle; size: number; boxBg: string; scale: number; single?: boolean;
  frame: React.RefObject<HTMLDivElement | null>; onMove: (x: number, y: number) => void;
}) {
  const [drag, setDrag] = useState(false);
  const move = (e: React.PointerEvent) => {
    if (!drag || !frame.current) return;
    const r = frame.current.getBoundingClientRect();
    let x = Math.min(0.95, Math.max(0.05, (e.clientX - r.left) / r.width));
    const y = Math.min(0.95, Math.max(0.05, (e.clientY - r.top) / r.height));
    if (Math.abs(x - 0.5) < 0.025) x = 0.5; // snap to center
    onMove(Number(x.toFixed(3)), Number(y.toFixed(3)));
  };
  const stroke = layer.box ? "1px 1px 2px rgba(0,0,0,.6)" : "0 0 3px #000, 2px 2px 3px rgba(0,0,0,.8), -1px -1px 2px #000";
  return (
    <div
      data-testid={`preview-layer-${id}`}
      onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); setDrag(true); }}
      onPointerMove={move}
      onPointerUp={() => setDrag(false)}
      className={`absolute flex cursor-grab touch-none select-none flex-col items-center ${drag ? "cursor-grabbing" : ""}`}
      style={{ left: `${layer.x * 100}%`, top: `${layer.y * 100}%`, transform: "translate(-50%,-50%)" }}
    >
      {/* Mirrors the renderer: hook = one boxed drawtext per line every 112px; script = one box, 12px line spacing. */}
      {(single ? [lines.join("\n")] : lines).map((l, i) => (
        <span key={i} className={`whitespace-pre text-center transition-shadow ${drag ? "ring-2 ring-white/70" : "hover:ring-1 hover:ring-white/40"}`}
          style={{ fontFamily: fontFamily(layer.font), fontWeight: layer.font === "classic" ? 800 : 400, fontSize: size * scale, lineHeight: single ? (size + 12) / size : 1, color: layer.color,
            background: layer.box ? boxBg : "transparent", padding: layer.box ? 22 * scale : 0, textShadow: stroke,
            marginTop: !single && i > 0 ? (112 - size - (layer.box ? 44 : 0)) * scale : 0 }}>
          {l}
        </span>
      ))}
      <Move className="absolute -right-5 -top-5 h-4 w-4 text-white/70 drop-shadow" />
    </div>
  );
}

export function TextStylePreview({ posterUrl, hook, line, style, onChange }: {
  posterUrl: string | null; hook: string; line: string; style: VideoStyle; onChange: (s: VideoStyle) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.25);
  useEffect(() => {
    if (!frame.current) return;
    const ro = new ResizeObserver(([e]) => setScale(e.contentRect.width / 1080));
    ro.observe(frame.current);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="space-y-2">
      <div ref={frame} className="relative mx-auto aspect-[9/16] w-full max-w-[300px] overflow-hidden rounded-2xl bg-black shadow-2xl ring-1 ring-white/10" data-testid="text-style-preview">
        {posterUrl && <img src={posterUrl} alt="" className="absolute inset-0 h-full w-full object-contain" data-testid="text-style-preview-frame" />}
        <div className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-white/10" />
        <div className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-white/10" />
        <Layer id="hook" lines={wrap(hook.toUpperCase() || "YOUR HOOK", 16)} layer={style.hook} size={92} boxBg={ACCENT} scale={scale} frame={frame}
          onMove={(x, y) => onChange({ ...style, hook: { ...style.hook, x, y } })} />
        <Layer id="lines" lines={wrap(line || "On-screen text", 22)} layer={style.lines} size={64} boxBg="rgba(0,0,0,0.55)" scale={scale} frame={frame} single
          onMove={(x, y) => onChange({ ...style, lines: { ...style.lines, x, y } })} />
      </div>
      <p className="text-center text-[11px] text-muted-foreground">Drag the hook and on-screen text anywhere. Snaps to center.</p>
    </div>
  );
}
