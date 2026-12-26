import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { Camera, Cctv, Glasses, Loader2, MonitorSmartphone, Plus, Radio, Smartphone, Video } from "lucide-react";

type Conn = "url" | "device" | "upload";
import { useState } from "react";
import { toast } from "sonner";

export const SOURCE_TYPES = [
  { key: "security", label: "Security camera", icon: Cctv, connections: ["url"] },
  { key: "ip_camera", label: "IP camera", icon: Camera, connections: ["url"] },
  { key: "gopro", label: "GoPro", icon: Video, connections: ["url", "upload"] },
  { key: "glasses", label: "Smart glasses", icon: Glasses, connections: ["url", "upload"] },
  { key: "livestream", label: "Stream URL", icon: Radio, connections: ["url"] },
  { key: "phone_camera", label: "Phone camera", icon: Smartphone, connections: ["device"] },
  { key: "webcam", label: "Camera Share (spare phone)", icon: MonitorSmartphone, connections: ["device"] },
] as const satisfies readonly { key: string; label: string; icon: unknown; connections: readonly Conn[] }[];

const CONN_INFO: Record<Conn, { label: string; hint: string }> = {
  url: { label: "Live stream link", hint: "RTSP · RTMP · HLS. POST pulls the feed while you record" },
  upload: { label: "Upload the file after", hint: "Record on the device, then upload it to POST" },
  device: { label: "This device's camera", hint: "Uses the camera on the phone or laptop running POST" },
};
type Key = (typeof SOURCE_TYPES)[number]["key"];

function Seg<T extends string>({ value, options, onChange, testId }: { value: T; options: { v: T; label: string; hint: string }[]; onChange: (v: T) => void; testId: string }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {options.map((o) => (
        <button key={o.v} type="button" onClick={() => onChange(o.v)} data-testid={`${testId}-${o.v}`}
          className={`rounded-xl border p-3 text-left transition-colors ${value === o.v ? "border-primary bg-primary/10" : "border-border hover:bg-muted/50"}`}>
          <p className="text-sm font-semibold">{o.label}</p>
          <p className="text-[11px] text-muted-foreground">{o.hint}</p>
        </button>
      ))}
    </div>
  );
}

/** Device connection area: connect any number of cameras and live sources. */
export function AddSourceForm({ onAdded }: { onAdded: () => void }) {
  const [type, setType] = useState<Key>("security");
  const preset = SOURCE_TYPES.find((t) => t.key === type)!;
  const [connection, setConnection] = useState<Conn>(preset.connections[0]);
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");
  const add = trpc.capture.addSource.useMutation({
    onSuccess: (r) => { toast.success(`Connected${r.info ? ` — ${r.info}` : ""}`); setLabel(""); setUrl(""); onAdded(); },
    onError: (e) => toast.error(e.message),
  });
  const pick = (k: Key) => { const p = SOURCE_TYPES.find((t) => t.key === k)!; setType(k); setConnection(p.connections[0]); };

  return (
    <div className="space-y-4 rounded-2xl border border-border bg-card p-5" data-testid="device-connect-area">
      <div>
        <p className="font-heading text-lg font-bold">Connect a device</p>
        <p className="text-xs text-muted-foreground">Add as many as you like. Pick which one to use when you start a Guided or Passive capture.</p>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {SOURCE_TYPES.map((s) => (
          <button key={s.key} type="button" onClick={() => pick(s.key)} data-testid={`live-source-type-${s.key}`}
            className={`flex flex-col items-start gap-1.5 rounded-xl border p-3 text-left text-xs transition-all ${type === s.key ? "border-primary bg-primary/10 text-primary" : "border-border hover:-translate-y-0.5 hover:bg-muted/50"}`}>
            <s.icon className="h-5 w-5" />{s.label}
          </button>
        ))}
      </div>
      {preset.connections.length > 1 && (
        <Seg value={connection} onChange={setConnection} testId="live-connection"
          options={(preset.connections as readonly Conn[]).map((c) => ({ v: c, ...CONN_INFO[c] }))} />
      )}
      {preset.connections.length === 1 && <p className="text-[11px] text-muted-foreground">{CONN_INFO[connection].hint}.</p>}
      <Input placeholder={`Name (e.g. ${type === "security" ? "Truck window cam" : type === "gopro" ? "Helmet GoPro" : "Front counter"})`} value={label} onChange={(e) => setLabel(e.target.value)} data-testid="live-source-label-input" />
      {connection === "url" && (
        <div className="space-y-1.5">
          <Input placeholder="rtsp://user:pass@your-public-ip:554/stream  ·  https://…/live.m3u8" value={url} onChange={(e) => setUrl(e.target.value)} data-testid="live-source-url-input" />
          <p className="text-[11px] text-muted-foreground">The camera must be reachable from the internet (public or port-forwarded). Home-Wi-Fi only? Use <b>Camera Share</b> on a spare phone pointed at the scene.</p>
        </div>
      )}
      <Button className="w-full glow-violet" disabled={add.isPending || !label.trim() || (connection === "url" && !url.trim())} data-testid="live-connect-btn"
        onClick={() => add.mutate({ label: label.trim(), sourceType: type, connection, streamUrl: connection === "url" ? url.trim() : undefined })}>
        {add.isPending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />{connection === "url" ? "Testing the stream…" : "Connecting…"}</> : <><Plus className="mr-2 h-4 w-4" />Connect</>}
      </Button>
    </div>
  );
}
