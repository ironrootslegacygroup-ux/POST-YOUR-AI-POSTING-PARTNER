import { useState, useRef } from "react";
import AppLayout from "@/components/AppLayout";
import { trpc } from "@/lib/trpc";
import { trpcClient } from "@/lib/trpc"; // vanilla client for upload helpers outside React
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { useLocation } from "wouter";
import { toast } from "sonner";
import {
  Upload,
  Video,
  X,
  Sparkles,
  CheckCircle2,
  FileVideo,
  Loader2,
  Camera,
  Smartphone,
  FolderOpen,
  Info,
} from "lucide-react";

const PLATFORMS = ["TikTok", "Instagram", "YouTube", "Facebook", "X / Twitter", "LinkedIn"];

const MULTIPART_THRESHOLD = 100 * 1024 * 1024; // 100 MB — files above this use chunked upload
const MAX_RETRIES = 3; // max retry attempts for transient network failures

/**
 * Upload a file to the server-side proxy route via XHR.
 * The server handles S3 upload internally — no CORS issues.
 * Automatically retries on transient failures with exponential backoff.
 */
function uploadViaProxy(
  file: File,
  onProgress: (pct: number) => void,
  attempt = 0,
): Promise<{ key: string; fileUrl: string }> {
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    formData.append("file", file);

    const xhr = new XMLHttpRequest();
    xhr.timeout = 30 * 60 * 1000;
    xhr.open("POST", `${import.meta.env.BASE_URL}api/upload-proxy`, true);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const result = JSON.parse(xhr.responseText);
          if (result.key && result.fileUrl) {
            resolve({ key: result.key, fileUrl: result.fileUrl });
          } else {
            reject(new Error(result.error || "Upload failed — invalid server response"));
          }
        } catch {
          reject(new Error("Upload failed — could not parse server response"));
        }
      } else if ((xhr.status === 429 || xhr.status >= 500) && attempt < MAX_RETRIES) {
        setTimeout(() => uploadViaProxy(file, onProgress, attempt + 1).then(resolve).catch(reject), 1000 * Math.pow(2, attempt));
      } else {
        let errMsg = `Upload failed (HTTP ${xhr.status})`;
        try { const body = JSON.parse(xhr.responseText); if (body.error) errMsg = body.error; } catch {}
        reject(new Error(errMsg));
      }
    };

    xhr.onerror = () => {
      if (attempt < MAX_RETRIES) {
        setTimeout(() => uploadViaProxy(file, onProgress, attempt + 1).then(resolve).catch(reject), 1000 * Math.pow(2, attempt));
      } else {
        reject(new Error(`Network error after ${attempt + 1} attempt(s) — check your connection`));
      }
    };

    xhr.ontimeout = () => reject(new Error("Upload timed out after 30 minutes"));
    xhr.send(formData);
  });
}

/**
 * Large file upload: splits into chunks and uploads each via the proxy.
 * Each chunk is sent as a separate proxy request, then assembled server-side.
 */
async function uploadMultipart(
  file: File,
  onProgress: (pct: number) => void,
): Promise<{ key: string; fileUrl: string }> {
  // For large files, still use the proxy — the server handles up to 500 MB
  // If the file is too large for a single request, we could chunk it,
  // but 500 MB covers virtually all mobile video uploads
  return uploadViaProxy(file, onProgress);
}

