import { useState, useRef, useCallback } from "react";
import { useLocation } from "wouter";
import AppLayout from "@/components/AppLayout";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { trpc, trpcClient } from "@/lib/trpc";
import { toast } from "sonner";
import { Images, Upload, X, Wand2, CheckCircle2, ArrowRight, Camera } from "lucide-react";


const PLATFORMS = ["tiktok", "instagram", "youtube", "facebook", "twitter", "linkedin"];
const STYLES = [
  { value: "product_showcase", label: "Product Showcase" },
  { value: "food_tour", label: "Food Tour" },
  { value: "lifestyle", label: "Lifestyle" },
  { value: "event_recap", label: "Event Recap" },
  { value: "tutorial", label: "Tutorial" },
];

interface UploadedImage {
  key: string;
  url: string;
  previewUrl: string;
  name: string;
}

export default function ImageStitch() {
  const [, navigate] = useLocation();
  const [images, setImages] = useState<UploadedImage[]>([]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>(["tiktok", "instagram"]);
  const [style, setStyle] = useState<"product_showcase" | "food_tour" | "lifestyle" | "event_recap" | "tutorial">("product_showcase");
  const [uploadProgress, setUploadProgress] = useState<Record<string, number>>({});
  const [isGenerating, setIsGenerating] = useState(false);
  const [generatedDraftId, setGeneratedDraftId] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const stitchMutation = trpc.video.imageStitch.useMutation({
    onSuccess: (data) => {
      setGeneratedDraftId(data.draftId);
      toast.success("Slideshow draft created! Redirecting to review...");
      setTimeout(() => navigate(`/review/${data.draftId}`), 1500);
    },
    onError: (err) => {
      toast.error(`Generation failed: ${err.message}`);
      setIsGenerating(false);
    },
  });

  const uploadImage = useCallback(async (file: File): Promise<UploadedImage | null> => {
    const fileId = `${file.name}-${Date.now()}`;
    setUploadProgress((p) => ({ ...p, [fileId]: 0 }));
    try {
      // Get presigned upload URL
      const { uploadUrl, key } = await trpcClient.video.getUploadUrl.mutate({
        fileName: file.name,
        mimeType: file.type,
      });
      // Upload via XHR for progress tracking
      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) {
            setUploadProgress((p) => ({ ...p, [fileId]: Math.round((e.loaded / e.total) * 100) }));
          }
        };
        xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload failed: ${xhr.status}`)));
        xhr.onerror = () => reject(new Error("Network error during upload"));
        xhr.open("PUT", uploadUrl);
        xhr.setRequestHeader("Content-Type", file.type);
        xhr.send(file);
      });
      const previewUrl = URL.createObjectURL(file);
      // Derive a public URL from the key using the storage proxy
      const publicUrl = `/manus-storage/${key.split("/").pop()}`;
      setUploadProgress((p) => ({ ...p, [fileId]: 100 }));
      return { key, url: publicUrl, previewUrl, name: file.name };
    } catch (err) {
      toast.error(`Failed to upload ${file.name}: ${err instanceof Error ? err.message : "Unknown error"}`);
      setUploadProgress((p) => { const next = { ...p }; delete next[fileId]; return next; });
      return null;
    }
  }, []);

  const handleFileSelect = useCallback(async (files: FileList | null) => {
    if (!files) return;
    const remaining = 8 - images.length;
    const toUpload = Array.from(files).slice(0, remaining);
    if (toUpload.length === 0) { toast.error("Maximum 8 images allowed"); return; }
    const results = await Promise.all(toUpload.map(uploadImage));
    const uploaded = results.filter((r): r is UploadedImage => r !== null);
    setImages((prev) => [...prev, ...uploaded]);
  }, [images.length, uploadImage]);

  const removeImage = (index: number) => {
    setImages((prev) => prev.filter((_, i) => i !== index));
  };

  const togglePlatform = (p: string) => {
    setSelectedPlatforms((prev) =>
      prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]
    );
  };

  const handleGenerate = async () => {
    if (images.length < 2) { toast.error("Select at least 2 images"); return; }
    if (!title.trim()) { toast.error("Enter a title for your video"); return; }
    if (selectedPlatforms.length === 0) { toast.error("Select at least one platform"); return; }
    setIsGenerating(true);
    stitchMutation.mutate({
      imageKeys: images.map((i) => i.key),
      imageUrls: images.map((i) => i.previewUrl),
      title: title.trim(),
      description: description.trim() || undefined,
      targetPlatforms: selectedPlatforms,
      style,
    });
  };

  const activeUploads = Object.keys(uploadProgress).filter((k) => uploadProgress[k] < 100);
  const canGenerate = images.length >= 2 && title.trim().length > 0 && selectedPlatforms.length > 0 && activeUploads.length === 0 && !isGenerating;

  return (
    <AppLayout>
      <div className="max-w-2xl mx-auto px-4 py-8">
        {/* Header */}
        <div className="mb-8">
          <div className="flex items-center gap-3 mb-2">
            <div className="w-10 h-10 rounded-xl bg-chart-3/20 flex items-center justify-center">
              <Images className="w-5 h-5 text-chart-3" />
            </div>
            <div>
              <h1 className="font-heading text-2xl font-bold text-foreground">Image to Video</h1>
              <p className="text-sm text-muted-foreground">Select 2-8 photos — AI assembles them into a viral slideshow</p>
            </div>
          </div>
        </div>

        {/* Image picker */}
        <Card className="mb-6 bg-card border-border">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm flex items-center gap-2">
              <Camera className="w-4 h-4 text-chart-3" />
              Select Photos ({images.length}/8)
            </CardTitle>
          </CardHeader>
          <CardContent>
            {/* Drop zone */}
            <div
              className="border-2 border-dashed border-border rounded-xl p-6 text-center cursor-pointer hover:border-chart-3/50 hover:bg-chart-3/5 transition-colors mb-4"
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); handleFileSelect(e.dataTransfer.files); }}
            >
              <Upload className="w-8 h-8 text-muted-foreground mx-auto mb-2" />
              <p className="text-sm text-foreground font-medium">Tap to open camera roll</p>
              <p className="text-xs text-muted-foreground mt-1">JPEG, PNG, HEIC — up to 8 photos</p>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => handleFileSelect(e.target.files)}
            />

            {/* Upload progress */}
            {activeUploads.length > 0 && (
              <div className="mb-4 space-y-2">
                {activeUploads.map((k) => (
                  <div key={k}>
                    <div className="flex justify-between text-xs text-muted-foreground mb-1">
                      <span>Uploading...</span>
                      <span>{uploadProgress[k]}%</span>
                    </div>
                    <Progress value={uploadProgress[k]} className="h-1.5" />
                  </div>
                ))}
              </div>
            )}

            {/* Image grid */}
            {images.length > 0 && (
              <div className="grid grid-cols-4 gap-2">
                {images.map((img, idx) => (
                  <div key={img.key} className="relative group aspect-square rounded-lg overflow-hidden bg-muted">
                    <img src={img.previewUrl} alt={img.name} className="w-full h-full object-cover" />
                    <div className="absolute inset-0 bg-black/0 group-hover:bg-black/40 transition-colors" />
                    <button
                      onClick={() => removeImage(idx)}
                      className="absolute top-1 right-1 w-5 h-5 rounded-full bg-destructive text-destructive-foreground flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      <X className="w-3 h-3" />
                    </button>
                    <span className="absolute bottom-1 left-1 text-[10px] font-bold text-white bg-black/60 rounded px-1">{idx + 1}</span>
                  </div>
                ))}
                {images.length < 8 && (
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="aspect-square rounded-lg border-2 border-dashed border-border flex items-center justify-center hover:border-chart-3/50 hover:bg-chart-3/5 transition-colors"
                  >
                    <Upload className="w-5 h-5 text-muted-foreground" />
                  </button>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Video details */}
        <Card className="mb-6 bg-card border-border">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm">Video Details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Title *</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. New menu items dropping this week!"
                className="w-full text-sm bg-muted border border-border rounded-lg px-3 py-2.5 text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Description (optional)</label>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Add context for the AI..."
                rows={2}
                className="w-full text-sm bg-muted border border-border rounded-lg px-3 py-2.5 text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary resize-none"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Style</label>
              <Select value={style} onValueChange={(v) => setStyle(v as typeof style)}>
                <SelectTrigger className="bg-muted border-border text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STYLES.map((s) => (
                    <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>

        {/* Platform selection */}
        <Card className="mb-6 bg-card border-border">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm">Target Platforms</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-2">
              {PLATFORMS.map((p) => (
                <button
                  key={p}
                  onClick={() => togglePlatform(p)}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                    selectedPlatforms.includes(p)
                      ? "bg-primary/20 text-primary border-primary/40"
                      : "bg-muted text-muted-foreground border-border hover:border-primary/30"
                  }`}
                >
                  {p.charAt(0).toUpperCase() + p.slice(1)}
                </button>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Generate button */}
        <Button
          className="w-full glow-violet h-12 text-base font-semibold"
          onClick={handleGenerate}
          disabled={!canGenerate}
        >
          {isGenerating ? (
            <>
              <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin mr-2" />
              AI is building your slideshow...
            </>
          ) : generatedDraftId ? (
            <>
              <CheckCircle2 className="w-5 h-5 mr-2" />
              Draft Created — View Now
              <ArrowRight className="w-4 h-4 ml-2" />
            </>
          ) : (
            <>
              <Wand2 className="w-5 h-5 mr-2" />
              Generate AI Slideshow Video
            </>
          )}
        </Button>

        {images.length < 2 && (
          <p className="text-xs text-muted-foreground text-center mt-3">Select at least 2 photos to generate</p>
        )}
      </div>
    </AppLayout>
  );
}
