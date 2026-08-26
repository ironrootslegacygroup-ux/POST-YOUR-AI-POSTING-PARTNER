/**
 * Connected Devices — External Camera & Hardware Ingestion Hub
 *
 * Features:
 * - RTSP/RTMP stream connection for IP cameras and security cameras
 * - Webhook endpoint registration for external device integrations
 * - API key management for third-party camera services
 * - Local device offloading: rendered media saves directly to mobile device
 */
import { useState } from "react";
import AppLayout from "@/components/AppLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { toast } from "sonner";
import {
  Wifi,
  Camera,
  Webhook,
  Key,
  Plus,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Copy,
  Download,
  Smartphone,
  Monitor,
  Radio,
  HardDrive,
} from "lucide-react";

interface DeviceEntry {
  id: string;
  type: "rtsp" | "webhook" | "api";
  name: string;
  url: string;
  status: "connected" | "pending" | "offline";
  addedAt: number;
}

export default function ConnectedDevices() {
  const [devices, setDevices] = useState<DeviceEntry[]>([]);
  const [newDeviceName, setNewDeviceName] = useState("");
  const [newDeviceUrl, setNewDeviceUrl] = useState("");
  const [newDeviceType, setNewDeviceType] = useState<"rtsp" | "webhook" | "api">("rtsp");
  const [showAddForm, setShowAddForm] = useState(false);

  // Webhook endpoint for this user (would be unique per user in production)
  const webhookEndpoint = `${window.location.origin}/api/devices/webhook/ingest`;

  const handleAddDevice = () => {
    if (!newDeviceName.trim() || !newDeviceUrl.trim()) {
      toast.error("Device name and URL are required");
      return;
    }

    const device: DeviceEntry = {
      id: `dev_${Date.now()}`,
      type: newDeviceType,
      name: newDeviceName.trim(),
      url: newDeviceUrl.trim(),
      status: "pending",
      addedAt: Date.now(),
    };

    setDevices((prev) => [...prev, device]);
    setNewDeviceName("");
    setNewDeviceUrl("");
    setShowAddForm(false);
    toast.success(`Device "${device.name}" added. Connection will be verified on first stream.`);
  };

  const handleRemoveDevice = (id: string) => {
    setDevices((prev) => prev.filter((d) => d.id !== id));
    toast.success("Device removed");
  };

  const handleCopyWebhook = async () => {
    try {
      await navigator.clipboard.writeText(webhookEndpoint);
      toast.success("Webhook URL copied to clipboard");
    } catch {
      toast.error("Could not copy — please copy manually");
    }
  };

  /**
   * Local Device Offloading: Download rendered media directly to the user's device.
   * This bypasses cloud storage entirely — the blob is created in-browser and saved locally.
   */
  const handleLocalDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success(`Saved to device: ${filename}`);
  };

  const typeIcons = {
    rtsp: <Radio className="w-4 h-4" />,
    webhook: <Webhook className="w-4 h-4" />,
    api: <Key className="w-4 h-4" />,
  };

  const typeLabels = {
    rtsp: "RTSP/RTMP Stream",
    webhook: "Webhook Endpoint",
    api: "API Integration",
  };

  return (
    <AppLayout>
      <div className="p-6 max-w-4xl mx-auto">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="font-heading text-2xl font-bold flex items-center gap-2">
              <HardDrive className="w-6 h-6 text-primary" />
              Connected Devices
            </h1>
            <p className="text-muted-foreground text-sm mt-1">
              Manage external cameras, webhooks, and API integrations for automated content ingestion
            </p>
          </div>
          <Button onClick={() => setShowAddForm(true)} className="glow-violet" size="sm">
            <Plus className="w-4 h-4 mr-2" />
            Add Device
          </Button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Left: Device List */}
          <div className="lg:col-span-2 space-y-4">
            {/* Add Device Form */}
            {showAddForm && (
              <Card className="bg-card border-primary/30">
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-heading">Add New Device</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid grid-cols-3 gap-2">
                    {(["rtsp", "webhook", "api"] as const).map((type) => (
                      <button
                        key={type}
                        onClick={() => setNewDeviceType(type)}
                        className={`flex items-center gap-2 p-2.5 rounded-lg border text-xs font-medium transition-all ${
                          newDeviceType === type
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border bg-muted/20 text-muted-foreground hover:border-primary/40"
                        }`}
                      >
                        {typeIcons[type]}
                        {type === "rtsp" ? "RTSP/RTMP" : type === "webhook" ? "Webhook" : "API Key"}
                      </button>
                    ))}
                  </div>
                  <Input
                    placeholder="Device name (e.g., Front Door Camera)"
                    value={newDeviceName}
                    onChange={(e) => setNewDeviceName(e.target.value)}
                    className="bg-input border-border text-sm"
                  />
                  <Input
                    placeholder={
                      newDeviceType === "rtsp"
                        ? "rtsp://192.168.1.100:554/stream"
                        : newDeviceType === "webhook"
                        ? "https://your-device.com/webhook-callback"
                        : "API key or endpoint URL"
                    }
                    value={newDeviceUrl}
                    onChange={(e) => setNewDeviceUrl(e.target.value)}
                    className="bg-input border-border text-sm"
                  />
                  <div className="flex gap-2">
                    <Button size="sm" onClick={handleAddDevice} className="glow-violet">
                      <Plus className="w-3.5 h-3.5 mr-1.5" />
                      Add Device
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setShowAddForm(false)}>
                      Cancel
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Device List */}
            {devices.length === 0 && !showAddForm ? (
              <Card className="bg-card border-border border-dashed">
                <CardContent className="p-8 text-center">
                  <Camera className="w-12 h-12 text-muted-foreground/20 mx-auto mb-3" />
                  <p className="text-sm text-muted-foreground mb-1">No devices connected yet</p>
                  <p className="text-xs text-muted-foreground/60">
                    Add RTSP cameras, webhook endpoints, or API integrations to automate content ingestion
                  </p>
                </CardContent>
              </Card>
            ) : (
              devices.map((device) => (
                <Card key={device.id} className="bg-card border-border">
                  <CardContent className="p-4">
                    <div className="flex items-center gap-3">
                      <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${
                        device.status === "connected" ? "bg-chart-2/10" :
                        device.status === "pending" ? "bg-chart-3/10" :
                        "bg-muted"
                      }`}>
                        {typeIcons[device.type]}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold truncate">{device.name}</p>
                        <p className="text-xs text-muted-foreground truncate">{device.url}</p>
                      </div>
                      <Badge className={`text-xs shrink-0 ${
                        device.status === "connected" ? "bg-chart-2/10 text-chart-2 border-chart-2/30" :
                        device.status === "pending" ? "bg-chart-3/10 text-chart-3 border-chart-3/30" :
                        "bg-muted text-muted-foreground border-border"
                      }`}>
                        {device.status === "connected" && <CheckCircle2 className="w-3 h-3 mr-1" />}
                        {device.status === "pending" && <AlertCircle className="w-3 h-3 mr-1" />}
                        {device.status}
                      </Badge>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive/60 hover:text-destructive shrink-0"
                        onClick={() => handleRemoveDevice(device.id)}
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>
                    <p className="text-xs text-muted-foreground/60 mt-2 pl-13">
                      {typeLabels[device.type]} · Added {new Date(device.addedAt).toLocaleDateString()}
                    </p>
                  </CardContent>
                </Card>
              ))
            )}
          </div>

          {/* Right: Info Panel */}
          <div className="space-y-4">
            {/* Webhook Endpoint */}
            <Card className="bg-card border-border">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-heading flex items-center gap-2">
                  <Webhook className="w-4 h-4 text-chart-2" />
                  Your Webhook Endpoint
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <p className="text-xs text-muted-foreground">
                  Point external devices to this URL to automatically ingest media into your Post pipeline.
                </p>
                <div className="flex gap-2">
                  <Input
                    readOnly
                    value={webhookEndpoint}
                    className="bg-muted border-border text-xs font-mono"
                  />
                  <Button size="sm" variant="outline" onClick={handleCopyWebhook} className="shrink-0">
                    <Copy className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </CardContent>
            </Card>

            {/* Local Device Offloading */}
            <Card className="bg-card border-border">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-heading flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-primary" />
                  Local Device Offloading
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <p className="text-xs text-muted-foreground">
                  All rendered videos and captions are saved directly to your device — bypassing cloud storage entirely.
                  No raw footage persists on our servers after processing.
                </p>
                <Separator />
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-xs">
                    <CheckCircle2 className="w-3.5 h-3.5 text-chart-2" />
                    <span>Videos download directly to device</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <CheckCircle2 className="w-3.5 h-3.5 text-chart-2" />
                    <span>Captions copy to clipboard (no cloud)</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <CheckCircle2 className="w-3.5 h-3.5 text-chart-2" />
                    <span>Raw footage purged after AI processing</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <CheckCircle2 className="w-3.5 h-3.5 text-chart-2" />
                    <span>Zero persistent storage on server</span>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Supported Protocols */}
            <Card className="bg-card border-border">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-heading flex items-center gap-2">
                  <Monitor className="w-4 h-4 text-chart-3" />
                  Supported Protocols
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">RTSP</span>
                    <Badge variant="outline" className="text-xs">IP Cameras, NVRs</Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="font-medium">RTMP</span>
                    <Badge variant="outline" className="text-xs">Streaming Encoders</Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="font-medium">WebRTC</span>
                    <Badge variant="outline" className="text-xs">Browser, Smart Glasses</Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="font-medium">HTTP/Webhook</span>
                    <Badge variant="outline" className="text-xs">IoT, Custom Devices</Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="font-medium">REST API</span>
                    <Badge variant="outline" className="text-xs">Third-Party Services</Badge>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </AppLayout>
  );
}
