import { useCallback, useEffect, useRef, useState } from "react";
import AppLayout from "@/components/AppLayout";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { Upload, Sparkles, Loader2, Pencil, Send, Rocket, Bell, RefreshCw, AlertTriangle, ChevronDown, MessageSquareText } from "lucide-react";
import { enablePush, pushSupported } from "@/lib/push";
import { useApprovePublish } from "@/hooks/useApprovePublish";
import { startUpload, onUploadProgress, retryUpload, savePicks, loadPicks, clearPicks } from "@/lib/uploadManager";
import { PickedFiles } from "@/components/PickedFiles";
import { warmVideo } from "@/lib/saveToPhone";
import { useLocation, useSearch } from "wouter";
import { RejectButton } from "@/components/RejectFeedbackDialog";
import { HashtagText } from "@/components/HashtagText";

type Clip = {
  draftId: number;
  pairDraftId?: number | null;
  url: string;
  durationSec: number;
  trimStart: number;
  trimEnd: number;
  captionText: string;
  hookText?: string;
  caption?: string;
  hashtags?: string[];
  activeRatio: number;
  sceneDensity: number;
  score: number;
  breakdown: Record<string, number>;
};
type Stage = "upload" | "processing" | "approval" | "failed";
type Failure = { kind: "upload" | "processing" | "connection"; message: string; draftId: number | null; retryable?: boolean };

const API = (import.meta as unknown as { env: Record<string, string> }).env.REACT_APP_BACKEND_URL ?? "";

