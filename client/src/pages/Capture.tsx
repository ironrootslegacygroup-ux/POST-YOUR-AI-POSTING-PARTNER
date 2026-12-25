import { useState } from "react";
import { useLocation } from "wouter";
import { toast } from "sonner";
import { Bell, Circle, Clapperboard, Radar, Smartphone, Trash2, Zap } from "lucide-react";
import AppLayout from "@/components/AppLayout";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { useDeviceRecorder } from "@/hooks/useDeviceRecorder";
import { enablePush, pushSupported } from "@/lib/push";
import { AddSourceForm } from "@/components/live/AddSourceForm";
import { SourceCard } from "@/components/live/SourceCard";
import { GuidedIdeas } from "@/components/capture/GuidedIdeas";
import { DeviceRow, type Device } from "@/components/capture/DeviceRow";
import { DevicePicker } from "@/components/capture/DevicePicker";

type Tab = "guided" | "passive" | "devices";
const TABS: { key: Tab; label: string }[] = [
  { key: "guided", label: "Guided Capture" },
  { key: "passive", label: "Passive Capture" },
  { key: "devices", label: "Connected Devices" },
];
const PASSIVE_STEPS = [
  { icon: Radar, title: "Watch", body: "The feed is scored every 10s for sound and motion." },
  { icon: Zap, title: "Log moments", body: "Spikes above the feed's normal level become moments." },
  { icon: Clapperboard, title: "Compile", body: "Enough strong moments become one viral edit (Part 1 & 2 for long runs)." },
  { icon: Trash2, title: "Nothing kept", body: "POST keeps no raw footage — only the edits." },
];

const active = (d: Device, mode: "session" | "continuous") => d.mode === mode && !!d.session && d.session.mode === mode &&
  (["recording", "stopped", "awaiting_save", "editing"].includes(d.session.status) || (mode === "continuous" && ["monitoring", "paused", "error"].includes(d.status)));