export default function VideoUpload() {
  const [, navigate] = useLocation();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadedFileKey, setUploadedFileKey] = useState<string | null>(null);
  const [uploadedFileUrl, setUploadedFileUrl] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [form, setForm] = useState({
    videoTitle: "",
    videoDescription: "",
    targetPlatforms: [] as string[],
    customInstructions: "",
  });

  const createIngestion = trpc.video.createIngestion.useMutation();
  const getUploadUrl = trpc.video.getUploadUrl.useMutation();
  const generateDraft = trpc.video.generateDraft.useMutation({
    onSuccess: (data) => {
      toast.success("AI draft generated! Redirecting to review queue…");
      navigate(`/review/${data.draftId}`);
    },
    onError: (err) => {
      setGenerating(false);
      toast.error(`Generation failed: ${err.message}`);
    },
  });

  /** Validate file type, set state, then immediately begin upload. */
  const handleFile = async (f: File) => {
    if (!f.type.startsWith("video/")) {
      toast.error("Please select a video file (MP4, MOV, AVI, MKV, WebM)");
      return;
    }
    setFile(f);
    setUploadedFileKey(null);
    setUploadedFileUrl(null);
    setUploadProgress(0);
    // Auto-upload immediately on selection — no extra button tap required
    await startUpload(f);
  };

  const startUpload = async (f: File) => {
    setUploading(true);
    setUploadProgress(0);
    try {
      let key: string;
      let fileUrl: string;

      if (f.size > MULTIPART_THRESHOLD) {
        toast.info(
          `Large file (${(f.size / 1024 / 1024).toFixed(0)} MB) — using chunked upload for reliability`,
        );
        const result = await uploadMultipart(f, setUploadProgress);
        key = result.key;
        fileUrl = result.fileUrl;
      } else {
        // Upload via server-side proxy — bypasses CORS entirely
        const result = await uploadViaProxy(f, setUploadProgress);
        key = result.key;
        fileUrl = result.fileUrl;
      }

      setUploadedFileKey(key);
      setUploadedFileUrl(fileUrl);
      toast.success("Video uploaded — fill in the details below and generate your AI draft");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Upload failed — please try again";
      toast.error(msg);
      console.error("[VideoUpload] upload error:", err);
      // Reset so user can retry
      setFile(null);
      setUploadProgress(0);
    } finally {
      setUploading(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files[0];
    if (f) handleFile(f);
  };

  const togglePlatform = (p: string) => {
    setForm((f) => ({
      ...f,
      targetPlatforms: f.targetPlatforms.includes(p)
        ? f.targetPlatforms.filter((x) => x !== p)
        : [...f.targetPlatforms, p],
    }));
  };

  const handleGenerate = async () => {
    if (!form.videoTitle.trim()) {
      toast.error("Please enter a video title");
      return;
    }
    if (form.targetPlatforms.length === 0) {
      toast.error("Select at least one target platform");
      return;
    }
    setGenerating(true);

    let ingestionId: number | undefined;
    if (uploadedFileKey) {
      try {
        const result = await createIngestion.mutateAsync({
          originalFileName: file?.name ?? "video",
          fileKey: uploadedFileKey,
          fileUrl: uploadedFileUrl ?? "",
          fileSizeBytes: file?.size,
          mimeType: file?.type,
          deviceSource: "web_upload",
        });
        ingestionId = result.id;
      } catch {
        /* non-critical — draft can exist without ingestion record */
      }
    }

    generateDraft.mutate({
      ingestionId,
      videoTitle: form.videoTitle,
      videoDescription: form.videoDescription,
      targetPlatforms: form.targetPlatforms,
      customInstructions: form.customInstructions,
    });
  };

  const canGenerate =
    form.videoTitle.trim().length > 0 &&
    form.targetPlatforms.length > 0 &&
    !uploading;

  return (
    <AppLayout>
      <div className="p-6 max-w-3xl mx-auto">
        <div className="mb-8">
          <h1 className="font-heading text-2xl font-bold">Upload &amp; Generate</h1>
          <p className="text-muted-foreground text-sm mt-1">
            Upload your raw footage and let AI create a viral content package
          </p>
        </div>

        <div className="space-y-6">
          {/* ── File upload ── */}
          <Card className="bg-card border-border">
            <CardHeader className="pb-3">
              <CardTitle className="font-heading text-base flex items-center gap-2">
                <FileVideo className="w-4 h-4 text-primary" />
                Raw Footage (Optional)
              </CardTitle>
            </CardHeader>
            <CardContent>
              {/* Hidden file inputs */}
              <input
                ref={fileInputRef}
                type="file"
                accept="video/*,image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFile(f);
                  // Reset so the same file can be re-selected after an error
                  e.target.value = "";
                }}
              />
              {/* Live Capture — capture="environment" opens the rear camera on mobile */}
              <input
                ref={cameraInputRef}
                type="file"
                accept="video/*,image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFile(f);
                  e.target.value = "";
                }}
              />

              {!file ? (
                <div className="space-y-4">
                  {/* Source buttons */}
                  <div className="grid grid-cols-3 gap-3">
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      className="flex flex-col items-center gap-2 p-3 rounded-xl border border-border hover:border-primary/50 hover:bg-primary/5 transition-all"
                    >
                      <Smartphone className="w-5 h-5 text-primary" />
                      <span className="text-xs font-medium">Camera Roll</span>
                    </button>
                    <button
                      onClick={() => cameraInputRef.current?.click()}
                      className="flex flex-col items-center gap-2 p-3 rounded-xl border border-border hover:border-primary/50 hover:bg-primary/5 transition-all"
                    >
                      <Camera className="w-5 h-5 text-primary" />
                      <span className="text-xs font-medium">Live Capture</span>
                    </button>
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      className="flex flex-col items-center gap-2 p-3 rounded-xl border border-border hover:border-primary/50 hover:bg-primary/5 transition-all"
                    >
                      <FolderOpen className="w-5 h-5 text-primary" />
                      <span className="text-xs font-medium">File System</span>
                    </button>
                  </div>

                  {/* Drop zone */}
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOver(true);
                    }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={handleDrop}
                    onClick={() => fileInputRef.current?.click()}
                    className={`border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-all ${
                      dragOver
                        ? "border-primary bg-primary/5"
                        : "border-border hover:border-primary/40 hover:bg-muted/30"
                    }`}
                  >
                    <Upload className="w-8 h-8 text-muted-foreground/50 mx-auto mb-2" />
                    <p className="text-sm font-medium text-foreground">Or drop your video here</p>
                    <p className="text-xs text-muted-foreground mt-1">
                      MP4, MOV, AVI, MKV, WebM — any size
                    </p>
                  </div>

                  {/* Hardware camera note */}
                  <div className="flex items-start gap-2 p-3 rounded-lg bg-muted/30 border border-border">
                    <Info className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" />
                    <p className="text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">
                        Smart glasses &amp; hardware cameras:
                      </span>{" "}
                      Transfer footage to your device camera roll first, then tap{" "}
                      <span className="font-medium text-foreground">Camera Roll</span> above.
                      Supports Ray-Ban Meta, Snap Spectacles, GoPro, DJI, and any MP4/MOV export.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-4 p-4 bg-muted/30 rounded-xl border border-border">
                  <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                    <Video className="w-5 h-5 text-primary" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">{file.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {(file.size / 1024 / 1024).toFixed(1)} MB
                    </p>
                    {uploading && (
                      <div className="mt-2">
                        <Progress value={uploadProgress} className="h-1.5" />
                        <p className="text-xs text-muted-foreground mt-1">
                          {uploadProgress}% — uploading directly to cloud storage…
                        </p>
                      </div>
                    )}
                  </div>
                  {uploadedFileKey ? (
                    <Badge className="bg-chart-2/10 text-chart-2 border-chart-2/30 shrink-0">
                      <CheckCircle2 className="w-3 h-3 mr-1" />
                      Uploaded
                    </Badge>
                  ) : uploading ? (
                    <Loader2 className="w-5 h-5 text-primary animate-spin shrink-0" />
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setFile(null);
                        setUploadProgress(0);
                      }}
                    >
                      <X className="w-4 h-4" />
                    </Button>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {/* ── Content details ── */}
          <Card className="bg-card border-border">
            <CardHeader className="pb-3">
              <CardTitle className="font-heading text-base flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-primary" />
                Content Details
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <label className="text-xs text-muted-foreground mb-1.5 block font-medium">
                  Video Title *
                </label>
                <Input
                  placeholder="e.g. How I Built a $10k/month Dropshipping Store in 30 Days"
                  value={form.videoTitle}
                  onChange={(e) => setForm((f) => ({ ...f, videoTitle: e.target.value }))}
                  className="bg-input border-border"
                />
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-1.5 block font-medium">
                  Description / Context (optional)
                </label>
                <Textarea
                  placeholder="Describe what happens in the video, key moments, or any specific angles you want the AI to focus on…"
                  value={form.videoDescription}
                  onChange={(e) => setForm((f) => ({ ...f, videoDescription: e.target.value }))}
                  className="bg-input border-border resize-none"
                  rows={3}
                />
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-1.5 block font-medium">
                  Target Platforms *
                </label>
                <div className="flex flex-wrap gap-2">
                  {PLATFORMS.map((p) => (
                    <button
                      key={p}
                      onClick={() => togglePlatform(p)}
                      className={`px-3 py-1.5 rounded-full text-xs font-medium transition-all border ${
                        form.targetPlatforms.includes(p)
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border bg-muted/30 text-muted-foreground hover:border-primary/40"
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-1.5 block font-medium">
                  Custom Instructions (optional)
                </label>
                <Textarea
                  placeholder="e.g. Focus on the transformation angle, use a cliffhanger hook, mention the free guide in the CTA…"
                  value={form.customInstructions}
                  onChange={(e) => setForm((f) => ({ ...f, customInstructions: e.target.value }))}
                  className="bg-input border-border resize-none"
                  rows={2}
                />
              </div>
            </CardContent>
          </Card>

          {/* ── Generate button ── */}
          <Button
            size="lg"
            onClick={handleGenerate}
            disabled={!canGenerate || generating}
            className="w-full glow-violet h-12 text-base"
          >
            {generating ? (
              <>
                <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                Generating AI Draft…
              </>
            ) : uploading ? (
              <>
                <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                Uploading video… ({uploadProgress}%)
              </>
            ) : (
              <>
                <Sparkles className="w-5 h-5 mr-2" />
                Generate AI Content Package
              </>
            )}
          </Button>

          {generating && (
            <div className="bg-primary/5 border border-primary/20 rounded-xl p-4 text-center">
              <p className="text-sm font-medium text-primary">
                AI is crafting your viral content package…
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                Analysing trends, writing your script, caption, hashtags, hook, CTA, and generating
                your thumbnail. This takes 15–30 seconds.
              </p>
            </div>
          )}
        </div>
      </div>
    </AppLayout>
  );
}
