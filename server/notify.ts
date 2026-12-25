import { and, eq } from "drizzle-orm";
import { getDb } from "./db";
import { notifications } from "../drizzle/schema";
import { sendPushToUser } from "./push";

type Kind = "ready" | "processing_failed" | "publish_failed" | "upload_failed" | "info";

/** In-app notification + phone push, always together. Never throws. */
export async function notifyUser(userId: number, n: { kind: Kind; title: string; body: string; url?: string; tag?: string }) {
  try {
    const d = await getDb();
    // One live alert per item: a repeat (e.g. a failed retry) replaces the previous unread one.
    if (n.url) await d?.delete(notifications).where(and(eq(notifications.userId, userId), eq(notifications.kind, n.kind), eq(notifications.url, n.url), eq(notifications.read, false)));
    await d?.insert(notifications).values({ userId, kind: n.kind, title: n.title.slice(0, 160), body: n.body, url: n.url ?? null });
  } catch (e) { console.warn("[notify] store failed:", e); }
  await sendPushToUser(userId, { title: n.title, body: n.body, url: n.url, tag: n.tag }).catch(() => {});
}

/** Plain-language reason a video edit failed (raw detail stays in the logs). */
export function friendlyProcessingError(raw: string): string {
  const m = raw.toLowerCase();
  if (m.includes("timeout") || m.includes("time limit")) return "Editing took too long and was stopped.";
  if (m.includes("longer than 20 minutes")) return "This video is longer than 20 minutes, so POST can't edit it yet. Trim it to 20 minutes or less and try again.";
  if (m.includes("no valid media")) return "We couldn't find your video file on our side. Please upload it again.";
  if (m.includes("invalid data") || m.includes("moov atom") || m.includes("could not find codec")) return "This file looks damaged or uses a format we can't read.";
  if (m.includes("enospc") || m.includes("no space")) return "Our servers ran out of room while editing. Please try again shortly.";
  return "Something went wrong while editing your video.";
}

/** Plain-language reason a post didn't publish. */
export function friendlyPublishError(raw: string): string {
  const m = raw.toLowerCase();
  if (m.includes("not connected")) return "This account isn't connected. Reconnect it in Social Connections.";
  if (/\b(401|403)\b/.test(m) || m.includes("token") || m.includes("expired") || m.includes("oauth")) return "The account connection expired. Reconnect it in Social Connections.";
  if (m.includes("429") || m.includes("rate limit") || m.includes("too many")) return "The platform is limiting posts right now. Try again in a few minutes.";
  if (/\b5\d\d\b/.test(m)) return "The platform had a temporary problem.";
  if (m.includes("no facebook page")) return "A Facebook Page is needed to publish. Link one in Meta settings.";
  if (m.includes("no instagram business")) return "Link an Instagram Business or Creator account to your Facebook Page.";
  if (m.includes("no rendered video")) return "This draft has no finished video to post.";
  if (m.includes("fetch failed") || m.includes("network") || m.includes("econn")) return "We couldn't reach the platform.";
  return raw.replace(/\{[\s\S]*\}/, "").trim().slice(0, 140) || "The platform didn't accept the post.";
}
