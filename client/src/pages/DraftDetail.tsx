import { useEffect, useState } from "react";
import AppLayout from "@/components/AppLayout";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Link, useLocation, useParams, useSearch } from "wouter";
import { toast } from "sonner";
import { CheckCircle2, Edit3, ArrowLeft, Video, Zap, Loader2, Image, Send, Download, Film, Save } from "lucide-react";
import { HashtagText } from "@/components/HashtagText";
import { StuckDraftActions } from "@/components/StuckDraftActions";
import { FailedDraftCard, NotPostedBar } from "@/components/DraftAlerts";
import { RejectButton } from "@/components/RejectFeedbackDialog";
import { EditGradePanel, type Grade } from "@/components/EditGradePanel";
import PersonalLayerWhy from "@/components/PersonalLayerWhy";
import { useApprovePublish } from "@/hooks/useApprovePublish";
import { warmVideo } from "@/lib/saveToPhone";
import { formatHashtags } from "@shared/hashtags";
import { VersionBadge, VERSION_LABEL } from "@/components/VersionBadge";
import { VideoEditorPanel, type VideoEdit } from "@/components/video-editor/VideoEditorPanel";

type Form = { hook: string; script: string; caption: string; hashtags: string };

const parseMeta = (m: unknown): Record<string, unknown> => {
  if (typeof m === "string") { try { return JSON.parse(m); } catch { return {}; } }
  return (m as Record<string, unknown>) ?? {};
};

