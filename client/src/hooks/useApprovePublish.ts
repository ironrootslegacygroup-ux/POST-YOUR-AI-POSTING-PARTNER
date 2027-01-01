import { createElement, useState } from "react";
import { PublishFailedDialog, platformName, type Failure } from "@/components/PublishFailedDialog";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { saveToPhone } from "@/lib/saveToPhone";

type Outcome = { action: "posted" | "scheduled" | "saved_only" | "failed"; handle?: string; platform?: string; at?: number; reason?: string; error?: string; maxHit?: boolean; warning?: string; slotReason?: string; also?: Outcome[]; failures?: Failure[] };

function message(o: Outcome, saved: boolean): string {
  const extra = (o.also ?? []).map((x) => x.action === "posted" ? ` Also posted to @${x.handle} (${platformName(x.platform ?? "")}).` : x.action === "scheduled" ? ` ${x.warning ?? `@${x.handle} (${platformName(x.platform ?? "")}) scheduled for ${new Date(x.at!).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}.`}` : "").join("");
  return one(o, saved) + extra;
}

function one(o: Outcome, saved: boolean): string {
  const s = saved ? "Saved to your phone" : "Approved";
  if (o.action === "posted") return `${s} and posted to @${o.handle}.`;
  if (o.action === "scheduled") return o.warning ?? `${s}. You've hit your max of 2 posts today on ${platformName(o.platform ?? "")}, so POST scheduled this for ${new Date(o.at!).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}, your best upcoming slot.`;
  if (o.action === "saved_only") return o.reason === "plan" ? `${s}. Auto-posting comes with Starter and Pro.` : `${s}. Connect a social account and POST will post it for you next time.`;
  return `${s}, but ${o.platform ? platformName(o.platform) : "posting"} didn't go through: ${o.error}`;
}

/** Approve = save to phone immediately + auto post/schedule. */
export function useApprovePublish(onDone?: (o: Outcome) => void) {
  const publish = trpc.video.approveAndPublish.useMutation();
  const cleanup = trpc.editor.cleanup.useMutation();
  const utils = trpc.useUtils();
  const [needsTapUrl, setNeedsTapUrl] = useState<string | null>(null);
  const [tapDraft, setTapDraft] = useState<number | null>(null);
  const hold = trpc.video.holdForSave.useMutation();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{ draftId: number; failures: Failure[] } | null>(null);

  const run = async (draftId: number, videoUrl: string | null) => {
    setBusy(true);
    try {
      const savePromise = videoUrl ? saveToPhone(videoUrl) : Promise.resolve("failed" as const);
      const [saved, outcome] = await Promise.all([savePromise, publish.mutateAsync({ draftId }) as Promise<Outcome>]);
      if (saved === "needs_tap" && videoUrl) { setNeedsTapUrl(videoUrl); setTapDraft(draftId); hold.mutate({ draftId, hold: true }); }
      // Support fix 2026-12-03: never let cleanup remove an edit that didn't reach the phone.
      else if (saved === "failed" && outcome.action === "saved_only") hold.mutate({ draftId, hold: true });
      // Server copy is temporary: remove it once it's on the phone AND posted.
      if (outcome.action === "posted" && saved === "saved") await cleanup.mutateAsync({ draftId }).catch(() => {});
      const fails: Failure[] = outcome.failures?.length ? outcome.failures
        : outcome.action === "failed" ? [{ platform: outcome.platform ?? "", reason: outcome.error ?? "Posting failed" }] : [];
      if (fails.length) {
        setFailed({ draftId, failures: fails });
        const posted = [outcome, ...(outcome.also ?? [])].filter((x) => x.action === "posted" || x.action === "scheduled");
        if (posted.length) toast.success(message(posted[0], saved === "saved"));
      } else toast.success(message(outcome, saved === "saved"));
      utils.video.listDrafts.invalidate();
      utils.video.getDraft.invalidate({ id: draftId });
      onDone?.(outcome);
      return outcome;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't approve");
      return null;
    } finally { setBusy(false); }
  };

  const tapSave = async () => {
    if (!needsTapUrl) return;
    await saveToPhone(needsTapUrl);
    setNeedsTapUrl(null);
    if (tapDraft) hold.mutate({ draftId: tapDraft, hold: false }); // saved: POST may now clean it up
  };
  const failureDialog = failed ? createElement(PublishFailedDialog, { draftId: failed.draftId, failures: failed.failures, onClose: () => setFailed(null) }) : null;
  return { run, busy, needsTapUrl, tapSave, failureDialog };
}
