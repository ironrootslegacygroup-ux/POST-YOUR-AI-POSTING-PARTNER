import { useState, useRef } from "react";
import AppLayout from "@/components/AppLayout";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useLocation, useParams } from "wouter";
import { toast } from "sonner";
import {
  CheckCircle2,
  XCircle,
  Edit3,
  RefreshCw,
  Send,
  Calendar,
  ArrowLeft,
  Video,
  Hash,
  Zap,
  Target,
  Loader2,
  Image,
  Scissors,
} from "lucide-react";
import { AlertTriangle, ShieldAlert } from "lucide-react";
import { Separator } from "@/components/ui/separator";

export default function DraftDetail() {
  const params = useParams<{ id: string }>();
  const draftId = parseInt(params.id ?? "0");
  const [, navigate] = useLocation();
  const [editing, setEditing] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [regenOpen, setRegenOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [regenFeedback, setRegenFeedback] = useState("");
  const [schedulePlatform, setSchedulePlatform] = useState("tiktok");
  const [scheduleDate, setScheduleDate] = useState("");
  const [editForm, setEditForm] = useState<Record<string, string>>({});
  const [viralityWarning, setViralityWarning] = useState<{ riskPct: number; reasons: string[] } | null>(null);
  const [consentOverride, setConsentOverride] = useState(false);
  const originalDraftRef = useRef<Record<string, string>>({});

  const { data: draft, isLoading, refetch } = trpc.video.getDraft.useQuery(
    { id: draftId },
    { enabled: draftId > 0 }
  );
  const { data: subData } = trpc.subscription.getMyTier.useQuery();

  const approve = trpc.video.approveDraft.useMutation({
    onSuccess: () => { toast.success("Draft approved!"); refetch(); },
    onError: (err) => toast.error(err.message),
  });
  const reject = trpc.video.rejectDraft.useMutation({
    onSuccess: () => {
      toast.success("Draft rejected — opening AI consultation");
      setRejectOpen(false);
      refetch();
      window.location.href = `/chat?context=rejected_draft&draftId=${draftId}&reason=${encodeURIComponent(rejectReason)}`;
    },
    onError: (err) => toast.error(err.message),
  });
  const editDraft = trpc.video.editDraft.useMutation({
    onSuccess: () => {
      toast.success("Draft updated");
      setEditing(false);
      setViralityWarning(null);
      setConsentOverride(false);
      refetch();
    },
    onError: (err) => toast.error(err.message),
  });
  const regen = trpc.video.regenerateDraft.useMutation({
    onSuccess: (data) => {
      toast.success("New draft generated!");
      setRegenOpen(false);
      navigate(`/review/${data.newDraftId}`);
    },
    onError: (err) => toast.error(err.message),
  });
  const postNow = trpc.video.postNow.useMutation({
    onSuccess: () => { toast.success("Posted successfully!"); refetch(); },
    onError: (err) => toast.error(err.message),
  });
  const schedule = trpc.scheduling.schedulePost.useMutation({
    onSuccess: () => { toast.success("Post scheduled!"); setScheduleOpen(false); refetch(); },
    onError: (err) => toast.error(err.message),
  });

  if (isLoading) return <AppLayout><div className="p-6 flex items-center justify-center min-h-64"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div></AppLayout>;
  if (!draft) return <AppLayout><div className="p-6 text-center text-muted-foreground">Draft not found</div></AppLayout>;

  const canApprove = draft.status === "pending_review";
  const canPost = draft.status === "approved";
  // super_admin gets full scheduling access; getMyTier returns isSuperAdmin for owners
  const canSchedule = draft.status === "approved" && (
    subData?.tier === "pro" || subData?.tier === "top_tier" || subData?.isSuperAdmin === true
  );
  const isPosted = draft.status === "posted" || draft.status === "scheduled";

  const startEdit = () => {
    const form = {
      title: draft.title ?? "",
      script: draft.script ?? "",
      caption: draft.caption ?? "",
      hashtags: draft.hashtags ?? "",
      hookLine: draft.hookLine ?? "",
      callToAction: draft.callToAction ?? "",
    };
    setEditForm(form);
    originalDraftRef.current = { ...form };
    setViralityWarning(null);
    setConsentOverride(false);
    setEditing(true);
  };

  const saveEdit = () => {
    // AI Virality Guardrail: analyze if edits degrade viral potential
    const original = originalDraftRef.current;
    const risks: string[] = [];
    let riskScore = 0;

    if (editForm.hookLine && original.hookLine) {
      if (editForm.hookLine.length > original.hookLine.length * 1.5) {
        risks.push("Hook line is significantly longer — shorter hooks perform 3x better in first 2 seconds");
        riskScore += 25;
      }
      if (!editForm.hookLine.match(/[?!]/) && original.hookLine.match(/[?!]/)) {
        risks.push("Removed emotional punctuation from hook — reduces pattern-interrupt effectiveness");
        riskScore += 15;
      }
    }

    if (editForm.hashtags && original.hashtags) {
      const newCount = editForm.hashtags.split(/\s+/).filter((h: string) => h.startsWith("#")).length;
      const oldCount = original.hashtags.split(/\s+/).filter((h: string) => h.startsWith("#")).length;
      if (oldCount > 0 && newCount < oldCount * 0.5) {
        risks.push(`Hashtag count reduced from ${oldCount} to ${newCount} — reduces discoverability`);
        riskScore += 20;
      }
    }

    if (editForm.callToAction && original.callToAction) {
      const ctaWords = ["now", "today", "free", "limited", "exclusive", "save", "get", "buy", "shop", "click"];
      const origStrength = ctaWords.filter(w => original.callToAction.toLowerCase().includes(w)).length;
      const newStrength = ctaWords.filter(w => editForm.callToAction.toLowerCase().includes(w)).length;
      if (newStrength < origStrength) {
        risks.push("CTA urgency reduced — weaker CTAs see 40-60% lower click-through rates");
        riskScore += 20;
      }
    }

    if (editForm.script && original.script && editForm.script.length < original.script.length * 0.4) {
      risks.push("Script shortened by >60% — may lose value delivery that drives watch-time");
      riskScore += 15;
    }

    if (riskScore > 0 && !consentOverride) {
      setViralityWarning({ riskPct: Math.min(riskScore, 95), reasons: risks });
      return;
    }

    editDraft.mutate({ id: draftId, ...editForm });
  };

  const handleOverrideAndSave = () => {
    setConsentOverride(true);
    console.log(`[Virality Guardrail] User override consent at ${new Date().toISOString()} for draft ${draftId}. Risk: ${viralityWarning?.riskPct}%`);
    editDraft.mutate({ id: draftId, ...editForm });
  };

  return (
    <AppLayout>
      <div className="p-6 max-w-4xl mx-auto">
        {/* Header */}
        <div className="flex items-center gap-3 mb-6">
          <Button variant="ghost" size="sm" onClick={() => navigate("/review")} className="text-muted-foreground">
            <ArrowLeft className="w-4 h-4 mr-2" />
            Back to Queue
          </Button>
        </div>

        <div className="flex items-start justify-between gap-4 mb-6">
          <div className="flex-1 min-w-0">
            <h1 className="font-heading text-xl font-bold truncate">{draft.title ?? "Untitled Draft"}</h1>
            <div className="flex items-center gap-2 mt-2">
              <Badge className={`text-xs ${
                draft.status === "pending_review" ? "bg-chart-3/10 text-chart-3 border-chart-3/30" :
                draft.status === "approved" ? "bg-chart-2/10 text-chart-2 border-chart-2/30" :
                draft.status === "posted" ? "bg-primary/10 text-primary border-primary/30" :
                "bg-muted text-muted-foreground"
              }`}>
                {draft.status.replace("_", " ")}
              </Badge>
              <span className="text-xs text-muted-foreground">{new Date(draft.createdAt).toLocaleDateString()}</span>
            </div>
          </div>

          {/* Action buttons */}
          <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
            {canApprove && (
              <>
                <Button variant="outline" size="sm" onClick={() => setRejectOpen(true)} className="border-destructive/30 text-destructive hover:bg-destructive/10">
                  <XCircle className="w-4 h-4 mr-1.5" />
                  Reject
                </Button>
                <Button size="sm" onClick={() => approve.mutate({ id: draftId })} disabled={approve.isPending} className="bg-chart-2 hover:bg-chart-2/90 text-white">
                  {approve.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <><CheckCircle2 className="w-4 h-4 mr-1.5" />Approve</>}
                </Button>
              </>
            )}
            {canPost && (
              <>
                {canSchedule && (
                  <Button variant="outline" size="sm" onClick={() => setScheduleOpen(true)}>
                    <Calendar className="w-4 h-4 mr-1.5" />
                    Schedule
                  </Button>
                )}
                <Button size="sm" onClick={() => postNow.mutate({ draftId, platforms: (draft.targetPlatforms as string[] | null) ?? ["tiktok"] })} disabled={postNow.isPending} className="glow-violet">
                  {postNow.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <><Send className="w-4 h-4 mr-1.5" />Post Now</>}
                </Button>
              </>
            )}
            {!isPosted && (
              <>
                <Button variant="outline" size="sm" onClick={startEdit}>
                  <Edit3 className="w-4 h-4 mr-1.5" />
                  Edit
                </Button>
                <Button variant="outline" size="sm" onClick={() => setRegenOpen(true)}>
                  <RefreshCw className="w-4 h-4 mr-1.5" />
                  Regenerate
                </Button>
              </>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Main content */}
          <div className="lg:col-span-2 space-y-5">
            {/* Hook line */}
            <Card className="bg-card border-border">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2 text-chart-3">
                  <Zap className="w-4 h-4" />
                  Hook Line
                </CardTitle>
              </CardHeader>
              <CardContent>
                {editing ? (
                  <Textarea value={editForm.hookLine} onChange={(e) => setEditForm(f => ({ ...f, hookLine: e.target.value }))} className="bg-input border-border resize-none" rows={2} />
                ) : (
                  <p className="text-sm font-medium text-chart-3 italic">"{draft.hookLine}"</p>
                )}
              </CardContent>
            </Card>

            {/* Script */}
            <Card className="bg-card border-border">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Video className="w-4 h-4 text-primary" />
                  Script
                </CardTitle>
              </CardHeader>
              <CardContent>
                {editing ? (
                  <Textarea value={editForm.script} onChange={(e) => setEditForm(f => ({ ...f, script: e.target.value }))} className="bg-input border-border resize-none font-mono text-xs" rows={10} />
                ) : (
                  <pre className="text-sm whitespace-pre-wrap font-sans leading-relaxed text-foreground">{draft.script}</pre>
                )}
              </CardContent>
            </Card>

            {/* Caption */}
            <Card className="bg-card border-border">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Edit3 className="w-4 h-4 text-primary" />
                  Caption
                </CardTitle>
              </CardHeader>
              <CardContent>
                {editing ? (
                  <Textarea value={editForm.caption} onChange={(e) => setEditForm(f => ({ ...f, caption: e.target.value }))} className="bg-input border-border resize-none" rows={4} />
                ) : (
                  <p className="text-sm leading-relaxed">{draft.caption}</p>
                )}
              </CardContent>
            </Card>

            {editing && (
              <div className="flex gap-3">
                {viralityWarning ? (
                  <Card className="w-full border-chart-3/50 bg-chart-3/5">
                    <CardContent className="p-4">
                      <div className="flex items-start gap-3">
                        <ShieldAlert className="w-5 h-5 text-chart-3 shrink-0 mt-0.5" />
                        <div className="flex-1">
                          <p className="text-sm font-semibold text-chart-3 flex items-center gap-2">
                            AI Virality Guardrail
                            <Badge className="bg-chart-3/20 text-chart-3 border-chart-3/30 text-xs">
                              {viralityWarning.riskPct}% Risk
                            </Badge>
                          </p>
                          <p className="text-xs text-muted-foreground mt-1 mb-2">
                            Your edits may degrade viral potential:
                          </p>
                          <ul className="space-y-1.5 mb-3">
                            {viralityWarning.reasons.map((reason, i) => (
                              <li key={i} className="text-xs text-foreground flex items-start gap-2">
                                <AlertTriangle className="w-3 h-3 text-chart-3 shrink-0 mt-0.5" />
                                {reason}
                              </li>
                            ))}
                          </ul>
                          <Separator className="my-3" />
                          <div className="flex gap-2">
                            <Button size="sm" variant="outline" className="border-chart-3/40 text-chart-3" onClick={() => setViralityWarning(null)}>
                              Go Back & Fix
                            </Button>
                            <Button size="sm" variant="destructive" onClick={handleOverrideAndSave} disabled={editDraft.isPending}>
                              <ShieldAlert className="w-3.5 h-3.5 mr-1.5" />
                              {editDraft.isPending ? "Saving..." : "Override & Save Anyway"}
                            </Button>
                          </div>
                          <p className="text-xs text-muted-foreground/60 mt-2 italic">
                            By overriding, you acknowledge the {viralityWarning.riskPct}% estimated risk of reduced performance.
                          </p>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ) : (
                  <Button onClick={saveEdit} disabled={editDraft.isPending} className="glow-violet">
                    {editDraft.isPending ? "Saving..." : "Save Changes"}
                  </Button>
                )}
                <Button variant="outline" onClick={() => { setEditing(false); setViralityWarning(null); }}>Cancel</Button>
              </div>
            )}
          </div>

          {/* Sidebar */}
          <div className="space-y-5">
            {/* Thumbnail */}
            <Card className="bg-card border-border">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Image className="w-4 h-4 text-primary" />
                  AI Thumbnail
                </CardTitle>
              </CardHeader>
              <CardContent>
                {draft.thumbnailUrl ? (
                  <img src={draft.thumbnailUrl} alt="thumbnail" className="w-full rounded-lg object-cover aspect-video bg-muted" />
                ) : (
                  <div className="w-full aspect-video bg-muted rounded-lg flex items-center justify-center">
                    <Image className="w-8 h-8 text-muted-foreground/30" />
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Hashtags */}
            <Card className="bg-card border-border">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Hash className="w-4 h-4 text-primary" />
                  Hashtags
                </CardTitle>
              </CardHeader>
              <CardContent>
                {editing ? (
                  <Textarea value={editForm.hashtags} onChange={(e) => setEditForm(f => ({ ...f, hashtags: e.target.value }))} className="bg-input border-border resize-none text-xs" rows={3} />
                ) : (
                  <p className="text-xs text-primary leading-relaxed">{draft.hashtags}</p>
                )}
              </CardContent>
            </Card>

            {/* CTA */}
            <Card className="bg-card border-border">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Target className="w-4 h-4 text-primary" />
                  Call to Action
                </CardTitle>
              </CardHeader>
              <CardContent>
                {editing ? (
                  <Input value={editForm.callToAction} onChange={(e) => setEditForm(f => ({ ...f, callToAction: e.target.value }))} className="bg-input border-border text-sm" />
                ) : (
                  <p className="text-sm">{draft.callToAction}</p>
                )}
              </CardContent>
            </Card>

            {/* Target platforms */}
            {draft.targetPlatforms && (
              <Card className="bg-card border-border">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium">Target Platforms</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex flex-wrap gap-1.5">
                    {(draft.targetPlatforms as string[]).map((p) => (
                      <Badge key={p} className="text-xs bg-muted text-muted-foreground border-border">{p}</Badge>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      </div>

      {/* Reject dialog */}
      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent className="bg-card border-border">
          <DialogHeader><DialogTitle className="font-heading">Reject Draft</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <Textarea
              placeholder="Reason for rejection (optional)..."
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              className="bg-input border-border resize-none"
              rows={3}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectOpen(false)}>Cancel</Button>
            <Button variant="destructive" onClick={() => reject.mutate({ id: draftId, reason: rejectReason })} disabled={reject.isPending}>
              {reject.isPending ? "Rejecting..." : "Reject Draft"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Regenerate dialog */}
      <Dialog open={regenOpen} onOpenChange={setRegenOpen}>
        <DialogContent className="bg-card border-border">
          <DialogHeader><DialogTitle className="font-heading">Regenerate with Feedback</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">Tell the AI what to change or improve:</p>
            <Textarea
              placeholder="e.g. Make the hook more aggressive, focus on the money angle, use shorter sentences, add more urgency..."
              value={regenFeedback}
              onChange={(e) => setRegenFeedback(e.target.value)}
              className="bg-input border-border resize-none"
              rows={4}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRegenOpen(false)}>Cancel</Button>
            <Button onClick={() => regen.mutate({ originalDraftId: draftId, feedback: regenFeedback })} disabled={regen.isPending || !regenFeedback.trim()} className="glow-violet">
              {regen.isPending ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Generating...</> : <><RefreshCw className="w-4 h-4 mr-2" />Regenerate</>}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Schedule dialog */}
      <Dialog open={scheduleOpen} onOpenChange={setScheduleOpen}>
        <DialogContent className="bg-card border-border">
          <DialogHeader><DialogTitle className="font-heading">Schedule Post</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div>
              <label className="text-xs text-muted-foreground mb-1.5 block">Platform</label>
              <select
                value={schedulePlatform}
                onChange={(e) => setSchedulePlatform(e.target.value)}
                className="w-full bg-input border border-border rounded-lg px-3 py-2 text-sm text-foreground"
              >
                {["tiktok", "instagram", "youtube", "facebook", "twitter", "linkedin"].map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1.5 block">Schedule Date & Time</label>
              <Input
                type="datetime-local"
                value={scheduleDate}
                onChange={(e) => setScheduleDate(e.target.value)}
                className="bg-input border-border"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setScheduleOpen(false)}>Cancel</Button>
            <Button
              onClick={() => schedule.mutate({ draftId, platform: schedulePlatform as "tiktok", scheduledAt: new Date(scheduleDate).getTime() })}
              disabled={schedule.isPending || !scheduleDate}
              className="glow-violet"
            >
              {schedule.isPending ? "Scheduling..." : <><Calendar className="w-4 h-4 mr-2" />Schedule Post</>}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}
