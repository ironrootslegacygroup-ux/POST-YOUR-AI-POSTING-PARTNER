import { Loader2, Trash2, Upload, Wifi } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { trpc, type RouterOutputs } from "@/lib/trpc";
import { SOURCE_TYPES } from "@/components/live/AddSourceForm";

export type Device = RouterOutputs["capture"]["listSources"][number];
export const deviceType = (d: Device) => SOURCE_TYPES.find((t) => t.key === d.sourceType) ?? SOURCE_TYPES[0];
export const connLabel = (d: Device) => d.connection === "url" ? "Live stream link" : d.connection === "upload" ? "Upload after recording" : "This device's camera";
export const isBusy = (d: Device) => d.session?.status === "recording" || d.status === "monitoring";

/** One connected device in the Connected Devices list. */
export function DeviceRow({ device, onChange }: { device: Device; onChange: () => void }) {
  const t = deviceType(device);
  const test = trpc.capture.testSource.useMutation({
    onSuccess: (r) => (r.ok ? toast.success(`${device.label}: ${"info" in r && r.info ? r.info : "reachable"}`) : toast.error(`${device.label}: ${"error" in r ? r.error : "not reachable"}`)),
    onError: (e) => toast.error(e.message),
  });
  const remove = trpc.capture.removeSource.useMutation({ onSuccess: () => { toast.success(`${device.label} removed.`); onChange(); }, onError: (e) => toast.error(e.message) });
  const confirmRemove = () => { if (window.confirm(`Remove ${device.label}? You can connect it again any time.`)) remove.mutate({ id: device.id }); };
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border bg-card p-3" data-testid={`device-row-${device.id}`}>
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><t.icon className="h-4 w-4" /></div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold" data-testid={`device-row-${device.id}-label`}>{device.label}</p>
        <p className="text-[11px] text-muted-foreground">{t.label} · {connLabel(device)}</p>
        {device.status === "error" && device.lastError && <p className="text-[11px] text-amber-400">{device.lastError}</p>}
      </div>
      {isBusy(device) && <Badge className="border-red-500/30 bg-red-500/15 text-red-400">In use</Badge>}
      {device.connection === "upload" ? <Upload className="h-4 w-4 text-muted-foreground" /> : (
        <Button size="sm" variant="ghost" onClick={() => test.mutate({ id: device.id })} disabled={test.isPending} data-testid={`device-row-${device.id}-test`}>
          {test.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wifi className="h-4 w-4" />}
        </Button>
      )}
      <Button size="icon" variant="ghost" className="h-8 w-8" onClick={confirmRemove} disabled={isBusy(device) || remove.isPending} aria-label="Remove device" data-testid={`device-row-${device.id}-remove`}>
        <Trash2 className="h-4 w-4 text-destructive" />
      </Button>
    </div>
  );
}