export default function Capture() {
  const [tab, setTab] = useState<Tab>("guided");
  const [picker, setPicker] = useState<"guided" | "passive" | null>(null);
  const [, navigate] = useLocation();
  const utils = trpc.useUtils();
  const recorder = useDeviceRecorder();
  const { data: devices = [], isLoading } = trpc.capture.listSources.useQuery(undefined, { refetchInterval: recorder.recording ? 5000 : 10_000 });
  const start = trpc.capture.startSession.useMutation();
  const discard = trpc.capture.discardSession.useMutation();
  const subscribePush = trpc.push.subscribe.useMutation();
  const refresh = () => utils.capture.listSources.invalidate();

  const begin = async (d: Device) => {
    const mode = picker === "passive" ? "continuous" : "session";
    setPicker(null);
    if (d.connection === "upload") { toast.message(`Record on your ${d.label}, then upload the file here.`); navigate("/create"); return; }
    try {
      const r = await start.mutateAsync({ sourceId: d.id, mode });
      if (d.connection === "device" && !(await recorder.start(r.sessionId, r.nextSegment))) {
        await discard.mutateAsync({ sessionId: r.sessionId }).catch(() => {}); // camera blocked: don't leave the device stuck "capturing"
        refresh();
        return;
      }
      toast.success(mode === "session" ? `Recording on ${d.label}. Tap Stop Capture when you're done.` : `POST is watching ${d.label}.`);
      refresh();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Couldn't start the capture."); }
  };

  const notify = async () => {
    try {
      const { key } = await utils.push.vapidPublicKey.fetch();
      await subscribePush.mutateAsync(await enablePush(key));
      toast.success("You'll get a notification when each edit is ready.");
    } catch { toast.error("Notifications are blocked for POST in this browser."); }
  };

  const list = (mode: "session" | "continuous") => devices.filter((d) => active(d, mode));
  const StartButton = ({ mode }: { mode: "guided" | "passive" }) => (
    <Button size="lg" className="w-full glow-violet" onClick={() => setPicker(mode)} disabled={start.isPending} data-testid={`start-${mode}-capture-btn`}>
      <Circle className="mr-2 h-4 w-4 fill-red-500 text-red-500" />{mode === "guided" ? "Start guided capture" : "Start passive capture"}
    </Button>
  );
  const Active = ({ mode }: { mode: "session" | "continuous" }) => (
    <div className="space-y-3" data-testid={`active-${mode}-captures`}>
      {recorder.error && <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-300" data-testid="live-camera-error">{recorder.error}</p>}
      {list(mode).map((s) => <SourceCard key={s.id} source={s} recorder={recorder} onChange={refresh} />)}
    </div>
  );

  return (
    <AppLayout>
      <div className="mx-auto max-w-3xl space-y-6 px-4 py-6" data-testid="capture-page">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-heading text-3xl font-bold">Capture</h1>
            <p className="mt-1 text-sm text-muted-foreground">Film with a plan, let POST watch a feed, or manage your cameras.</p>
          </div>
          {pushSupported() && typeof Notification !== "undefined" && Notification.permission !== "granted" && (
            <Button variant="outline" size="sm" onClick={notify} data-testid="capture-enable-push-btn"><Bell className="mr-1.5 h-4 w-4" />Notify me when edits are ready</Button>
          )}
        </div>
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1" role="tablist">
          {TABS.map((t) => (
            <button key={t.key} role="tab" onClick={() => setTab(t.key)} data-testid={`capture-tab-${t.key}`}
              className={`rounded-lg py-2 text-xs font-medium transition-colors sm:text-sm ${tab === t.key ? "bg-background text-foreground shadow" : "text-muted-foreground"}`}>
              {t.label}{t.key === "devices" && devices.length > 0 ? ` (${devices.length})` : ""}
            </button>
          ))}
        </div>

        {tab === "guided" && (
          <section className="space-y-6" data-testid="guided-section">
            <div className="space-y-3 rounded-2xl border border-primary/30 bg-primary/5 p-5">
              <p className="font-semibold">Record now</p>
              <p className="text-sm text-muted-foreground">Pick a camera, tap Stop when you're done. Your original saves to your phone first, then POST edits it.</p>
              <StartButton mode="guided" />
            </div>
            <Active mode="session" />
            <GuidedIdeas />
          </section>
        )}

        {tab === "passive" && (
          <section className="space-y-5" data-testid="passive-section">
            <ol className="grid gap-2 sm:grid-cols-4">
              {PASSIVE_STEPS.map((s) => (
                <li key={s.title} className="rounded-xl border border-border bg-card/60 p-3">
                  <s.icon className="mb-1.5 h-4 w-4 text-primary" />
                  <p className="text-xs font-semibold">{s.title}</p>
                  <p className="text-[11px] leading-snug text-muted-foreground">{s.body}</p>
                </li>
              ))}
            </ol>
            <StartButton mode="passive" />
            <Active mode="continuous" />
          </section>
        )}

        {tab === "devices" && (
          <section className="grid gap-5 lg:grid-cols-[minmax(0,380px)_1fr]" data-testid="devices-section">
            <AddSourceForm onAdded={refresh} />
            <div className="space-y-2" data-testid="devices-list">
              {isLoading && <div className="h-24 animate-pulse rounded-2xl bg-muted/40" />}
              {!isLoading && devices.length === 0 && (
                <div className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground" data-testid="devices-empty">
                  <Smartphone className="mx-auto mb-2 h-6 w-6" />No devices yet. Add a security camera, GoPro, smart glasses, this phone or any stream link.
                </div>
              )}
              {devices.map((d) => <DeviceRow key={d.id} device={d} onChange={refresh} />)}
            </div>
          </section>
        )}
      </div>
      <DevicePicker open={!!picker} mode={picker ?? "guided"} devices={devices} onPick={begin} onClose={() => setPicker(null)}
        onAddDevice={() => { setPicker(null); setTab("devices"); }} />
    </AppLayout>
  );
}
