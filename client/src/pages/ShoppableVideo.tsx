import { topLevelRedirect } from "@/lib/utils";
/**
 * Shoppable Video Generator
 *
 * Full pipeline:
 * 1. Product grid — click any product to select it as the active asset
 * 2. POST AI generates a viral caption block for the selected product
 * 3. Browser canvas engine renders the product image + animated hook captions
 * 4. MediaRecorder records the canvas as a WebM/MP4 video
 * 5. Download Video (.MP4) saves to device
 * 6. Copy Caption Block copies hook + body + CTA + hashtags to clipboard
 */
import { useEffect, useRef, useState, useCallback } from "react";
import AppLayout from "@/components/AppLayout";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { toast } from "sonner";
import {
  ShoppingBag,
  Plus,
  Link2,
  RefreshCw,
  Package,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  Loader2,
  Sparkles,
  Download,
  Copy,
  Play,
  Zap,
  Tag,
  ChevronRight,
  Check,
} from "lucide-react";
import { Link, useSearch } from "wouter";

// ── Types ──────────────────────────────────────────────────────────────────────
interface Product {
  id: number;
  title: string;
  description?: string | null;
  price?: string | null;
  imageUrl?: string | null;
  productUrl?: string | null;
}

interface CaptionBlock {
  hookHeadline: string;
  bodyText: string;
  callToAction: string;
  hashtags: string;
  hookArchetype: string;
  viralityScore: number;
  captionBlock: string;
}

interface SceneData {
  url: string;
  sceneType: string;
}

