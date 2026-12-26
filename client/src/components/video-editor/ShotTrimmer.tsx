import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { MAX_SHOT_SEC, MIN_SHOT_SEC, type ManualShot } from "@shared/videoStyle";
import { Pause, Play, Scissors } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Source } from "./ShotTimeline";

/** Trim one shot's in/out points while watching the original footage. */
export function ShotTrimmer({ source, shot, onChange }: { source: Source; shot: ManualShot; onChange: (s: ManualShot) => void }) {
  const v = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(shot.start);
  const max = source.isImage ? MAX_SHOT_SEC : source.duration;
  const end = shot.start + shot.dur;

  useEffect(() => { if (v.current && !playing) v.current.currentTime = shot.start; setT(shot.start); }, [shot.start, source.url]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (a: number, b: number) => {
    let s = Math.max(0, Math.min(a, max - MIN_SHOT_SEC));
    let e = Math.min(max, Math.max(b, s + MIN_SHOT_SEC));
    if (e - s > MAX_SHOT_SEC) { if (a !== shot.start) s = e - MAX_SHOT_SEC; else e = s + MAX_SHOT_SEC; }
    onChange({ ...shot, start: Number(s.toFixed(2)), dur: Number((e - s).toFixed(2)) });
  };
  const play = () => {
    const el = v.current;
    if (!el) return;
    if (playing) { el.pause(); setPlaying(false); return; }
    if (el.currentTime < shot.start || el.currentTime >= end - 0.05) el.currentTime = shot.start;
    el.play().then(() => setPlaying(true)).catch(() => {});
  };
  const onTime = () => {
    const el = v.current;
    if (!el) return;
    setT(el.currentTime);
    if (playing && el.currentTime >= end) { el.pause(); el.currentTime = shot.start; setPlaying(false); }
  };

  if (source.isImage) {
    return (
      <div className="space-y-3" data-testid="shot-trimmer">
        <img src={source.url} alt="" className="mx-auto max-h-56 rounded-lg object-contain" />
        <p className="text-xs text-muted-foreground">Photo — set how long it stays on screen: <b className="text-foreground">{shot.dur.toFixed(1)}s</b></p>
        <Slider value={[shot.dur]} min={MIN_SHOT_SEC} max={6} step={0.1} onValueChange={([d]) => onChange({ ...shot, start: 0, dur: Number(d.toFixed(2)) })} data-testid="trim-photo-duration" />
      </div>
    );
  }
  return (
    <div className="space-y-3" data-testid="shot-trimmer">
      <div className="relative mx-auto w-full max-w-[220px] overflow-hidden rounded-xl bg-black">
        <video ref={v} src={source.url} playsInline controls controlsList="nodownload noplaybackrate" preload="auto" onTimeUpdate={onTime} onPause={() => setPlaying(false)}
          className="aspect-[9/16] w-full object-contain" data-testid="trim-source-video" />
      </div>
      <div className="space-y-1.5">
        <div className="relative pt-3">
          <div className="pointer-events-none absolute top-0 h-2 w-0.5 bg-white" style={{ left: `${(t / max) * 100}%` }} data-testid="trim-playhead" />
          <Slider value={[shot.start, end]} min={0} max={max} step={0.05} minStepsBetweenThumbs={Math.round(MIN_SHOT_SEC / 0.05)}
            onValueChange={([a, b]) => set(a, b)} data-testid="trim-range-slider" />
        </div>
        <div className="flex justify-between text-[11px] tabular-nums text-muted-foreground">
          <span data-testid="trim-in-value">In {shot.start.toFixed(2)}s</span>
          <span className="text-foreground" data-testid="trim-duration-value">{shot.dur.toFixed(2)}s</span>
          <span data-testid="trim-out-value">Out {end.toFixed(2)}s</span>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <Button size="sm" variant="outline" onClick={() => set(t, end)} data-testid="trim-set-in-btn"><Scissors className="mr-1 h-3.5 w-3.5" />Set in</Button>
        <Button size="sm" variant="secondary" onClick={play} data-testid="trim-preview-btn">{playing ? <Pause className="mr-1 h-3.5 w-3.5" /> : <Play className="mr-1 h-3.5 w-3.5" />}{playing ? "Pause" : "Preview"}</Button>
        <Button size="sm" variant="outline" onClick={() => set(shot.start, t)} data-testid="trim-set-out-btn"><Scissors className="mr-1 h-3.5 w-3.5 -scale-x-100" />Set out</Button>
      </div>
      <p className="text-[11px] text-muted-foreground">Scrub the source, then tap Set in / Set out at the playhead — or drag the handles.</p>
    </div>
  );
}