export default function ViralClip() {
  const [stage, setStage] = useState<Stage>("upload");
  const [files, setFiles] = useState<File[]>([]);
  const [clip, setClip] = useState<Clip | null>(null);
  const [progress, setProgress] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const [uploadPct, setUploadPct] = useState(0);
  const [context, setContext] = useState("");
  const [contextOpen, setContextOpen] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [jobQueued, setJobQueued] = useState(true);
  const [, navigate] = useLocation();
  const wantMore = /more=1/.test(useSearch());
  const { run: approvePublish, busy: publishing, needsTapUrl, tapSave, failureDialog } = useApprovePublish((o) => {
    if (o.action !== "failed") { setStage("upload"); setFiles([]); setClip(null); }
  });

  const utils = trpc.useUtils();
  const subscribePush = trpc.push.subscribe.useMutation();
  const retryFailed = trpc.editor.retryFailed.useMutation();

  const pollStatus = useCallback(async (draftId: number): Promise<Clip> => {
    let misses = 0;
    for (let i = 0; i < 1500; i++) {
      const s = await utils.editor.getStatus.fetch({ draftId }).catch(() => null);
      misses = s ? 0 : misses + 1;
      if (misses >= 6) throw Object.assign(new Error("We lost the connection to POST. Your video is still being edited — tap Retry to check again."), { connection: true, draftId });
      if (s?.status === "failed") throw Object.assign(new Error(s.error || "Something went wrong while editing your video."), { processing: true, draftId });
      if (s?.stageLabel) setProgress(s.stageLabel);
      if (s?.ready && s.clip) return s.clip as Clip;
      await new Promise((r) => setTimeout(r, 5000));
    }
    throw new Error("STILL_WORKING");
  }, [utils]);

  const enableAlerts = async () => {
    try {
      const { key } = await utils.push.vapidPublicKey.fetch();
      const sub = await enablePush(key);
      await subscribePush.mutateAsync(sub);
      toast.success("Ready-alerts on — we'll ping your phone the moment a clip is done.");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Couldn't enable notifications"); }
  };

  // Picking only collects files (kept on the device); the upload starts on Start edit.
  useEffect(() => { loadPicks().then((p) => { if (p.length) setFiles((cur) => (cur.length ? cur : p)); }); }, []);
  const setPicks = (next: File[]) => { setFiles(next); if (next.length) void savePicks(next); else void clearPicks(); };
  const addPicks = (picked: File[]) => {
    const key = (f: File) => `${f.name}|${f.size}|${f.lastModified}`;
    const seen = new Set(files.map(key));
    setPicks([...files, ...picked.filter((f) => !seen.has(key(f)))].slice(0, 20));
  };

  const onSelect = useCallback(async (picked: File[]) => {
    if (picked.length === 0) return;
    setFiles(picked);
    setStage("processing"); setJobQueued(false); setUploadPct(0);
    if (pushSupported() && Notification.permission === "default") {
      utils.push.vapidPublicKey.fetch().then(({ key }) => enablePush(key)).then((sub) => subscribePush.mutateAsync(sub)).catch(() => {});
    }
    let draftId: number | null = null;
    try {
      draftId = await startUpload(picked, context);
      void clearPicks();
      await waitForEdit(draftId);
    } catch (e) {
      showFailure(e, draftId ? "processing" : "upload", draftId);
    }
  }, [pollStatus, context]); // eslint-disable-line react-hooks/exhaustive-deps

  const showFailure = (e: unknown, kind: Failure["kind"], draftId: number | null) => {
    const err = e as Error & { processing?: boolean; draftId?: number; upload?: boolean; connection?: boolean; retryable?: boolean };
    if (err.message === "STILL_WORKING") Object.assign(err, { connection: true, message: "This one is taking longer than usual. We'll notify you when it's ready — or tap Retry to check now." });
    setFailure({ kind: err.upload ? "upload" : err.connection ? "connection" : err.processing ? "processing" : kind, message: err.message || "Something went wrong.", draftId: err.draftId ?? draftId, retryable: !!err.retryable });
    setStage("failed");
  };

  // Upload (with progress) -> server edit -> approval. Upload failure/stall rejects with a Retry-able error.
  const waitForEdit = async (draftId: number) => {
    setFailure(null); setStage("processing");
    const uploaded = new Promise<void>((resolve, reject) => {
      const off = onUploadProgress((p) => {
        if (p.draftId !== draftId) return;
        setUploadPct(Math.round((p.sent / Math.max(1, p.total)) * 100));
        if (p.done) { setJobQueued(true); off(); resolve(); }
        if (p.failed) { off(); reject(Object.assign(new Error(p.failed), { upload: true, draftId })); }
      });
    });
    await uploaded;
    setProgress("POST is finding the strongest moments, cutting, adding music, text and a CTA…");
    const c = await pollStatus(draftId);
    warmVideo(c.url);
    setClip(c);
    setStage("approval");
  };

  const onRetry = async () => {
    if (!failure?.draftId) {
      if (failure?.retryable && files.length) { setFailure(null); void onSelect(files); return; }
      setStage("upload"); setFailure(null); return;
    }
    const id = failure.draftId;
    try {
      if (failure.kind === "upload") {
        setJobQueued(false);
        const resumed = retryUpload(id);
        const run = waitForEdit(id);
        if (!(await resumed)) throw Object.assign(new Error("This upload can't be resumed on this device. Please select your video again."), { upload: true, draftId: null });
        await run;
      } else if (failure.kind === "connection") {
        setFailure(null); setJobQueued(true); setStage("processing");
        const c = await pollStatus(id);
        setClip(c); setStage("approval");
      } else {
        const { draftId } = await retryFailed.mutateAsync({ draftId: id });
        setJobQueued(true); setStage("processing"); setFailure(null);
        setProgress("Trying your edit again…");
        const c = await pollStatus(draftId);
        setClip(c); setStage("approval");
      }
    } catch (e) { showFailure(e, failure.kind, id); }
  };

  // Reject: silent re-edit with the user's feedback, back to pending review.
  const onRejectQueued = async () => {
    if (!clip) return;
    setStage("processing"); setJobQueued(true); setProgress("Re-editing based on your feedback…");
    try {
      const c = await pollStatus(clip.draftId);
      setClip(c); setStage("approval");
    } catch (e) { showFailure(e, "processing", clip.draftId); }
  };


  return (
    <AppLayout>
      <div className="max-w-2xl mx-auto py-8 px-4" data-testid="viral-clip-page">
        {/* UPLOAD */}
        {stage === "upload" && (
          <div className="text-center space-y-6">
            <h1 className="text-3xl font-bold">Generate Viral Clip</h1>
            <p className="text-muted-foreground">Select photos and/or videos to combine into one edited 9:16 clip.</p>
            {wantMore && (
              <div className="rounded-xl border border-primary/40 bg-primary/5 p-4 text-sm text-left" data-testid="more-footage-tip">
                <b>Fresh start, better odds.</b> Add a few more photos or video clips — different angles, close-ups, reactions — and POST will mix them into a stronger edit.
              </div>
            )}
            {needsTapUrl && (
              <Button onClick={tapSave} className="w-full" variant="secondary" data-testid="save-to-photos-btn">Save last video to Photos</Button>
            )}
            <div className="text-left" data-testid="context-field">
              <button type="button" onClick={() => setContextOpen((o) => !o)} data-testid="add-context-toggle"
                className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-primary transition-colors">
                <MessageSquareText className="w-4 h-4" />
                {context.trim() && !contextOpen ? "Context added — edit" : "Add context (optional)"}
                <ChevronDown className={`w-3.5 h-3.5 transition-transform ${contextOpen ? "rotate-180" : ""}`} />
              </button>
              {contextOpen && (
                <div className="mt-2 space-y-1.5 animate-in fade-in slide-in-from-top-1">
                  <textarea value={context} onChange={(e) => setContext(e.target.value.slice(0, 600))} rows={3} data-testid="context-input"
                    placeholder="e.g. challenge video, challenger lost but had the best attempt yet — or — camping trip, split into 4 parts"
                    className="w-full rounded-xl bg-muted border border-border p-3 text-sm resize-none focus:outline-none focus:border-primary" />
                  <p className="text-[11px] text-muted-foreground">POST uses this to pick and order the moments. Say “split into N parts” for a series. Leave it empty and POST works it out.</p>
                </div>
              )}
            </div>
            <input ref={fileRef} type="file" accept="video/*,image/*" multiple className="hidden"
              data-testid="file-input"
              onChange={(e) => { addPicks(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
            {files.length > 0 ? (
              <PickedFiles files={files} onRemove={(i) => setPicks(files.filter((_, j) => j !== i))} onAdd={() => fileRef.current?.click()} onStart={() => onSelect(files)} />
            ) : (
            <div onClick={() => fileRef.current?.click()}
              className="border-2 border-dashed border-border rounded-2xl p-12 cursor-pointer hover:border-primary transition-colors"
              data-testid="dropzone">
              <Upload className="w-10 h-10 mx-auto mb-3 text-muted-foreground" />
              <p className="font-medium">Tap to select photos / videos</p>
              <p className="text-xs text-muted-foreground mt-1">Pick as many as you like, in as many goes as you need — up to 20 minutes each. Then tap Start edit.</p>
            </div>
            )}
            {pushSupported() && (
              <button onClick={enableAlerts} className="text-xs text-muted-foreground hover:text-primary inline-flex items-center gap-1.5 mx-auto" data-testid="enable-alerts-btn">
                <Bell className="w-3.5 h-3.5" /> Alert my phone when a clip is ready
              </button>
            )}
          </div>
        )}

        {/* PROCESSING — confirmation; work continues in the background */}
        {stage === "processing" && (
          <div className="text-center py-16 space-y-5" data-testid="processing">
            <Loader2 className="w-12 h-12 mx-auto animate-spin text-primary" />
            <div className="space-y-2">
              <h2 className="text-xl font-bold">{jobQueued ? "POST is editing your video" : `Sending to POST… ${uploadPct}%`}</h2>
              {!jobQueued && (
                <div className="h-2 max-w-sm mx-auto rounded-full bg-muted overflow-hidden">
                  <div className="h-full bg-primary transition-[width] duration-300" style={{ width: `${uploadPct}%` }} data-testid="upload-progress-bar" />
                </div>
              )}
              <p className="text-sm text-muted-foreground max-w-sm mx-auto" data-testid="background-note">
                {jobQueued
                  ? <>You can close POST or lock your phone now — it keeps going, and we'll notify you: <b>“Your POST is ready for review.”</b></>
                  : <>Keep POST open and your screen on until this reaches 100%. Phones pause uploads when you leave — after that, you can close POST.</>}
              </p>
            </div>
            {jobQueued && <p className="text-xs text-muted-foreground">{progress}</p>}
            {jobQueued && (
              <Button variant="outline" onClick={() => { setStage("upload"); setFiles([]); }} data-testid="leave-processing-btn">
                Done for now — notify me
              </Button>
            )}
          </div>
        )}

        {/* FAILED — plain language + Retry. Never a blank screen or endless spinner. */}
        {stage === "failed" && failure && (
          <div className="text-center py-16 space-y-5" data-testid="failure-panel">
            <AlertTriangle className="w-12 h-12 mx-auto text-destructive" />
            <div className="space-y-2">
              <h2 className="text-xl font-bold" data-testid="failure-title">{failure.retryable ? "POST didn't answer — try again" : failure.kind === "upload" && !failure.draftId ? "This video can't be used right now" : failure.kind === "upload" ? "Your upload didn't finish" : failure.kind === "connection" ? "Still working on it" : "We couldn't finish your video"}</h2>
              <p className="text-sm text-muted-foreground max-w-sm mx-auto" data-testid="failure-message">{failure.message}</p>
              {failure.kind === "processing" && <p className="text-xs text-muted-foreground">It won't show in your Review Queue as ready until it's fixed.</p>}
            </div>
            <div className="flex justify-center gap-2">
              {(failure.retryable || !(failure.kind === "upload" && !failure.draftId)) && (
                <Button onClick={onRetry} disabled={retryFailed.isPending} className="glow-violet" data-testid="failure-retry-btn">
                  {retryFailed.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <><RefreshCw className="w-4 h-4 mr-1.5" />Retry</>}
                </Button>
              )}
              <Button variant={failure.kind === "upload" && !failure.draftId && !failure.retryable ? "default" : "outline"} onClick={() => { setStage("upload"); setFailure(null); setPicks([]); }} data-testid="failure-start-over-btn">Choose another video</Button>
            </div>
          </div>
        )}

        {/* APPROVAL — video-first */}
        {stage === "approval" && clip && (
          <div className="space-y-5" data-testid="approval-screen">
            {/* Video plays first, full-bleed (already optimized by the edit — the score lives only in Edit) */}
            <div className="relative mx-auto w-full max-w-sm">
              <video src={clip.url} controls controlsList="nodownload" autoPlay muted playsInline className="w-full rounded-2xl bg-black aspect-[9/16] max-h-[68vh]" data-testid="clip-video" />
            </div>

            {clip.pairDraftId && (
              <p className="text-xs text-center text-muted-foreground" data-testid="pair-note">
                This is your <b className="text-foreground">TikTok version</b>. The calmer <button className="text-primary underline" onClick={() => navigate(`/review/${clip.pairDraftId}`)} data-testid="open-reels-version-btn">Reels + Facebook version</button> is ready too — approve one or both.
              </p>
            )}
            {/* Caption + CTA appear underneath, after watching */}
            <div className="space-y-2 px-1">
              {clip.hookText && <p className="text-sm" data-testid="clip-hook"><span className="text-primary font-semibold">Hook:</span> {clip.hookText}</p>}
              {clip.captionText && <p className="text-xs text-muted-foreground" data-testid="clip-script"><span className="text-primary font-semibold">On-screen:</span> {clip.captionText}</p>}
              {clip.caption && <p className="text-sm text-foreground" data-testid="clip-caption">{clip.caption}</p>}
              {clip.hashtags && clip.hashtags.length > 0 && (
                <HashtagText value={clip.hashtags} caption={clip.caption} testId="clip-hashtags" />
              )}
            </div>

            {/* Then the three actions — sticky bottom bar on mobile so they're always tappable */}
            <div className="sticky bottom-0 -mx-4 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] bg-background/95 backdrop-blur border-t border-border grid grid-cols-3 gap-3 md:static md:mx-0 md:px-0 md:py-0 md:pb-0 md:bg-transparent md:backdrop-blur-0 md:border-0">
              <Button onClick={() => approvePublish(clip.draftId, clip.url)} disabled={publishing} className="glow-violet" data-testid="post-now-btn">
                {publishing ? <Loader2 className="w-4 h-4 animate-spin" /> : <><Rocket className="w-4 h-4 mr-1" />Approve</>}
              </Button>
              <Button variant="outline" onClick={() => navigate(`/review/${clip.draftId}?edit=1`)} data-testid="edit-btn"><Pencil className="w-4 h-4 mr-1" />Edit</Button>
              <RejectButton draftId={clip.draftId} testId="reject-btn" className="h-9" onQueued={onRejectQueued}
                onDeleted={() => { setClip(null); setPicks([]); setStage("upload"); }} />
            </div>
          </div>
        )}

      </div>
      {failureDialog}
    </AppLayout>
  );
}
