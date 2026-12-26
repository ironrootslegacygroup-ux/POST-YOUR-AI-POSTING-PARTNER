import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { trpc, type RouterOutputs } from "@/lib/trpc";
import { Circle, Loader2, Pause, Play, Square, Trash2, Zap } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Link } from "wouter";
import type { useDeviceRecorder } from "@/hooks/useDeviceRecorder";
import { SOURCE_TYPES } from "./AddSourceForm";
import { StopSessionDialog } from "./StopSessionDialog";

type Source = RouterOutputs["capture"]["listSources"][number];
type Recorder = ReturnType<typeof useDeviceRecorder>;

const STATUS: Record<string, { label: string; cls: string }> = {
  monitoring: { label: "Monitoring", cls: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30" },
  recording: { label: "Recording", cls: "bg-red-500/15 text-red-400 border-red-500/30" },
  paused: { label: "Paused", cls: "bg-muted text-muted-foreground border-border" },
  error: { label: "Offline", cls: "bg-amber-500/15 text-amber-400 border-amber-500/30" },
  connected: { label: "Ready", cls: "bg-primary/15 text-primary border-primary/30" },
};

function Preview({ stream }: { stream: MediaStream | null }) {
  const v = useRef<HTMLVideoElement>(null);
  useEffect(() => { if (v.current) v.current.srcObject = stream; }, [stream]);
  if (!stream) return null;
  return <video ref={v} autoPlay muted playsInline className="aspect-video w-full rounded-xl bg-black object-cover" data-testid="device-camera-preview" />;
}

/** Tiny bar chart of recently logged moments (energy 0–1). */
function EventBars({ events }: { events: { n: number; score: number }[] }) {
  if (!events.length) return <p className="text-[11px] text-muted-foreground">No moments logged yet — POST is watching.</p>;
  return (
    <div className="flex h-8 items-end gap-1" data-testid="event-bars">
      {events.map((e) => <div key={e.n} title={`moment ${e.n} · energy ${(e.score * 100).toFixed(0)}`} className="w-2 rounded-sm bg-gradient-to-t from-primary to-pink-400" style={{ height: `${Math.max(12, e.score * 100)}%` }} />)}
    </div>
  );
}

export function SourceCard({ source, recorder, onChange }: { source: Source; recorder: Recorder; onChange: () => void }) {
  const t = SOURCE_TYPES.find((x) => x.key === source.sourceType) ?? SOURCE_TYPES[0];
  const s = source.session;
  const device = source.connection === "device";
  const mine = device && recorder.recording && recorder.sessionId === s?.id;
  const live = s?.status === "recording" && (device ? mine : source.status === "monitoring" || source.status === "recording");
  const st = STATUS[device && source.status !== "paused" ? (mine ? (source.mode === "continuous" ? "monitoring" : "recording") : "connected") : source.status] ?? STATUS.connected;
  const [stopInfo, setStopInfo] = useState<{ id: number; sec: number; events: number } | null>(null);
  const err = (e: { message: string }) => toast.error(e.message);
  const start = trpc.capture.startSession.useMutation({ onError: err });
  const stop = trpc.capture.stopSession.useMutation({ onError: err });
  const cont = trpc.capture.continueSession.useMutation({ onError: err });
  const mon = trpc.capture.setMonitoring.useMutation({ onSuccess: onChange, onError: err });
  const remove = trpc.capture.removeSource.useMutation({ onSuccess: onChange, onError: err });
  const busy = start.isPending || stop.isPending || cont.isPending;

  const doStart = async () => {
    const r = await start.mutateAsync({ sourceId: source.id });
    if (device && !(await recorder.start(r.sessionId, r.nextSegment))) return;
    onChange();
  };
  const doStop = async () => {
    if (!s) return;
    if (mine) await recorder.stop();
    const r = await stop.mutateAsync({ sessionId: s.id });
    if (device) recorder.closeCamera();
    onChange();
    if (source.mode === "session") setStopInfo({ id: s.id, sec: r.recordedSec, events: r.events });
    else toast.success(r.events >= 3 ? "Feed stopped — POST is compiling the last moments." : "Feed stopped.");
  };
  const doContinue = async () => {
    if (!stopInfo) return;
    const r = await cont.mutateAsync({ sessionId: stopInfo.id });
    setStopInfo(null);
    if (device) await recorder.start(r.sessionId, r.nextSegment);
    onChange();
  };

  return (
    <div className={`space-y-3 rounded-2xl border bg-card p-4 transition-shadow ${live ? "border-red-500/40 shadow-[0_0_30px_-10px_rgba(239,68,68,.6)]" : "border-border"}`} data-testid={`live-source-${source.id}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><t.icon className="h-5 w-5" /></div>
          <div>
            <p className="font-semibold leading-tight" data-testid={`live-source-${source.id}-label`}>{source.label}</p>
            <p className="text-[11px] text-muted-foreground">{t.label} · {source.mode === "continuous" ? "Continuous feed" : "Session"} · {device ? "this device" : "stream URL"}</p>
          </div>
        </div>
        <Badge className={`border ${st.cls}`} data-testid={`live-source-${source.id}-status`}>
          {live && <Circle className="mr-1 h-2 w-2 animate-pulse fill-current" />}{st.label}
        </Badge>
      </div>
      {mine && <Preview stream={recorder.stream} />}
      {source.lastError && source.status === "error" && <p className="text-[11px] text-amber-400" data-testid={`live-source-${source.id}-error`}>{source.lastError}</p>}
      {s && (
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-muted/40 p-2"><p className="text-lg font-bold tabular-nums" data-testid={`live-source-${source.id}-recorded`}>{Math.round((s.recorded ?? 0) / 60)}m</p><p className="text-[10px] text-muted-foreground">watched</p></div>
          <div className="rounded-lg bg-muted/40 p-2"><p className="text-lg font-bold tabular-nums" data-testid={`live-source-${source.id}-events`}>{mine ? recorder.events : s.events}</p><p className="text-[10px] text-muted-foreground">moments</p></div>
          <div className="rounded-lg bg-muted/40 p-2"><p className="text-lg font-bold tabular-nums" data-testid={`live-source-${source.id}-videos`}>{s.compiled}</p><p className="text-[10px] text-muted-foreground">videos</p></div>
        </div>
      )}
      {s && live && <EventBars events={s.recentEvents} />}
      {s && s.compiled > 0 && !live && <Link href="/review" className="flex items-center gap-1 text-xs text-primary hover:underline" data-testid={`live-source-${source.id}-review-link`}><Zap className="h-3 w-3" />See the edits in your Review Queue</Link>}
      <div className="flex flex-wrap gap-2">
        {source.mode === "session" || device ? (
          live
            ? <Button size="sm" variant="destructive" onClick={doStop} disabled={busy} data-testid={`live-stop-btn-${source.id}`}>{busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Square className="mr-1.5 h-4 w-4 fill-current" />}{source.mode === "session" ? "Stop Capture" : "Stop Camera Share"}</Button>
            : <Button size="sm" className="glow-violet" onClick={doStart} disabled={busy || (device && recorder.recording)} data-testid={`live-start-btn-${source.id}`}>{busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Circle className="mr-1.5 h-4 w-4 fill-red-500 text-red-500" />}{source.mode === "session" ? "Start Capture" : "Start Camera Share"}</Button>
        ) : source.status === "paused"
          ? <Button size="sm" variant="secondary" onClick={() => mon.mutate({ id: source.id, on: true })} disabled={mon.isPending} data-testid={`live-resume-btn-${source.id}`}><Play className="mr-1.5 h-4 w-4" />Resume monitoring</Button>
          : <Button size="sm" variant="outline" onClick={() => mon.mutate({ id: source.id, on: false })} disabled={mon.isPending} data-testid={`live-pause-btn-${source.id}`}><Pause className="mr-1.5 h-4 w-4" />Pause</Button>}
        {s?.status === "awaiting_save" || s?.status === "stopped" ? (
          <Button size="sm" variant="outline" onClick={() => setStopInfo({ id: s.id, sec: s.recorded ?? 0, events: s.events })} data-testid={`live-finish-btn-${source.id}`}>Finish session</Button>
        ) : null}
        <Button size="icon" variant="ghost" className="ml-auto h-8 w-8" onClick={() => remove.mutate({ id: source.id })} disabled={live} data-testid={`live-remove-btn-${source.id}`} aria-label="Remove source"><Trash2 className="h-4 w-4 text-destructive" /></Button>
      </div>
      {stopInfo && <StopSessionDialog sessionId={stopInfo.id} recordedSec={stopInfo.sec} events={stopInfo.events} onContinue={doContinue} onClose={() => { setStopInfo(null); onChange(); }} />}
    </div>
  );
}
