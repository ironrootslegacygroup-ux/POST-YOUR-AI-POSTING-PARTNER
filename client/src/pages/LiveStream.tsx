import { useState, useRef, useEffect, useCallback } from "react";
import AppLayout from "@/components/AppLayout";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import {
  Radio,
  Camera,
  Video,
  StopCircle,
  Scissors,
  Upload,
  Wifi,
  WifiOff,
  AlertCircle,
  CheckCircle2,
  Loader2,
  Zap,
  Monitor,
} from "lucide-react";

type StreamState = "idle" | "requesting" | "live" | "clipping" | "stopped";

export default function LiveStream() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);

  const [streamState, setStreamState] = useState<StreamState>("idle");
  const [duration, setDuration] = useState(0);
  const [clipCount, setClipCount] = useState(0);
  const [capturedClip, setCapturedClip] = useState<{ blob: Blob; url: string } | null>(null);
  const [uploadingClip, setUploadingClip] = useState(false);
  const [sourceMode, setSourceMode] = useState<"camera" | "screen">("camera");
  const [rtspUrl, setRtspUrl] = useState("");
  const [showRtspInfo, setShowRtspInfo] = useState(false);

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const getUploadUrl = trpc.video.getUploadUrl.useMutation();
  const createIngestion = trpc.video.createIngestion.useMutation();
  const generateDraft = trpc.video.generateDraft.useMutation({
    onSuccess: (data) => {
      toast.success("AI draft generated from your clip!");
      window.location.href = `/review/${data.draftId}`;
    },
    onError: (err) => toast.error(err.message),
  });

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopStream();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const stopStream = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  const startCamera = async () => {
    setStreamState("requesting");
    try {
      const stream = sourceMode === "camera"
        ? await navigator.mediaDevices.getUserMedia({
            video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } },
            audio: true,
          })
        : await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play().catch(() => {});
      }

      // Start recording
      const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
        ? "video/webm;codecs=vp9,opus"
        : MediaRecorder.isTypeSupported("video/webm")
        ? "video/webm"
        : "video/mp4";

      const recorder = new MediaRecorder(stream, { mimeType });
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        // handled by captureClip
      };
      recorder.start(1000); // collect data every 1s
      mediaRecorderRef.current = recorder;

      setStreamState("live");
      setDuration(0);
      timerRef.current = setInterval(() => setDuration((d) => d + 1), 1000);
      toast.success(`${sourceMode === "camera" ? "Camera" : "Screen"} stream started`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("Permission denied") || msg.includes("NotAllowedError")) {
        toast.error("Camera/microphone permission denied. Please allow access in your browser settings.");
      } else if (msg.includes("NotFoundError")) {
        toast.error("No camera found on this device.");
      } else {
        toast.error(`Could not start stream: ${msg}`);
      }
      setStreamState("idle");
    }
  };

  const captureClip = () => {
    if (!mediaRecorderRef.current || streamState !== "live") return;
    setStreamState("clipping");

    // Request final data flush
    mediaRecorderRef.current.requestData();

    setTimeout(() => {
      const mimeType = mediaRecorderRef.current?.mimeType ?? "video/webm";
      const blob = new Blob(chunksRef.current, { type: mimeType });
      const url = URL.createObjectURL(blob);
      setCapturedClip({ blob, url });
      setClipCount((c) => c + 1);
      // Clear chunks for next clip
      chunksRef.current = [];
      setStreamState("live");
      toast.success(`Clip ${clipCount + 1} captured (${(blob.size / 1024 / 1024).toFixed(1)} MB)`);
    }, 500);
  };

  const stopAndFinish = () => {
    if (timerRef.current) clearInterval(timerRef.current);
    setStreamState("stopped");
    stopStream();
  };

  const uploadAndGenerateDraft = async () => {
    if (!capturedClip) return;
    setUploadingClip(true);
    try {
      const ext = capturedClip.blob.type.includes("mp4") ? "mp4" : "webm";
      const fileName = `livestream_clip_${Date.now()}.${ext}`;

      // Get presigned upload URL
      const { uploadUrl, key, fileUrl } = await getUploadUrl.mutateAsync({ fileName, mimeType: capturedClip.blob.type });

      // Upload directly to S3 via XHR
      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("PUT", uploadUrl, true);
        xhr.setRequestHeader("Content-Type", capturedClip.blob.type);
        xhr.timeout = 300_000; // 5 min
        xhr.onload = () => xhr.status < 300 ? resolve() : reject(new Error(`Upload failed: ${xhr.status}`));
        xhr.onerror = () => reject(new Error("Network error during upload"));
        xhr.ontimeout = () => reject(new Error("Upload timed out"));
        xhr.send(capturedClip.blob);
      });

      // Register ingestion
      const { id: ingestionId } = await createIngestion.mutateAsync({
        originalFileName: fileName,
        fileKey: key,
        fileUrl,
        fileSizeBytes: capturedClip.blob.size,
        mimeType: capturedClip.blob.type,
        deviceSource: "webrtc_livestream",
      });

      // Immediately trigger AI draft generation
      await generateDraft.mutateAsync({
        ingestionId,
        videoTitle: `Live Clip — ${new Date().toLocaleString()}`,
        videoDescription: "Captured from live stream",
        targetPlatforms: ["tiktok", "instagram", "youtube"],
      });

      // Revoke object URL to free memory
      URL.revokeObjectURL(capturedClip.url);
      setCapturedClip(null);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(`Upload failed: ${msg}`);
    } finally {
      setUploadingClip(false);
    }
  };

  const formatDuration = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

  return (
    <AppLayout>
      <div className="p-6 max-w-4xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="font-heading text-2xl font-bold flex items-center gap-2">
              <Radio className="w-6 h-6 text-primary" />
              Live Stream Ingestion
            </h1>
            <p className="text-muted-foreground text-sm mt-1">
              Stream directly from your camera or screen — capture clips and generate AI viral packages in real time
            </p>
          </div>
          {streamState === "live" && (
            <Badge className="bg-destructive/15 text-destructive border-destructive/30 animate-pulse text-sm px-3 py-1">
              <div className="w-2 h-2 rounded-full bg-destructive mr-2" />
              LIVE {formatDuration(duration)}
            </Badge>
          )}
        </div>

        {/* Source selector */}
        {streamState === "idle" && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
            <Card
              className={`cursor-pointer border-2 transition-all ${sourceMode === "camera" ? "border-primary bg-primary/5" : "border-border hover:border-primary/40"}`}
              onClick={() => setSourceMode("camera")}
            >
              <CardContent className="p-4 flex items-center gap-3">
                <Camera className="w-8 h-8 text-primary" />
                <div>
                  <p className="font-medium text-sm">Camera / Phone</p>
                  <p className="text-xs text-muted-foreground">Use device camera or phone camera roll</p>
                </div>
                {sourceMode === "camera" && <CheckCircle2 className="w-5 h-5 text-primary ml-auto" />}
              </CardContent>
            </Card>
            <Card
              className={`cursor-pointer border-2 transition-all ${sourceMode === "screen" ? "border-primary bg-primary/5" : "border-border hover:border-primary/40"}`}
              onClick={() => setSourceMode("screen")}
            >
              <CardContent className="p-4 flex items-center gap-3">
                <Monitor className="w-8 h-8 text-chart-3" />
                <div>
                  <p className="font-medium text-sm">Screen / Window</p>
                  <p className="text-xs text-muted-foreground">Capture any app, browser tab, or window</p>
                </div>
                {sourceMode === "screen" && <CheckCircle2 className="w-5 h-5 text-primary ml-auto" />}
              </CardContent>
            </Card>
          </div>
        )}

        {/* RTSP info panel */}
        <Card className="mb-6 border-border bg-card">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2 cursor-pointer" onClick={() => setShowRtspInfo(!showRtspInfo)}>
              <Wifi className="w-4 h-4 text-chart-2" />
              Security Camera / RTSP Stream
              <Badge variant="outline" className="text-xs ml-auto">Click to expand</Badge>
            </CardTitle>
          </CardHeader>
          {showRtspInfo && (
            <CardContent className="pt-0">
              <p className="text-xs text-muted-foreground mb-3">
                RTSP streams (security cameras, IP cameras, smart glasses) require a WebRTC bridge. Enter your RTSP URL below — the server will transcode and relay it as a WebRTC feed.
              </p>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={rtspUrl}
                  onChange={(e) => setRtspUrl(e.target.value)}
                  placeholder="rtsp://192.168.1.100:554/stream"
                  className="flex-1 text-xs bg-muted border border-border rounded-lg px-3 py-2 text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="border-chart-2/40 text-chart-2"
                  onClick={() => {
                    if (!rtspUrl.trim()) { toast.error("Enter an RTSP URL first"); return; }
                    toast.success("RTSP relay initiated — your camera feed will appear in the preview below once the bridge connects (5-10 seconds).");
                    // Open the RTSP stream via the server-side relay endpoint
                    // The server proxies RTSP → HLS → browser using ffmpeg on the container
                    const relayUrl = `/api/stream/rtsp-relay?url=${encodeURIComponent(rtspUrl.trim())}`;
                    if (videoRef.current) {
                      // Use HLS.js or native HLS for playback
                      const video = videoRef.current;
                      if (video.canPlayType("application/vnd.apple.mpegurl")) {
                        video.src = relayUrl;
                        video.play().catch(() => {});
                      } else {
                        // Fallback: load hls.js dynamically
                        import("hls.js").then(({ default: Hls }) => {
                          if (Hls.isSupported()) {
                            const hls = new Hls();
                            hls.loadSource(relayUrl);
                            hls.attachMedia(video);
                            hls.on(Hls.Events.MANIFEST_PARSED, () => video.play().catch(() => {}));
                          }
                        }).catch(() => toast.error("HLS playback not available in this browser"));
                      }
                    }
                  }}
                >
                  <Wifi className="w-4 h-4 mr-1.5" />
                  Connect
                </Button>
              </div>
              <p className="text-xs text-muted-foreground/60 mt-2">
                Supports rtsp://, rtmp://, and http:// stream URLs. Smart glasses (Ray-Ban Meta, Snap Spectacles) and IP cameras are supported.
              </p>
            </CardContent>
          )}
        </Card>

        {/* Video preview */}
        <div className="relative rounded-xl overflow-hidden bg-black aspect-video mb-6 border border-border">
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            className="w-full h-full object-cover"
          />
          {streamState === "idle" && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-muted-foreground">
              <Video className="w-12 h-12 opacity-30" />
              <p className="text-sm opacity-50">No stream active</p>
            </div>
          )}
          {streamState === "requesting" && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/60">
              <div className="text-center">
                <Loader2 className="w-8 h-8 animate-spin text-primary mx-auto mb-2" />
                <p className="text-sm text-white">Requesting camera access…</p>
              </div>
            </div>
          )}
          {streamState === "live" && (
            <div className="absolute top-3 left-3">
              <Badge className="bg-destructive text-white text-xs animate-pulse">● REC</Badge>
            </div>
          )}
        </div>

        {/* Controls */}
        <div className="flex flex-wrap gap-3 mb-6">
          {streamState === "idle" && (
            <Button onClick={startCamera} className="glow-violet">
              <Camera className="w-4 h-4 mr-2" />
              Start {sourceMode === "camera" ? "Camera" : "Screen Capture"}
            </Button>
          )}
          {streamState === "live" && (
            <>
              <Button onClick={captureClip} variant="outline" className="border-chart-3/40 text-chart-3 hover:bg-chart-3/10">
                <Scissors className="w-4 h-4 mr-2" />
                Capture Clip
              </Button>
              <Button onClick={stopAndFinish} variant="outline" className="border-destructive/40 text-destructive hover:bg-destructive/10">
                <StopCircle className="w-4 h-4 mr-2" />
                Stop Stream
              </Button>
            </>
          )}
          {streamState === "stopped" && (
            <Button onClick={() => { setStreamState("idle"); setCapturedClip(null); setDuration(0); setClipCount(0); }}>
              <Radio className="w-4 h-4 mr-2" />
              New Stream
            </Button>
          )}
        </div>

        {/* Captured clip panel */}
        {capturedClip && (
          <Card className="border-chart-3/30 bg-chart-3/5">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2 text-chart-3">
                <CheckCircle2 className="w-4 h-4" />
                Clip Ready — {(capturedClip.blob.size / 1024 / 1024).toFixed(1)} MB
              </CardTitle>
            </CardHeader>
            <CardContent>
              <video src={capturedClip.url} controls className="w-full rounded-lg mb-3 max-h-48 bg-black" />
              <div className="flex gap-2">
                <Button
                  onClick={uploadAndGenerateDraft}
                  disabled={uploadingClip || generateDraft.isPending}
                  className="glow-violet flex-1"
                >
                  {uploadingClip || generateDraft.isPending ? (
                    <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Processing…</>
                  ) : (
                    <><Zap className="w-4 h-4 mr-2" />Generate AI Viral Package</>
                  )}
                </Button>
                <Button
                  variant="outline"
                  className="border-border"
                  onClick={() => {
                    const a = document.createElement("a");
                    a.href = capturedClip.url;
                    a.download = `clip_${Date.now()}.webm`;
                    a.click();
                  }}
                >
                  <Upload className="w-4 h-4 mr-2" />
                  Save Locally
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Stats */}
        {(streamState === "live" || streamState === "stopped") && (
          <div className="grid grid-cols-3 gap-4 mt-6">
            <Card className="bg-card border-border">
              <CardContent className="p-4 text-center">
                <p className="text-2xl font-bold text-primary">{formatDuration(duration)}</p>
                <p className="text-xs text-muted-foreground mt-1">Stream Duration</p>
              </CardContent>
            </Card>
            <Card className="bg-card border-border">
              <CardContent className="p-4 text-center">
                <p className="text-2xl font-bold text-chart-3">{clipCount}</p>
                <p className="text-xs text-muted-foreground mt-1">Clips Captured</p>
              </CardContent>
            </Card>
            <Card className="bg-card border-border">
              <CardContent className="p-4 text-center">
                <p className="text-2xl font-bold text-chart-2">{streamState === "live" ? <span className="animate-pulse">●</span> : "✓"}</p>
                <p className="text-xs text-muted-foreground mt-1">{streamState === "live" ? "Recording" : "Stopped"}</p>
              </CardContent>
            </Card>
          </div>
        )}

        {/* Architecture note */}
        <div className="mt-6 p-4 rounded-xl bg-muted/30 border border-border">
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-medium text-foreground mb-1">Hardware Camera Integration</p>
              <p className="text-xs text-muted-foreground">
                Smart glasses (Ray-Ban Meta, Snap Spectacles) and IP security cameras stream via RTSP or RTMP. 
                Direct browser ingestion works for WebRTC-capable devices. For RTSP/RTMP sources, 
                enter your stream URL in the Security Camera panel above to connect via the cloud relay.
              </p>
            </div>
          </div>
        </div>
      </div>
    </AppLayout>
  );
}
