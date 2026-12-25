/**
 * Leftover from the previous builder's external scheduler. Scheduled posts are published by
 * POST's own `post-due` cron (server/autopublish.ts → publishDueScheduled), so these are no-ops
 * kept only so existing call sites stay simple.
 */
export type HeartbeatJob = { name: string; cron: string; path: string; [k: string]: unknown };

export async function createHeartbeatJob(_job: HeartbeatJob, _userSession: string): Promise<{ taskUid: string; nextExecutionAt?: string | null }> {
  return { taskUid: "", nextExecutionAt: null };
}

export async function deleteHeartbeatJob(_taskUid: string, _userSession: string): Promise<void> {}
