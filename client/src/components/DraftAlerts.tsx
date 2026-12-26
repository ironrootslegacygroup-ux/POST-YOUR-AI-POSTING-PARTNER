import { AlertTriangle, Loader2, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { platformName } from "@/components/PublishFailedDialog";
import { VersionBadge } from "@/components/VersionBadge";
import { hasLocalUpload, onUploadProgress, progressOf, reattachUpload, retryUpload, type Progress } from "@/lib/uploadManager";

type Meta = { error?: string; uploadFailed?: boolean; publishFailures?: { platform: string; reason: string }[]; notPosted?: boolean };
export const draftMeta = (d: { generationMetadata?: unknown }): Meta => {
  const m = d.generationMetadata;
  if (typeof m === "string") { try { return JSON.parse(m); } catch { return {}; } }
  return (m as Meta) ?? {};
};

/** Live "Sending X of Y pieces" for a draft whose upload is running on this device. */
export function useUploadProgress(draftId: number) {
  const [p, setP] = useState<Progress | undefined>(() => progressOf(draftId));
  useEffect(() => onUploadProgress((x) => { if (x.draftId === draftId) setP(x); }), [draftId]);
  return p;
}

export function UploadProgressLine({ draftId }: { draftId: number }) {
  const p = useUploadProgress(draftId);
  if (!p || p.done || p.failed) return null;
  return <p className="text-xs text-primary flex items-center gap-1.5" data-testid={`upload-progress-${draftId}`}><Loader2 className="h-3 w-3 animate-spin" />Sending {p.sent} of {p.total} pieces — keep POST open</p>;
}

/** A video that failed to process: plain-language reason + Retry. Never shown as a ready draft. */
export function FailedDraftCard({ draft }: { draft: { id: number; title: string | null; platformVersion?: string | null; generationMetadata?: unknown } }) {
  const utils = trpc.useUtils();
  const uploadFailed = !!draftMeta(draft).uploadFailed;
  const pickRef = useRef<HTMLInputElement>(null);
  const [local, setLocal] = useState(false);
  const [sending, setSending] = useState(false);
  const progress = useUploadProgress(draft.id);
  useEffect(() => { if (uploadFailed) void hasLocalUpload(draft.id).then(setLocal); }, [draft.id, uploadFailed]);
  useEffect(() => {
    if (progress?.done) utils.video.listDrafts.invalidate();
    // POST no longer has the pieces: forget the local copy and ask for the files again.
    if (progress?.gone) { setLocal(false); pickRef.current?.click(); }
  }, [progress?.done, progress?.gone]); // eslint-disable-line react-hooks/exhaustive-deps
  // Files still on this device: resume. Otherwise ask for the same files again (must open in the tap itself).
  const resumeUpload = () => {
    if (!local) { pickRef.current?.click(); return; }
    void retryUpload(draft.id).then((r) => {
      if (r === "running") { const p = progressOf(draft.id); toast.info(p ? `Already uploading – ${p.sent} of ${p.total} pieces sent` : "Already uploading – keep POST open"); }
      else if (r) toast.success("Resuming your upload…");
      else pickRef.current?.click();
    });
  };
  const onPicked = async (files: File[]) => {
    if (!files.length) return;
    setSending(true);
    try { await reattachUpload(draft.id, files); setLocal(true); toast.success("Sending the missing pieces — keep POST open until it's done."); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Couldn't restart this upload."); }
    finally { setSending(false); }
  };
  const retry = trpc.editor.retryFailed.useMutation({
    onSuccess: () => { utils.video.listDrafts.invalidate(); utils.video.getDraft.invalidate({ id: draft.id }); toast.success("Trying again — we'll let you know when it's ready."); },
    onError: (e) => toast.error(e.message),
  });
  return (
    <div className="flex items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4" data-testid={`failed-draft-${draft.id}`}>
      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/review/${draft.id}`} className="text-sm font-semibold hover:text-primary">{draft.title ?? "Your video"}</Link>
          <VersionBadge version={draft.platformVersion} testId={`failed-draft-${draft.id}-version`} />
        </div>
        <p className="text-xs text-muted-foreground" data-testid={`failed-draft-${draft.id}-message`}>
          {uploadFailed && !local ? "Your upload didn't finish. Tap Retry and pick the same photos and videos — POST only sends the pieces it's missing." : draftMeta(draft).error ?? "Something went wrong while editing your video."}
        </p>
        <UploadProgressLine draftId={draft.id} />
      </div>
      {uploadFailed && <input ref={pickRef} type="file" accept="video/*,image/*" multiple className="hidden" data-testid={`failed-draft-${draft.id}-file-input`}
        onChange={(e) => { void onPicked(Array.from(e.target.files ?? [])); e.target.value = ""; }} />}
      <Button size="sm" onClick={() => (uploadFailed ? resumeUpload() : retry.mutate({ draftId: draft.id }))} disabled={retry.isPending || sending} className="glow-violet shrink-0" data-testid={`failed-draft-${draft.id}-retry`}>
        {retry.isPending || sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <><RefreshCw className="mr-1.5 h-4 w-4" />Retry</>}
      </Button>
    </div>
  );
}

/** Approved but not (fully) posted: which platform, why, and Retry. */
export function NotPostedBar({ draft }: { draft: { id: number; generationMetadata?: unknown } }) {
  const utils = trpc.useUtils();
  const failures = draftMeta(draft).publishFailures ?? [];
  const retry = trpc.video.retryPublish.useMutation({
    onSuccess: (r) => {
      utils.video.listDrafts.invalidate(); utils.video.getDraft.invalidate({ id: draft.id });
      if (r.failures.length) toast.error(`Still not posted to ${r.failures.map((f) => platformName(f.platform)).join(", ")}: ${r.failures[0].reason}`);
      else toast.success(`Posted to ${r.platforms.map(platformName).join(", ")}.`);
    },
    onError: (e) => toast.error(e.message),
  });
  if (!failures.length) return null;
  return (
    <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2" data-testid={`not-posted-${draft.id}`}>
      <div className="min-w-0 flex-1 text-xs">
        <p className="font-semibold text-amber-400">Not posted to {failures.map((f) => platformName(f.platform)).join(", ")}</p>
        <p className="text-muted-foreground" data-testid={`not-posted-${draft.id}-reason`}>{failures[0].reason}</p>
      </div>
      <Button size="sm" variant="outline" onClick={() => retry.mutate({ draftId: draft.id })} disabled={retry.isPending} data-testid={`not-posted-${draft.id}-retry`}>
        {retry.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <><RefreshCw className="mr-1 h-3.5 w-3.5" />Retry</>}
      </Button>
    </div>
  );
}
