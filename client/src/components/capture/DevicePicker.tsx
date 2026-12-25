import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { connLabel, deviceType, isBusy, type Device } from "./DeviceRow";

/** "Which connected device should POST use?" — asked whenever a Guided or Passive capture starts. */
export function DevicePicker({ open, mode, devices, onPick, onClose, onAddDevice }: {
  open: boolean; mode: "guided" | "passive"; devices: Device[];
  onPick: (d: Device) => void; onClose: () => void; onAddDevice: () => void;
}) {
  // Passive capture needs a live feed; "upload after" devices only make sense for Guided.
  const usable = devices.filter((d) => mode === "guided" || d.connection !== "upload");
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md" data-testid={`device-picker-${mode}`}>
        <DialogHeader>
          <DialogTitle>Which device should POST use?</DialogTitle>
          <DialogDescription>{mode === "guided" ? "You'll tap Stop when you're done filming." : "POST watches this feed and logs the best moments automatically."}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          {usable.length === 0 && <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground" data-testid="device-picker-empty">No {mode === "passive" ? "live-feed " : ""}devices connected yet.</p>}
          {usable.map((d) => {
            const t = deviceType(d);
            const busy = isBusy(d);
            return (
              <button key={d.id} disabled={busy} onClick={() => onPick(d)} data-testid={`device-pick-${d.id}`}
                className="flex w-full items-center gap-3 rounded-xl border border-border p-3 text-left transition-all hover:-translate-y-0.5 hover:border-primary hover:bg-primary/5 disabled:cursor-not-allowed disabled:opacity-50">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary"><t.icon className="h-4 w-4" /></div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{d.label}</p>
                  <p className="text-[11px] text-muted-foreground">{t.label} · {busy ? "already capturing" : connLabel(d)}</p>
                </div>
              </button>
            );
          })}
          <Button variant="outline" className="w-full" onClick={onAddDevice} data-testid="device-picker-add"><Plus className="mr-1.5 h-4 w-4" />Connect a new device</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