async function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load: ${url}`));
    img.src = url;
  });
}

// ── Canvas Video Engine ────────────────────────────────────────────────────────

/**
 * Renders a short-form video on a canvas element:
 * - Product image fills the background (cover fit)
 * - Animated viral hook text slides in from bottom
 * - Gradient overlay ensures text legibility
 * - Returns a MediaRecorder blob when done
 */
async function renderProductVideo(
  canvas: HTMLCanvasElement,
  scenes: SceneData[],
  caption: CaptionBlock,
  onProgress: (pct: number) => void,
  fallbackProduct?: Product
): Promise<Blob> {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");

  const W = canvas.width;
  const H = canvas.height;
  const FPS = 30;
  const SCENE_DUR = 3;
  const NUM_SCENES = Math.max(scenes.length, 1);
  const DURATION_S = NUM_SCENES * SCENE_DUR;
  const TOTAL_FRAMES = FPS * DURATION_S;

  // Load all scene images
  const imgs: (HTMLImageElement | null)[] = [];
  for (const s of scenes) {
    try { imgs.push(await loadImage(s.url)); } catch { imgs.push(null); }
  }
  if (imgs.every(i => !i) && fallbackProduct?.imageUrl) {
    try {
      const fallbackImg = await loadImage(fallbackProduct.imageUrl);
      (imgs as Array<HTMLImageElement | null>).push(fallbackImg);
    } catch { /* gradient */ }
  }

  // Collect frames via MediaRecorder
  const stream = canvas.captureStream(FPS);
  const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
    ? "video/webm;codecs=vp9"
    : MediaRecorder.isTypeSupported("video/webm")
    ? "video/webm"
    : "video/mp4";

  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 2_500_000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };

  const recordingDone = new Promise<Blob>((resolve) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
  });

  recorder.start();

  // Animation phases (in seconds):
  // 0-1s: product image fades in
  // 1-3s: hook headline slides up + pulses
  // 3-5s: body text fades in below hook
  // 5-7s: CTA appears with glow
  // 7-8s: fade to black with POST AI watermark

  const hookLines = wrapText(caption.hookHeadline, 28);
  const bodyLines = wrapText(caption.bodyText, 40);
  const ctaText = caption.callToAction.length > 60
    ? caption.callToAction.slice(0, 57) + "…"
    : caption.callToAction;

  // ── Dynamic Y-axis layout engine ──────────────────────────────────────────
  // Calculate exact pixel positions to prevent text collision.
  // Layout from bottom up: CTA → Body → Hook, with explicit padding between each.
  const BOTTOM_MARGIN = 40;        // px from canvas bottom
  const CTA_HEIGHT = 48;           // CTA button height
  const SECTION_GAP = 24;          // gap between text sections
  const HOOK_LINE_HEIGHT = 44;     // px per hook line (larger font)
  const BODY_LINE_HEIGHT = 26;     // px per body line (smaller font)

  const ctaY = H - BOTTOM_MARGIN - CTA_HEIGHT / 2;
  const bodyBlockHeight = bodyLines.length * BODY_LINE_HEIGHT;
  const bodyTopY = ctaY - CTA_HEIGHT / 2 - SECTION_GAP - bodyBlockHeight;
  const hookBlockHeight = hookLines.length * HOOK_LINE_HEIGHT;
  const hookTopY = bodyTopY - SECTION_GAP - hookBlockHeight;
  const HOOK_T = 1.0;
  const BODY_T = SCENE_DUR + 0.5;
  const CTA_T = Math.max(DURATION_S - SCENE_DUR, SCENE_DUR * 2);
  const FADE_T = DURATION_S - 1.5;

  for (let frame = 0; frame <= TOTAL_FRAMES; frame++) {
    const t = frame / FPS; // time in seconds
    const progress = frame / TOTAL_FRAMES;

    ctx.clearRect(0, 0, W, H);

    // ── Multi-scene background with Ken Burns + crossfade ────────────────
    const si = Math.min(Math.floor(t / SCENE_DUR), NUM_SCENES - 1);
    const sLocal = (t - si * SCENE_DUR) / SCENE_DUR;
    const ni = Math.min(si + 1, NUM_SCENES - 1);
    const xfZone = 0.15;
    const xfA = sLocal > (1 - xfZone) && si !== ni ? (sLocal - (1 - xfZone)) / xfZone : 0;
    const curImg = imgs[si];
    if (curImg) {
      const zoom = 1.0 + sLocal * 0.08;
      const panX = Math.sin(sLocal * Math.PI) * 15;
      const sc = Math.max(W / curImg.width, H / curImg.height) * zoom;
      ctx.globalAlpha = 1 - xfA;
      ctx.drawImage(curImg, (W - curImg.width * sc) / 2 + panX, (H - curImg.height * sc) / 2, curImg.width * sc, curImg.height * sc);
      ctx.globalAlpha = 1;
    }
    if (xfA > 0 && imgs[ni]) {
      const nI = imgs[ni]!;
      const sc2 = Math.max(W / nI.width, H / nI.height);
      ctx.globalAlpha = xfA;
      ctx.drawImage(nI, (W - nI.width * sc2) / 2, (H - nI.height * sc2) / 2, nI.width * sc2, nI.height * sc2);
      ctx.globalAlpha = 1;
    }
    if (!curImg && !(xfA > 0 && imgs[ni])) {
      const grad = ctx.createLinearGradient(0, 0, W, H);
      grad.addColorStop(0, "#1a0533");
      grad.addColorStop(0.5, "#2d1b69");
      grad.addColorStop(1, "#0d1b2a");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
    }

    // ── Bottom gradient overlay for text legibility ──────────────────────────
    const overlayGrad = ctx.createLinearGradient(0, H * 0.35, 0, H);
    overlayGrad.addColorStop(0, "rgba(0,0,0,0)");
    overlayGrad.addColorStop(0.4, "rgba(0,0,0,0.7)");
    overlayGrad.addColorStop(1, "rgba(0,0,0,0.92)");
    ctx.fillStyle = overlayGrad;
    ctx.fillRect(0, 0, W, H);

    // ── POST AI badge (top-left) ─────────────────────────────────────────────
    if (t > 0.3) {
      const badgeAlpha = Math.min(1, (t - 0.3) / 0.5);
      ctx.globalAlpha = badgeAlpha;
      drawBadge(ctx, 20, 20, "⚡ POST AI");
      ctx.globalAlpha = 1;
    }

    // ── Hook Headline (slides up from bottom, phase 1-3s) ───────────────────
    if (t > HOOK_T) {
      const hookProgress = Math.min(1, (t - HOOK_T) / 0.6);
      const eased = easeOutCubic(hookProgress);
      const slideY = hookTopY + hookBlockHeight / 2 + (1 - eased) * 60;
      const hookAlpha = eased;

      // Pulse effect after fully in
      const pulse = t > 1.8 ? 1 + 0.03 * Math.sin((t - 1.8) * 4) : 1;

      ctx.globalAlpha = hookAlpha;
      ctx.save();
      ctx.translate(W / 2, slideY);
      ctx.scale(pulse, pulse);
      drawTextBlock(ctx, hookLines, 0, 0, {
        fontSize: 32,
        fontWeight: "900",
        color: "#FFFFFF",
        shadowColor: "rgba(124,58,237,0.9)",
        shadowBlur: 20,
        lineHeight: HOOK_LINE_HEIGHT,
        align: "center",
        maxWidth: W - 48,
      });
      ctx.restore();
      ctx.globalAlpha = 1;
    }

    // ── Body Text (fades in, phase 3-5s) ────────────────────────────────────
    if (t > BODY_T) {
      const bodyProgress = Math.min(1, (t - BODY_T) / 0.8);
      const bodyAlpha = easeOutCubic(bodyProgress);
      ctx.globalAlpha = bodyAlpha;
      drawTextBlock(ctx, bodyLines, W / 2, bodyTopY + bodyBlockHeight / 2, {
        fontSize: 18,
        fontWeight: "500",
        color: "rgba(255,255,255,0.9)",
        shadowColor: "rgba(0,0,0,0.8)",
        shadowBlur: 8,
        lineHeight: BODY_LINE_HEIGHT,
        align: "center",
        maxWidth: W - 64,
      });
      ctx.globalAlpha = 1;
    }

    // ── CTA (appears with glow, phase 5-7s) ─────────────────────────────────
    if (t > CTA_T) {
      const ctaProgress = Math.min(1, (t - CTA_T) / 0.7);
      const ctaAlpha = easeOutCubic(ctaProgress);
      const ctaGlow = 8 + 6 * Math.sin(t * 3);
      ctx.globalAlpha = ctaAlpha;
      drawCTAButton(ctx, W / 2, ctaY, ctaText, ctaGlow);
      ctx.globalAlpha = 1;
    }

    // ── Fade to black (7-8s) ─────────────────────────────────────────────────
    if (t > FADE_T) {
      const fadeOut = Math.min(1, (t - FADE_T) / 1.5);
      ctx.fillStyle = `rgba(0,0,0,${fadeOut * 0.85})`;
      ctx.fillRect(0, 0, W, H);
      if (fadeOut > 0.3) {
        ctx.globalAlpha = (fadeOut - 0.3) / 0.7;
        drawTextBlock(ctx, ["Created with POST AI"], W / 2, H / 2, {
          fontSize: 20,
          fontWeight: "700",
          color: "#7C3AED",
          shadowColor: "rgba(124,58,237,0.5)",
          shadowBlur: 15,
          lineHeight: 28,
          align: "center",
          maxWidth: W - 64,
        });
        ctx.globalAlpha = 1;
      }
    }

    onProgress(Math.round(progress * 100));

    // Yield to browser to allow MediaRecorder to collect frame data
    await new Promise<void>((r) => setTimeout(r, 1000 / FPS));
  }

  recorder.stop();
  return recordingDone;
}

// ── Canvas Drawing Helpers ─────────────────────────────────────────────────────

function wrapText(text: string, maxCharsPerLine: number): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if ((current + " " + word).trim().length <= maxCharsPerLine) {
      current = (current + " " + word).trim();
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

interface TextStyle {
  fontSize: number;
  fontWeight: string;
  color: string;
  shadowColor: string;
  shadowBlur: number;
  lineHeight: number;
  align: CanvasTextAlign;
  maxWidth: number;
}

function drawTextBlock(
  ctx: CanvasRenderingContext2D,
  lines: string[],
  cx: number,
  cy: number,
  style: TextStyle
) {
  ctx.font = `${style.fontWeight} ${style.fontSize}px 'Inter', 'Helvetica Neue', sans-serif`;
  ctx.textAlign = style.align;
  ctx.textBaseline = "middle";
  ctx.shadowColor = style.shadowColor;
  ctx.shadowBlur = style.shadowBlur;
  ctx.fillStyle = style.color;

  const totalH = lines.length * style.lineHeight;
  const startY = cy - totalH / 2;

  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], cx, startY + i * style.lineHeight, style.maxWidth);
  }

  // Reset shadow
  ctx.shadowBlur = 0;
  ctx.shadowColor = "transparent";
}

function drawBadge(ctx: CanvasRenderingContext2D, x: number, y: number, text: string) {
  ctx.font = "bold 13px 'Inter', sans-serif";
  const metrics = ctx.measureText(text);
  const pw = metrics.width + 20;
  const ph = 28;
  const r = 14;

  // Badge background
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + pw - r, y);
  ctx.quadraticCurveTo(x + pw, y, x + pw, y + r);
  ctx.lineTo(x + pw, y + ph - r);
  ctx.quadraticCurveTo(x + pw, y + ph, x + pw - r, y + ph);
  ctx.lineTo(x + r, y + ph);
  ctx.quadraticCurveTo(x, y + ph, x, y + ph - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();

  const grad = ctx.createLinearGradient(x, y, x + pw, y);
  grad.addColorStop(0, "rgba(124,58,237,0.9)");
  grad.addColorStop(1, "rgba(6,182,212,0.9)");
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.fillStyle = "#FFFFFF";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + 10, y + ph / 2);
}

function drawCTAButton(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  text: string,
  glowRadius: number
) {
  ctx.font = "bold 16px 'Inter', sans-serif";
  const metrics = ctx.measureText(text);
  const pw = Math.min(metrics.width + 40, 340);
  const ph = 40;
  const x = cx - pw / 2;
  const y = cy - ph / 2;
  const r = 20;

  // Glow
  ctx.shadowColor = "rgba(124,58,237,0.8)";
  ctx.shadowBlur = glowRadius;

  // Button background
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + pw - r, y);
  ctx.quadraticCurveTo(x + pw, y, x + pw, y + r);
  ctx.lineTo(x + pw, y + ph - r);
  ctx.quadraticCurveTo(x + pw, y + ph, x + pw - r, y + ph);
  ctx.lineTo(x + r, y + ph);
  ctx.quadraticCurveTo(x, y + ph, x, y + ph - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();

  const grad = ctx.createLinearGradient(x, y, x + pw, y);
  grad.addColorStop(0, "#7C3AED");
  grad.addColorStop(1, "#06B6D4");
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.shadowBlur = 0;
  ctx.shadowColor = "transparent";

  ctx.fillStyle = "#FFFFFF";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, cx, cy, pw - 20);
}

// ── Main Component ─────────────────────────────────────────────────────────────

export default function ShoppableVideo() {
  const { data: subData } = trpc.subscription.getMyTier.useQuery();
  const isTopTier = !!subData?.features.ecommerce;

  const {
    data: shopifyConn,
    refetch: refetchShopify,
    isLoading: connLoading,
  } = trpc.shoppable.getShopifyConnection.useQuery(undefined, { enabled: isTopTier });

  const {
    data: products,
    refetch: refetchProducts,
    isLoading: productsLoading,
  } = trpc.shoppable.listProducts.useQuery(undefined, { enabled: isTopTier });

  // ── State ──────────────────────────────────────────────────────────────────
  const [connectOpen, setConnectOpen] = useState(false);
  const [shopDomain, setShopDomain] = useState("");
  const [domainError, setDomainError] = useState("");
  const [syncing, setSyncing] = useState(false);

  // Selected product for video generation
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);

  // Caption generation state
  const [caption, setCaption] = useState<CaptionBlock | null>(null);
  const [captionCopied, setCaptionCopied] = useState(false);

  // Video generation state
  const [videoState, setVideoState] = useState<"idle" | "generating" | "ready">("idle");
  const [videoProgress, setVideoProgress] = useState(0);
  const [videoBlob, setVideoBlob] = useState<Blob | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoPreviewRef = useRef<HTMLVideoElement>(null);

  // ── Mutations ──────────────────────────────────────────────────────────────
  const syncProducts = trpc.shoppable.syncProducts.useMutation({
    onSuccess: (data) => {
      toast.success(`Synced ${data.count} products from your Shopify store`);
      refetchProducts();
      refetchShopify();
      setSyncing(false);
    },
    onError: (err) => {
      toast.error(`Sync failed: ${err.message}`);
      setSyncing(false);
    },
  });

  const generateCaption = trpc.shoppable.generateShoppableCaption.useMutation({
    onError: (err) => toast.error(`Caption generation failed: ${err.message}`),
  });

  const generateProductVideoMut = trpc.video.generateProductVideo.useMutation({
    onError: (err) => toast.error(`AI scene generation failed: ${err.message}`),
  });

  const utils = trpc.useUtils();

  // AI-generated scenes state
  const [aiScenes, setAiScenes] = useState<SceneData[]>([]);
  const [mediaSource, setMediaSource] = useState<"product" | "upload">("product");
  const [createdDraftId, setCreatedDraftId] = useState<number | null>(null);
  const [, setLocation] = useLocation();
  const [uploadedMedia, setUploadedMedia] = useState<Array<{ url: string; mimeType: string; name: string }>>([]);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const getUploadUrlMut = trpc.video.getUploadUrl.useMutation();
  const handleMediaFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploadingMedia(true);
    try {
      const items: Array<{ url: string; mimeType: string; name: string }> = [];
      for (const file of Array.from(files).slice(0, 10)) {
        const mimeType = file.type || "application/octet-stream";
        const up: any = await getUploadUrlMut.mutateAsync({ fileName: file.name, mimeType });
        const put = await fetch(up.uploadUrl, { method: "PUT", headers: { "Content-Type": mimeType }, body: file });
        if (!put.ok) throw new Error("Upload failed for " + file.name);
        items.push({ url: up.fileUrl || up.url, mimeType, name: file.name });
      }
      setUploadedMedia((prev) => [...prev, ...items].slice(0, 10));
      toast.success(items.length + " file(s) uploaded");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploadingMedia(false);
      if (mediaInputRef.current) mediaInputRef.current.value = "";
    }
  };

  // ── OAuth redirect handler ─────────────────────────────────────────────────
  const search = useSearch();
  useEffect(() => {
    const params = new URLSearchParams(search);
    if (params.get("connected") === "1") {
      toast.success("Shopify store connected! Your product catalog is being synced.");
      refetchShopify();
      refetchProducts();
      window.history.replaceState({}, "", "/shoppable");
    } else if (params.get("error")) {
      const errorMap: Record<string, string> = {
        auth_required: "You must be signed in to connect a Shopify store.",
        invalid_signature: "Shopify returned an invalid response. Please try again.",
        invalid_state: "The OAuth session expired. Please try again.",
        invalid_shop: "Invalid shop domain. Use the format: yourstore.myshopify.com",
        token_exchange_failed: "Could not obtain access from Shopify. Please try again.",
        db_error: "A database error occurred. Please try again.",
      };
      const msg = errorMap[params.get("error")!] ?? "Shopify connection failed. Please try again.";
      toast.error(msg);
      window.history.replaceState({}, "", "/shoppable");
    }
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Handlers ───────────────────────────────────────────────────────────────
  const handleConnect = () => {
    const raw = shopDomain.trim().toLowerCase();
    const domain = raw.includes(".") ? raw : `${raw}.myshopify.com`;
    if (!/^[a-zA-Z0-9][a-zA-Z0-9\-]*\.myshopify\.com$/.test(domain)) {
      setDomainError("Use the format: yourstore.myshopify.com");
      return;
    }
    setDomainError("");
    topLevelRedirect(`${import.meta.env.BASE_URL}api/shopify/connect?shop=${encodeURIComponent(domain)}`);
  };

  const handleResync = () => {
    setSyncing(true);
    syncProducts.mutate({});
  };

  const handleSelectProduct = (product: Product) => {
    setSelectedProduct(product);
    setCaption(null);
    setVideoState("idle");
    setVideoBlob(null);
    setAiScenes([]);
    if (videoUrl) {
      URL.revokeObjectURL(videoUrl);
      setVideoUrl(null);
    }
    toast.success(`Selected: ${product.title}`);
  };

  const handleGenerateCaption = async () => {
    if (!selectedProduct) return;
    const result = await generateCaption.mutateAsync({
      productTitle: selectedProduct.title,
      productDescription: selectedProduct.description ?? undefined,
      productPrice: selectedProduct.price ?? undefined,
      productUrl: selectedProduct.productUrl ?? undefined,
    });
    setCaption(result);
  };

  const handleGenerateVideo = useCallback(async () => {
    if (!selectedProduct || !caption || !canvasRef.current) return;
    if (mediaSource === "upload" && uploadedMedia.length === 0) { toast.error("Upload at least one photo or video first"); return; }
    setCreatedDraftId(null);
    setVideoState("generating");
    setVideoProgress(0);
    if (videoUrl) {
      URL.revokeObjectURL(videoUrl);
      setVideoUrl(null);
    }
    setVideoBlob(null);

    try {
      // Step 1: Submit the job — returns immediately with a draftId.
      setVideoProgress(5);
      toast.info("Fal.ai rendering is disabled by default (5-15/edit). POST AI is preparing your 9:16 video — this can take 2-4 minutes…");

      const { draftId } = await generateProductVideoMut.mutateAsync({
        productTitle: selectedProduct.title,
        productImageUrl: selectedProduct.imageUrl ?? undefined,
        mediaSource,
        mediaUrls: mediaSource === "upload" ? uploadedMedia.map((m) => m.url) : selectedProduct.imageUrl ? [selectedProduct.imageUrl] : undefined,
        mediaMimeTypes: mediaSource === "upload" ? uploadedMedia.map((m) => m.mimeType) : undefined,
        productPrice: selectedProduct.price ?? undefined,
        productUrl: selectedProduct.productUrl ?? undefined,
        hookHeadline: caption.hookHeadline,
        bodyText: caption.bodyText,
        callToAction: caption.callToAction,
        hashtags: caption.hashtags,
      });

      setVideoProgress(15);

      // Step 2: Poll the draft until the background render completes.
      let renderedUrl: string | null = null;
      const deadline = Date.now() + 5 * 60 * 1000; // 5 min
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 4000));
        setCreatedDraftId(draftId ?? null);
      const draft = await utils.video.getDraft.fetch({ id: draftId });
        const rawMeta = draft?.generationMetadata as unknown;
        const meta = (typeof rawMeta === "string" ? JSON.parse(rawMeta) : rawMeta ?? {}) as { videoUrl?: string };
        if (draft?.status === "approved" && meta.videoUrl) {
          renderedUrl = meta.videoUrl;
          break;
        }
        if (draft?.status === "rejected") {
          throw new Error(draft.rejectionReason || "Video generation failed");
        }
        setVideoProgress((p) => Math.min(85, p + 4));
      }

      if (!renderedUrl) {
        throw new Error("Video is still rendering — check your Drafts in a moment.");
      }

      setVideoProgress(90);

      // The API returns a direct .mp4 URL — set it for playback
      setVideoUrl(renderedUrl);
      setVideoBlob(null); // No local blob — video is remote
      setVideoState("ready");
      if (videoPreviewRef.current) {
        videoPreviewRef.current.src = renderedUrl;
        videoPreviewRef.current.load();
      }
      setVideoProgress(100);
      toast.success("9:16 video generated! Ready to download.");
    } catch (err) {
      console.error("[VideoEngine]", err);
      const msg = err instanceof Error ? err.message : "Video generation failed.";
      toast.error(msg);
      setVideoState("idle");
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProduct, caption, videoUrl, aiScenes, mediaSource, uploadedMedia]);

  const handleDownloadVideo = () => {
    if (!videoUrl || !selectedProduct) return;
    const a = document.createElement("a");
    a.href = videoUrl;
    a.download = `post-ai-${selectedProduct.title.replace(/\s+/g, "-").toLowerCase().slice(0, 40)}.mp4`;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    toast.success("Video saved to your device!");
  };

  const handleCopyCaption = async () => {
    if (!caption) return;
    try {
      await navigator.clipboard.writeText(caption.captionBlock);
      setCaptionCopied(true);
      toast.success("Caption block copied to clipboard!");
      setTimeout(() => setCaptionCopied(false), 3000);
    } catch {
      toast.error("Could not copy — please copy manually from the text below.");
    }
  };

  // ── Upgrade gate ──────────────────────────────────────────────────────────
  if (!isTopTier) {
    return (
      <AppLayout>
        <div className="p-6 max-w-2xl mx-auto">
          <div className="text-center py-20">
            <div className="w-16 h-16 rounded-2xl bg-chart-3/10 flex items-center justify-center mx-auto mb-6">
              <ShoppingBag className="w-8 h-8 text-chart-3" />
            </div>
            <h2 className="font-heading text-2xl font-bold mb-3">Shoppable Video Generator</h2>
            <p className="text-muted-foreground mb-6 max-w-md mx-auto">
              Turn every product into a viral short-form video. Sync your Shopify catalog, select a product,
              and POST AI generates a downloadable MP4 with animated viral captions.
            </p>
            <Badge className="bg-chart-3/10 text-chart-3 border-chart-3/30 mb-6 px-4 py-1.5">
              Top Tier Feature
            </Badge>
            <br />
            <Link href="/pricing">
              <Button className="glow-violet">Upgrade to Top Tier</Button>
            </Link>
          </div>
        </div>
      </AppLayout>
    );
  }

  const productList = (products ?? []) as Product[];

  return (
    <AppLayout>
      {/* Hidden canvas for video rendering — 9:16 portrait for short-form */}
      <canvas
        ref={canvasRef}
        width={540}
        height={960}
        className="hidden"
        aria-hidden="true"
      />

      <div className="p-6 max-w-6xl mx-auto">
        {/* ── Header ── */}
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="font-heading text-2xl font-bold flex items-center gap-2">
              <Zap className="w-6 h-6 text-primary" />
              Shoppable Video Generator
            </h1>
            <p className="text-muted-foreground text-sm mt-1">
              Select a product → POST AI generates viral captions + downloadable MP4
            </p>
          </div>
          {shopifyConn && (
            <Button
              size="sm"
              variant="outline"
              onClick={handleResync}
              disabled={syncing || syncProducts.isPending}
            >
              {syncing || syncProducts.isPending ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              ) : (
                <RefreshCw className="w-4 h-4 mr-2" />
              )}
              Resync Catalog
            </Button>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
          {/* ── Left: Product Grid (3/5 width) ── */}
          <div className="lg:col-span-3 space-y-4">
            {/* Shopify Connection Card */}
            <Card className="bg-card border-border">
              <CardHeader className="pb-3">
                <CardTitle className="font-heading text-sm flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-primary" />
                  Shopify Connection
                </CardTitle>
              </CardHeader>
              <CardContent>
                {connLoading ? (
                  <div className="flex items-center gap-2 text-muted-foreground text-sm">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Checking connection…
                  </div>
                ) : shopifyConn ? (
                  <div className="flex items-center gap-3">
                    <div className="flex-1">
                      <p className="text-sm font-medium">{shopifyConn.shopDomain}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {shopifyConn.lastSyncedAt
                          ? `Last synced: ${new Date(shopifyConn.lastSyncedAt).toLocaleString()}`
                          : "Syncing now…"}
                      </p>
                    </div>
                    <Badge className="bg-chart-2/10 text-chart-2 border-chart-2/30 shrink-0">
                      <CheckCircle2 className="w-3 h-3 mr-1" />
                      Connected
                    </Badge>
                    <Button size="sm" variant="outline" onClick={() => setConnectOpen(true)} className="shrink-0 text-xs">
                      Switch Store
                    </Button>
                  </div>
                ) : (
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm font-medium">No Shopify store connected</p>
                      <p className="text-xs text-muted-foreground mt-0.5">Connect your store to sync your live product catalog</p>
                    </div>
                    <Button size="sm" onClick={() => setConnectOpen(true)} className="glow-violet shrink-0">
                      <Plus className="w-4 h-4 mr-2" />
                      Connect Shopify
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Product Catalog Grid */}
            <Card className="bg-card border-border">
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <CardTitle className="font-heading text-sm flex items-center gap-2">
                    <Package className="w-4 h-4 text-primary" />
                    Product Catalog
                    <Badge variant="secondary" className="text-xs ml-1">
                      {productList.length} products
                    </Badge>
                  </CardTitle>
                  {selectedProduct && (
                    <Badge className="bg-primary/10 text-primary border-primary/30 text-xs">
                      <Tag className="w-3 h-3 mr-1" />
                      {selectedProduct.title.slice(0, 20)}{selectedProduct.title.length > 20 ? "…" : ""}
                    </Badge>
                  )}
                </div>
              </CardHeader>
              <CardContent>
                {productsLoading ? (
                  <div className="flex items-center gap-2 text-muted-foreground text-sm py-6">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Loading products…
                  </div>
                ) : productList.length === 0 ? (
                  <div className="text-center py-10">
                    <ShoppingBag className="w-10 h-10 text-muted-foreground/20 mx-auto mb-3" />
                    <p className="text-sm text-muted-foreground">
                      {shopifyConn
                        ? "No products found. Try resyncing your catalog."
                        : "Connect your Shopify store to sync your product catalog."}
                    </p>
                    {shopifyConn && (
                      <Button size="sm" variant="outline" className="mt-3" onClick={handleResync} disabled={syncing}>
                        <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
                        Sync Now
                      </Button>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-[520px] overflow-y-auto pr-1">
                    {productList.map((product) => {
                      const isSelected = selectedProduct?.id === product.id;
                      return (
                        <button
                          key={product.id}
                          onClick={() => handleSelectProduct(product)}
                          className={`
                            relative flex flex-col rounded-xl border transition-all duration-200 overflow-hidden text-left
                            hover:border-primary/60 hover:shadow-lg hover:shadow-primary/10 hover:scale-[1.02]
                            active:scale-[0.98]
                            ${isSelected
                              ? "border-primary bg-primary/10 shadow-lg shadow-primary/20 ring-2 ring-primary/40"
                              : "border-border bg-muted/20 hover:bg-muted/40"
                            }
                          `}
                          title={`Select ${product.title} for video generation`}
                        >
                          {/* Product Image */}
                          <div className="aspect-square w-full bg-muted overflow-hidden">
                            {product.imageUrl ? (
                              <img
                                src={product.imageUrl}
                                alt={product.title}
                                className="w-full h-full object-cover"
                                loading="lazy"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center">
                                <Package className="w-8 h-8 text-muted-foreground/30" />
                              </div>
                            )}
                          </div>
                          {/* Product Info */}
                          <div className="p-2.5">
                            <p className="text-xs font-semibold leading-tight line-clamp-2 mb-1">
                              {product.title}
                            </p>
                            {product.price && (
                              <p className="text-xs text-primary font-bold">${product.price}</p>
                            )}
                          </div>
                          {/* Selected checkmark overlay */}
                          {isSelected && (
                            <div className="absolute top-2 right-2 w-6 h-6 rounded-full bg-primary flex items-center justify-center shadow-lg">
                              <Check className="w-3.5 h-3.5 text-white" />
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* ── Right: Video Generator Panel (2/5 width) ── */}
          <div className="lg:col-span-2 space-y-4">
            {/* Step indicator */}
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className={`w-5 h-5 rounded-full flex items-center justify-center text-xs font-bold ${selectedProduct ? "bg-primary text-white" : "bg-muted text-muted-foreground"}`}>1</span>
              <span className={selectedProduct ? "text-foreground font-medium" : ""}>Select Product</span>
              <ChevronRight className="w-3 h-3" />
              <span className={`w-5 h-5 rounded-full flex items-center justify-center text-xs font-bold ${caption ? "bg-primary text-white" : "bg-muted text-muted-foreground"}`}>2</span>
              <span className={caption ? "text-foreground font-medium" : ""}>Generate Caption</span>
              <ChevronRight className="w-3 h-3" />
              <span className={`w-5 h-5 rounded-full flex items-center justify-center text-xs font-bold ${videoState === "ready" ? "bg-primary text-white" : "bg-muted text-muted-foreground"}`}>3</span>
              <span className={videoState === "ready" ? "text-foreground font-medium" : ""}>Export</span>
            </div>

            {/* Selected Product Preview */}
            {selectedProduct ? (
              <Card className="bg-card border-primary/30">
                <CardContent className="p-4">
                  <div className="flex items-start gap-3">
                    {selectedProduct.imageUrl ? (
                      <img
                        src={selectedProduct.imageUrl}
                        alt={selectedProduct.title}
                        className="w-16 h-16 rounded-lg object-cover shrink-0"
                      />
                    ) : (
                      <div className="w-16 h-16 rounded-lg bg-muted flex items-center justify-center shrink-0">
                        <Package className="w-6 h-6 text-muted-foreground/50" />
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold leading-tight">{selectedProduct.title}</p>
                      {selectedProduct.price && (
                        <p className="text-xs text-primary font-bold mt-0.5">${selectedProduct.price}</p>
                      )}
                      <Badge variant="outline" className="mt-1.5 text-xs border-primary/40 text-primary">
                        <Check className="w-3 h-3 mr-1" />
                        Active Asset
                      </Badge>
                    </div>
                  </div>

                  <Separator className="my-3" />

                  {/* Step 2: Generate Caption */}
                  <Button
                    onClick={handleGenerateCaption}
                    disabled={generateCaption.isPending}
                    className="w-full glow-violet"
                    size="sm"
                  >
                    {generateCaption.isPending ? (
                      <>
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        POST AI is writing…
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4 mr-2" />
                        {caption ? "Regenerate Caption" : "Generate Viral Caption"}
                      </>
                    )}
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <Card className="bg-card border-border border-dashed">
                <CardContent className="p-6 text-center">
                  <Package className="w-10 h-10 text-muted-foreground/20 mx-auto mb-3" />
                  <p className="text-sm text-muted-foreground">Select a product from the catalog to begin</p>
                </CardContent>
              </Card>
            )}

            {/* Caption Block */}
            {caption && (
              <Card className="bg-card border-border">
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <CardTitle className="font-heading text-sm flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-primary" />
                      POST AI Caption
                    </CardTitle>
                    <div className="flex items-center gap-1.5">
                      <Badge variant="outline" className="text-xs border-chart-2/40 text-chart-2">
                        <Zap className="w-3 h-3 mr-1" />
                        {caption.viralityScore}/10
                      </Badge>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  {/* Hook archetype */}
                  <p className="text-xs text-muted-foreground italic">{caption.hookArchetype}</p>

                  {/* Hook Headline */}
                  <div className="bg-primary/5 border border-primary/20 rounded-lg p-3">
                    <p className="text-xs text-primary font-semibold mb-1 uppercase tracking-wide">Hook Headline</p>
                    <p className="text-sm font-bold leading-snug">{caption.hookHeadline}</p>
                  </div>

                  {/* Body */}
                  <div>
                    <p className="text-xs text-muted-foreground font-medium mb-1">Body</p>
                    <p className="text-xs leading-relaxed">{caption.bodyText}</p>
                  </div>

                  {/* CTA */}
                  <div>
                    <p className="text-xs text-muted-foreground font-medium mb-1">Call to Action</p>
                    <p className="text-xs text-primary leading-relaxed break-all">{caption.callToAction}</p>
                  </div>

                  {/* Hashtags */}
                  <div>
                    <p className="text-xs text-muted-foreground font-medium mb-1">Hashtags</p>
                    <p className="text-xs text-chart-2 leading-relaxed">{caption.hashtags}</p>
                  </div>

                  <Separator />

                  {/* Copy Caption Block */}
                  <Button
                    onClick={handleCopyCaption}
                    variant="outline"
                    size="sm"
                    className="w-full"
                  >
                    {captionCopied ? (
                      <>
                        <Check className="w-4 h-4 mr-2 text-chart-2" />
                        Copied!
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4 mr-2" />
                        Copy Full Caption Block
                      </>
                    )}
                  </Button>

                  <Separator />

                          <div className="space-y-2">
          <p className="text-sm font-medium">Video media</p>
          <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-2">
            <Button type="button" variant={mediaSource === "product" ? "default" : "outline"} onClick={() => setMediaSource("product")} className="whitespace-normal h-auto py-2 leading-tight">Product photos</Button>
            <Button type="button" variant={mediaSource === "upload" ? "default" : "outline"} onClick={() => setMediaSource("upload")} className="whitespace-normal h-auto py-2 leading-tight">Upload mine</Button>
          </div>
          {mediaSource === "upload" && (
            <div className="space-y-2">
              <input ref={mediaInputRef} type="file" accept="image/*,video/*" multiple className="hidden" onChange={(e) => handleMediaFiles(e.target.files)} />
              <Button type="button" variant="outline" className="w-full" disabled={uploadingMedia} onClick={() => mediaInputRef.current?.click()}>{uploadingMedia ? "Uploading..." : "Choose photos/videos"}</Button>
              {uploadedMedia.map((m, i) => (
                <div key={m.url + i} className="flex items-center justify-between gap-2 text-xs">
                  <span className="truncate">{m.name}</span>
                  <button type="button" className="shrink-0 underline" onClick={() => setUploadedMedia((prev) => prev.filter((_, j) => j !== i))}>Remove</button>
                </div>
              ))}
              <p className="text-xs text-muted-foreground">Photos play 3 seconds each. Videos are trimmed to 5 seconds each, up to 10 files.</p>
            </div>
          )}
        </div>
        {/* Step 3: Generate Video */}
                  <Button
                    onClick={handleGenerateVideo}
                    disabled={videoState === "generating" || uploadingMedia || (mediaSource === "upload" && uploadedMedia.length === 0)}
                    className="w-full glow-violet"
                    size="sm"
                  >
                    {videoState === "generating" ? (
                      <>
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        Rendering Video…
                      </>
                    ) : (
                      <>
                        <Play className="w-4 h-4 mr-2" />
                        {videoState === "ready" ? "Re-render Video" : "Create Shoppable Video"}
                      </>
                    )}
                  </Button>

                  {/* Progress bar */}
                  {videoState === "generating" && (
                    <div className="space-y-1.5">
                      <Progress value={videoProgress} className="h-1.5" />
                      <p className="text-xs text-muted-foreground text-center">
                        Rendering frame {videoProgress}% — POST AI is animating your captions…
                      </p>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {/* Video Preview + Download */}
            {videoState === "ready" && videoUrl && (
              <Card className="bg-card border-chart-2/30">
                <CardHeader className="pb-2">
                  <CardTitle className="font-heading text-sm flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-chart-2" />
                    Video Ready
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {/* Video preview */}
                  <div className="rounded-xl overflow-hidden bg-black aspect-[9/16] max-h-64 mx-auto w-auto">
                    <video
                      ref={videoPreviewRef}
                      src={videoUrl}
                      controls
                      loop
                      className="w-full h-full object-contain"
                      playsInline
                    />
                  </div>

                              <p className="text-sm text-muted-foreground">Next step: review it, then post from the Review Queue.</p>
            <Button className="w-full" size="lg" onClick={() => setLocation(createdDraftId ? "/review/" + createdDraftId : "/review")}>Review & Post</Button>
            {/* Download button */}
                  <Button
                    onClick={handleDownloadVideo}
                    className="w-full bg-chart-2 hover:bg-chart-2/90 text-white"
                    size="sm"
                  >
                    <Download className="w-4 h-4 mr-2" />
                    Download Video (.MP4)
                  </Button>

                  <p className="text-xs text-muted-foreground text-center">
                    {videoBlob ? `${(videoBlob.size / 1024 / 1024).toFixed(1)} MB · 9:16 portrait · 8 seconds` : ""}
                  </p>
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      </div>

      {/* ── Connect / Switch Store Dialog ── */}
      <Dialog open={connectOpen} onOpenChange={setConnectOpen}>
        <DialogContent className="bg-card border-border">
          <DialogHeader>
            <DialogTitle className="font-heading">Connect Shopify Store</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <label className="text-xs text-muted-foreground mb-1.5 block font-medium">Shop Domain</label>
              <Input
                data-testid="shopify-domain-input"
                placeholder="yourstore.myshopify.com"
                value={shopDomain}
                onChange={(e) => { setShopDomain(e.target.value); setDomainError(""); }}
                onKeyDown={(e) => e.key === "Enter" && handleConnect()}
                className="bg-input border-border"
              />
              {domainError && (
                <p className="text-xs text-destructive mt-1 flex items-center gap-1">
                  <AlertCircle className="w-3 h-3" />
                  {domainError}
                </p>
              )}
            </div>
            <div className="bg-muted/40 rounded-lg p-3 space-y-1.5">
              <p className="text-xs font-medium text-foreground">How it works</p>
              <p className="text-xs text-muted-foreground">
                Clicking "Connect Store" will redirect you to Shopify's official authorization screen.
                After you approve, your live product catalog will be automatically imported.
              </p>
              <p className="text-xs text-muted-foreground">
                Permissions requested: <span className="font-medium text-foreground">read_products</span> (read-only)
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConnectOpen(false)}>Cancel</Button>
            <Button data-testid="shopify-connect-submit" onClick={handleConnect} disabled={!shopDomain.trim()} className="glow-violet">
              <ExternalLink className="w-4 h-4 mr-2" />
              Connect Store via Shopify
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}