export default function DraftDetail() {
  const params = useParams<{ id: string }>();
  const draftId = parseInt(params.id ?? "0");
  const search = useSearch();
  const [, navigate] = useLocation();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Form>({ hook: "", script: "", caption: "", hashtags: "" });
  const [grade, setGrade] = useState<Grade | null>(null);
  const [gradeMode, setGradeMode] = useState<"post" | "save">("post");
  const [applying, setApplying] = useState(false);
  const [videoEdit, setVideoEdit] = useState<VideoEdit | null>(null);
  const utils = trpc.useUtils();

  const { data: draft, isLoading, refetch } = trpc.video.getDraft.useQuery({ id: draftId }, {
    enabled: draftId > 0,
    refetchInterval: (q) => (q.state.data?.status === "generating" ? 4000 : false),
  });
  const meta = parseMeta(draft?.generationMetadata);
  const videoUrl = (meta.videoUrl as string | undefined) || (draft?.thumbnailUrl && /\.mp4($|\?)/i.test(draft.thumbnailUrl) ? draft.thumbnailUrl : null);
  useEffect(() => { if (videoUrl) warmVideo(videoUrl); }, [videoUrl]);

  const { run: approvePublish, busy: publishing, needsTapUrl, tapSave, failureDialog } = useApprovePublish(() => { setEditing(false); setGrade(null); setVideoEdit(null); });
  const gradeEdit = trpc.editor.gradeEdit.useMutation();
  const enhance = trpc.editor.enhanceEdit.useMutation();
  const applyEdit = trpc.editor.applyEdit.useMutation();
  const startEdit = () => {
    if (!draft) return;
    setForm({ hook: draft.hookLine ?? "", script: draft.script ?? "", caption: draft.caption ?? "", hashtags: formatHashtags(draft.hashtags) });
    setGrade(null);
    setVideoEdit(null);
    setEditing(true);
  };
  useEffect(() => { if (draft && /edit=1/.test(search) && !editing) startEdit(); }, [draft?.id, search]); // eslint-disable-line react-hooks/exhaustive-deps

  // Save the edit (re-rendering on-screen text if it changed), then approve -> save to phone -> post/schedule.
  const commitAndPublish = async (f: Form, publish = true) => {
    setApplying(true);
    try {
      const r = await applyEdit.mutateAsync({ draftId, ...f, ...(videoEdit ? { video: videoEdit } : {}) });
      let url = videoUrl;
      if (r.rerendering) {
        for (let i = 0; i < 90; i++) {
          await new Promise((res) => setTimeout(res, 4000));
          const st = await utils.editor.getStatus.fetch({ draftId });
          if (st.status === "failed") throw new Error(st.error ?? "Re-render failed");
          if (st.ready) { url = st.clip?.url ?? url; break; }
        }
      }
      setApplying(false);
      if (!publish) { toast.success("Edit saved — your new cut is ready to review."); setEditing(false); setVideoEdit(null); return; }
      await approvePublish(draftId, url);
    } catch (e) {
      setGrade(null);
      toast.error(e instanceof Error ? e.message : "Couldn't apply your edit");
    } finally { setApplying(false); refetch(); }
  };

  // Finished editing (Post or Save): score it. 80+ goes straight through; under 80 the user picks.
  const onFinishEdit = async (mode: "post" | "save") => {
    try {
      const g = await gradeEdit.mutateAsync({ draftId, ...form });
      setGradeMode(mode);
      setGrade(g);
      if (g.band === "top") await commitAndPublish(form, mode === "post");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Couldn't score your edit"); }
  };

  // "Optimize for me": POST rewrites the weak spots; the user reviews the result before posting/saving.
  const onHelp = async () => {
    try {
      const out = await enhance.mutateAsync({ draftId, ...form });
      const next = { hook: out.hook, script: out.script, caption: out.caption, hashtags: out.hashtags };
      setForm(next);
      setGrade({ score: out.score, band: out.band, message: out.message });
      if (out.band === "top") { await commitAndPublish(next, gradeMode === "post"); return; }
      toast.success(`POST optimized your edit — now ${out.score}. Review it, then ${gradeMode === "post" ? "Post" : "Save"}.`);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Couldn't optimize"); }
  };

  if (isLoading) return <AppLayout><div className="p-6 flex items-center justify-center min-h-64"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div></AppLayout>;
  if (!draft) return <AppLayout><div className="p-6 text-center text-muted-foreground">Draft not found</div></AppLayout>;

  const pending = draft.status === "pending_review";
  const approved = draft.status === "approved";
  const generating = draft.status === "generating";
  const busy = publishing || applying || gradeEdit.isPending || enhance.isPending;

  return (
    <AppLayout>
      <div className="p-4 sm:p-6 max-w-4xl mx-auto pb-28">
        <Button variant="ghost" size="sm" onClick={() => navigate("/review")} className="text-muted-foreground mb-4" data-testid="back-to-queue-btn">
          <ArrowLeft className="w-4 h-4 mr-2" />Back to Queue
        </Button>

        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 mb-6">
          <div className="min-w-0">
            <h1 className="font-heading text-xl font-bold truncate">{draft.title ?? "Untitled Draft"}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Badge className="text-xs bg-muted text-muted-foreground" data-testid="draft-status">{generating ? "editing…" : draft.status === "approved" && meta.notPosted ? "Not posted" : draft.status.replace("_", " ")}</Badge>
              <VersionBadge version={draft.platformVersion} testId="draft-version-badge" />
              {draft.pairDraftId && draft.platformVersion && (
                <Link href={`/review/${draft.pairDraftId}`} className="text-xs text-primary hover:underline" data-testid="draft-pair-link">
                  See the {VERSION_LABEL[draft.platformVersion === "tiktok" ? "reels" : "tiktok"]} →
                </Link>
              )}
            </div>
            {(() => {
              const ec = (meta.editChoices ?? {}) as { ctaPlacement?: string; ctaDecision?: { mode?: string } };
              if (!ec.ctaPlacement) return null;
              const where = { open: "at the opening", mid: "mid-video", end: "at the end" }[ec.ctaPlacement] ?? ec.ctaPlacement;
              return <p className="text-xs text-muted-foreground mt-1.5" data-testid="draft-cta-placement">CTA placed {where}{ec.ctaDecision?.mode === "exploit" ? " — your best-performing spot" : " — POST is testing what works best for you"}</p>;
            })()}
          </div>
          {!editing && (pending || approved) && (
            <div className="flex items-center gap-2 flex-wrap" data-testid="draft-actions">
              {pending && <RejectButton draftId={draftId} testId="draft-reject-btn" onQueued={() => navigate("/review")} />}
              <Button variant="outline" size="sm" onClick={startEdit} data-testid="draft-edit-btn"><Edit3 className="w-4 h-4 mr-1.5" />Edit</Button>
              <Button size="sm" onClick={() => approvePublish(draftId, videoUrl)} disabled={publishing || !videoUrl} className="bg-chart-2 hover:bg-chart-2/90 text-white" data-testid="draft-approve-btn">
                {publishing ? <Loader2 className="w-4 h-4 animate-spin" /> : <><CheckCircle2 className="w-4 h-4 mr-1.5" />{approved ? "Save & Post" : "Approve"}</>}
              </Button>
            </div>
          )}
        </div>

        {draft.status === "failed" && <div className="mb-4"><FailedDraftCard draft={draft} /></div>}
        {(draft.status === "approved" || draft.status === "posted") && <div className="mb-4"><NotPostedBar draft={draft} /></div>}
        {draft.status === "rejected" && !editing && (
          <div className="mb-4 rounded-xl border border-border bg-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3" data-testid="stuck-panel">
            <p className="text-sm text-muted-foreground">You rejected this one. Pick what's next:</p>
            <StuckDraftActions draftId={draftId} onQueued={() => refetch()} />
          </div>
        )}

        {needsTapUrl && (
          <Button onClick={tapSave} className="w-full mb-4 glow-violet" data-testid="save-to-photos-btn"><Download className="w-4 h-4 mr-2" />Save video to Photos</Button>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-5">
            <Card className="bg-card border-border">
              <CardHeader className="pb-2"><CardTitle className="text-sm font-medium flex items-center gap-2 text-chart-3"><Zap className="w-4 h-4" />Hook</CardTitle></CardHeader>
              <CardContent>
                {editing ? <Textarea value={form.hook} onChange={(e) => setForm((f) => ({ ...f, hook: e.target.value }))} rows={2} className="bg-input resize-none" data-testid="edit-hook-input" />
                  : <p className="text-sm font-medium text-chart-3" data-testid="draft-hook">{draft.hookLine}</p>}
              </CardContent>
            </Card>

            <Card className="bg-card border-border">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2"><Video className="w-4 h-4 text-primary" />Script</CardTitle>
                <p className="text-xs text-muted-foreground">Short on-screen text, one line per cut.</p>
              </CardHeader>
              <CardContent>
                {editing ? <Textarea value={form.script} onChange={(e) => setForm((f) => ({ ...f, script: e.target.value }))} rows={6} className="bg-input resize-none text-sm" data-testid="edit-script-input" />
                  : (
                    <ul className="space-y-1.5" data-testid="draft-script">
                      {(draft.script ?? "").split("\n").filter(Boolean).map((l, i) => (
                        <li key={i} className="text-sm flex gap-2"><span className="text-muted-foreground tabular-nums">{i + 1}</span>{l}</li>
                      ))}
                    </ul>
                  )}
              </CardContent>
            </Card>

            {editing && (
              <Card className="bg-card border-border" data-testid="video-edit-card">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium flex items-center gap-2"><Film className="w-4 h-4 text-primary" />Video</CardTitle>
                  <p className="text-xs text-muted-foreground">Fonts, colors, text position, trims and shot order. POST renders exactly what you set.</p>
                </CardHeader>
                <CardContent>
                  <VideoEditorPanel draftId={draftId} hook={form.hook} firstLine={form.script.split("\n").find((l) => l.trim()) ?? ""} onChange={setVideoEdit} />
                  {videoEdit && <p className="mt-3 text-xs text-primary" data-testid="video-edit-dirty">Video changes will be rendered when you save or post.</p>}
                </CardContent>
              </Card>
            )}

            <Card className="bg-card border-border">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2"><Edit3 className="w-4 h-4 text-primary" />Caption</CardTitle>
                <p className="text-xs text-muted-foreground">The post description, with hashtags.</p>
              </CardHeader>
              <CardContent className="space-y-3">
                {editing ? (
                  <>
                    <Textarea value={form.caption} onChange={(e) => setForm((f) => ({ ...f, caption: e.target.value }))} rows={5} className="bg-input resize-none" data-testid="edit-caption-input" />
                    <Textarea value={form.hashtags} onChange={(e) => setForm((f) => ({ ...f, hashtags: e.target.value }))} rows={2} className="bg-input resize-none text-xs" data-testid="edit-hashtags-input" />
                  </>
                ) : (
                  <>
                    <p className="text-sm leading-relaxed whitespace-pre-wrap" data-testid="draft-caption">{draft.caption}</p>
                    <HashtagText value={draft.hashtags} caption={draft.caption} testId="draft-hashtags" />
                  </>
                )}
              </CardContent>
            </Card>

            {editing && (
              <div className="space-y-3">
                <PersonalLayerWhy personal={(meta as any).personalLayer} />{grade && <EditGradePanel grade={grade} busy={busy} mode={gradeMode} onGo={() => commitAndPublish(form, gradeMode === "post")} onHelp={onHelp} />}
                {applying && <p className="text-xs text-muted-foreground flex items-center gap-1.5" data-testid="applying-edit"><Loader2 className="w-3.5 h-3.5 animate-spin" />Applying your edit to the video…</p>}
                <div className="flex gap-3">
                  <Button onClick={() => onFinishEdit("post")} disabled={busy} className="glow-violet" data-testid="edit-post-btn">
                    {gradeEdit.isPending && gradeMode === "post" ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Send className="w-4 h-4 mr-1.5" />}Post
                  </Button>
                  <Button variant="secondary" onClick={() => onFinishEdit("save")} disabled={busy} data-testid="edit-save-btn">
                    {applying || (gradeEdit.isPending && gradeMode === "save") ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Save className="w-4 h-4 mr-1.5" />}Save edit
                  </Button>
                  <Button variant="outline" onClick={() => { setEditing(false); setGrade(null); setVideoEdit(null); }} disabled={busy} data-testid="edit-cancel-btn">Cancel</Button>
                </div>
              </div>
            )}
          </div>

          <div className="space-y-5">
            <Card className="bg-card border-border">
              <CardHeader className="pb-2"><CardTitle className="text-sm font-medium flex items-center gap-2"><Image className="w-4 h-4 text-primary" />Rendered Video</CardTitle></CardHeader>
              <CardContent>
                {generating ? (
                  <div className="w-full aspect-[9/16] max-h-[60vh] bg-muted rounded-lg flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground" data-testid="draft-video-generating">
                    <Loader2 className="w-6 h-6 animate-spin text-primary" />POST is editing…
                  </div>
                ) : videoUrl ? (
                  <video key={videoUrl} src={videoUrl} controls controlsList="nodownload" playsInline className="w-full rounded-lg bg-black aspect-[9/16] max-h-[60vh]" data-testid="draft-video" />
                ) : (
                  <div className="w-full aspect-video bg-muted rounded-lg flex items-center justify-center"><Image className="w-8 h-8 text-muted-foreground/30" /></div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </div>

      {failureDialog}
    </AppLayout>
  );
}
