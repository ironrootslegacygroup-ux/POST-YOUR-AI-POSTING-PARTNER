/**
 * Edit-hang guardrails (Jan 1 2027: drafts 220/221 stuck "generating" ~3h).
 *
 * Render's free tier can spin the instance down mid-edit, killing the
 * in-process pipeline. Boot resume then restarted the edit from scratch,
 * forever: no deadline, no attempt cap, no heartbeat, no ffmpeg timeouts.
 *
 * Rules now:
 *  - Every edit run persists meta.startedAt (first attempt) + meta.attempts.
 *  - Resume refuses to restart an edit older than EDIT_DEADLINE_MS or one
 *    that already used MAX_EDIT_ATTEMPTS runs; the pair is marked failed
 *    with an honest "tap Retry" error instead of looping.
 *  - A single run gets EDIT_BUDGET_MS of wall clock, then aborts.
 *  - meta.stage / meta.stageAt heartbeat at each pipeline stage so the UI
 *    (and a human debugging) can see where an edit actually is.
 *  - User Retry / reject / new edit resets startedAt + attempts.
 */

export const EDIT_BUDGET_MS = 20 * 60 * 1000;
export const EDIT_DEADLINE_MS = 25 * 60 * 1000;
export const MAX_EDIT_ATTEMPTS = 3;
export const EDIT_TIMEOUT_ERROR = "This edit timed out — tap Retry to try again.";

export type EditMeta = Record<string, unknown>;

/** Should a boot-resume restart this edit, or fail it honestly? */
export function resumeVerdict(meta: EditMeta, now = Date.now()): "run" | "fail" {
  const attempts = Number(meta.attempts ?? 0);
  if (attempts >= MAX_EDIT_ATTEMPTS) return "fail";
  const startedAt = Number(meta.startedAt ?? 0);
  if (startedAt > 0 && now - startedAt > EDIT_DEADLINE_MS) return "fail";
  return "run";
}

/** Meta for a fresh user-initiated run (new edit, Retry, reject): clock + attempts reset. */
export function freshRunMeta(meta: EditMeta, now = Date.now()): EditMeta {
  return { ...meta, startedAt: now, attempts: 0, stage: "queued", stageAt: now, processing: true, error: null, failed: false };
}

/** Meta at the start of one pipeline run: attempts +1, startedAt preserved across resumes. */
export function beginRunMeta(meta: EditMeta, now = Date.now()): EditMeta {
  return {
    ...meta,
    startedAt: Number(meta.startedAt ?? 0) > 0 ? Number(meta.startedAt) : now,
    attempts: Number(meta.attempts ?? 0) + 1,
    stage: "starting",
    stageAt: now,
    processing: true,
    error: null,
  };
}

export function stageMeta(meta: EditMeta, stage: string, now = Date.now()): EditMeta {
  return { ...meta, stage, stageAt: now };
}

export function failedTimeoutMeta(meta: EditMeta, now = Date.now()): EditMeta {
  return {
    ...meta,
    processing: false,
    pairPending: false,
    stage: "failed",
    stageAt: now,
    error: EDIT_TIMEOUT_ERROR,
    errorDetail: "edit deadline/attempt cap reached on resume",
    failed: true,
    failedAt: now,
  };
}

const STAGE_LABELS: Record<string, string> = {
  queued: "Queued…",
  starting: "Starting your edit…",
  restoring: "Loading your footage…",
  normalizing: "Preparing your clips…",
  analyzing: "Finding the strongest moments…",
  transcribing: "Listening to your footage…",
  writing: "Writing your hook and caption…",
  planning: "Planning the cut…",
  "rendering-tiktok": "Rendering the TikTok version…",
  "rendering-reels": "Rendering the Reels + Facebook version…",
  rendering: "Rendering your video…",
  scoring: "Scoring the edit…",
  uploading: "Saving your finished video…",
  editing: "Editing…",
  failed: "Couldn't be finished",
};

export function stageLabel(stage: unknown): string {
  return STAGE_LABELS[String(stage ?? "")] ?? "Editing…";
}

/**
 * Keep-alive while an edit generates: ping our own public URL every 4
 * minutes so Render's free tier sees inbound traffic and doesn't spin the
 * instance down mid-render. Only runs while a draft is generating (caller
 * stops it in finally), needs no external cron or secret. No-op when the
 * base URL is missing/localhost (dev) — there is nothing to keep awake.
 */
export function startKeepAlive(baseUrl: string | undefined, intervalMs = 4 * 60 * 1000): () => void {
  const base = (baseUrl ?? "").replace(/\/+$/, "");
  if (!/^https:\/\//.test(base) || /localhost|127\.0\.0\.1/.test(base)) return () => {};
  const timer = setInterval(() => {
    fetch(`${base}/`, { signal: AbortSignal.timeout(30_000) }).catch(() => {});
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

/**
 * Render versions sequentially, handing each finished result to onVersion
 * immediately. If a later version throws (budget/OOM), earlier results have
 * already been persisted by the caller and are not lost.
 */
export async function runVersionsSequential<V, R>(
  versions: V[],
  render: (version: V) => Promise<R>,
  onVersion?: (result: R) => void | Promise<void>,
  checkDeadline?: () => void,
): Promise<R[]> {
  const out: R[] = [];
  for (const v of versions) {
    checkDeadline?.();
    const r = await render(v);
    out.push(r);
    await onVersion?.(r);
  }
  return out;
}
