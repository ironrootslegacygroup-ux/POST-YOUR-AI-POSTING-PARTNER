import { assertBrandRouting, assertFacebookPageBrand, assertInstagramBrand, classifyDraftBrand, connectionMatchesBrand } from "../brandRouting";
import { compileShoppableSlideshow } from "../shoppableCompile";
import { requireFeature, consumeEdit } from "../billing";
import { TRPCError } from "@trpc/server";
import { formatHashtags } from "@shared/hashtags";
import { recordPostedClip } from "../performance";
import { deleteVideoDraft } from "../db";
import { buildViralityContext } from "../virality";
import { z } from "zod";
import {
  createVideoIngestion,
  createVideoDraft,
  getUserVideoIngestions,
  getUserVideoDrafts,
  getPendingReviewDrafts,
  getVideoDraft,
  getVideoIngestion,
  updateVideoDraft,
  updateVideoIngestionStatus,
} from "../db";
import { protectedProcedure, router } from "../_core/trpc";
import { isSuperAdmin, checkGenerationRateLimit, stripPrivilegedFields, assertOwnership } from "../_core/security";
import { notifyOwner } from "../_core/notification";
import { invokeLLM } from "../_core/llm";
import { generateImage } from "../_core/imageGeneration";
import { storagePut, storageDelete, storagePresignPut } from "../storage";
import { storagePresignMultipart, storageCompleteMultipart, storageAbortMultipart, storageGetSignedUrl } from "../storage";
import { withStorageRetry } from "../retry";
import { notifyUser, friendlyPublishError } from "../notify";
import { buildMatrixOptimizedPrompt, recordGenerationResult, selectOptimalHookArchetype } from "../viralityCoreMatrix";
import { liveTrendScanAndPurge } from "../viralityCoreMatrix";
import { getBrandProfile, getSocialConnectionByPlatform, getSocialConnections, getSocialConnectionById } from "../db";


type PublishUser = Parameters<typeof isSuperAdmin>[0];

/** Publish an approved draft to the given accounts (shared by Post Now, auto-publish on approve, and scheduled posts). */
export type PublishFailure = { platform: string; connectionId?: number; reason: string };

export async function publishDraft(user: PublishUser, input: { draftId: number; platforms?: string[]; connectionIds?: number[]; retry?: boolean }) {
  input = { platforms: [], ...input };
  await requireFeature(user as import("../../drizzle/schema").User, "autopost");
  const draft = await getVideoDraft(input.draftId, user.id);
  if (!draft) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
  // Retrying the platforms that failed is allowed even after others posted.
  if (draft.status !== "approved" && !(input.retry && draft.status === "posted")) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Draft must be approved before posting" });
  }
  // Zero-storage pipeline:
  // 1. Push to each connected platform with exponential backoff retry
  // 2. Mark draft as posted
  // 3. Purge raw video bytes from S3 immediately after successful post
  const postedPlatforms: string[] = [];
  const failedPlatforms: string[] = [];
  const failures: PublishFailure[] = [];
  const targets: { platform: string; connId?: number }[] = [];
  for (const id of input.connectionIds ?? []) {
    const c = await getSocialConnectionById(user.id, id);
    if (c) targets.push({ platform: c.platform, connId: c.id });
  }
  if (targets.length === 0) for (const p of input.platforms ?? []) targets.push({ platform: p });
  const draftMeta = (() => {
    const m = draft.generationMetadata as unknown;
    if (typeof m === "string") { try { return JSON.parse(m) as Record<string, unknown>; } catch { return {}; } }
    return (m as Record<string, unknown>) ?? {};
  })();
  const brandRoute = classifyDraftBrand(draft); const allConns = await getSocialConnections(user.id); for (const t of targets) { if (COMING_SOON_PLATFORMS.has(t.platform)) continue; const c = t.connId ? await getSocialConnectionById(user.id, t.connId) : allConns.find(x => x.platform === t.platform && x.isActive && connectionMatchesBrand(brandRoute, x)); if (!c) throw new Error("Brand routing blocked: no allowed " + brandRoute + " connection for " + t.platform + "."); assertBrandRouting(draft, [c]); } for (const { platform, connId } of targets) {
    if (COMING_SOON_PLATFORMS.has(platform)) continue; // disabled — no dev keys yet
    let externalPostId: string | undefined;
    let usedConnId: number | undefined;
    try {
      // One attempt per platform — a failure goes straight to the user (Retry / Save to queue), never a silent retry.
      await (async () => {
        const conn = connId ? await getSocialConnectionById(user.id, connId) : allConns.find(c => c.platform === platform && c.isActive && connectionMatchesBrand(brandRoute, c)); if (conn) assertBrandRouting(draft, [conn]);
        usedConnId = conn?.id;
        if (!conn?.accessToken) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: `${platform} is not connected. Go to Social Connections to authorize your account.`,
          });
        }
        // Get video URL from the ingestion record (video_drafts has no videoUrl column)
        const ingestionForUrl = await getVideoIngestion(draft.ingestionId ?? 0, user.id).catch(() => null);
        // Edited viral clips live on the draft; legacy drafts on the ingestion.
        const videoUrl = (draftMeta.videoUrl as string | undefined) ?? ingestionForUrl?.fileUrl ?? undefined;
        if (!videoUrl) throw new TRPCError({ code: "BAD_REQUEST", message: "This draft has no rendered video to post." });
        const caption = `${draft.caption ?? ""}\n\n${formatHashtags(draft.hashtags)}`.trim();

        if (platform === "tiktok") {
          // TikTok Content Posting API v2
          const initRes = await fetch("https://open.tiktokapis.com/v2/post/publish/inbox/video/init/", {
            method: "POST",
            headers: { Authorization: `Bearer ${conn.accessToken}`, "Content-Type": "application/json; charset=UTF-8" },
            body: JSON.stringify({ post_info: { title: draft.title ?? caption, privacy_level: "SELF_ONLY", disable_duet: false, disable_comment: false, disable_stitch: false, video_cover_timestamp_ms: 1000 }, source_info: { source: "PULL_FROM_URL", video_url: videoUrl } }),
          });
          if (!initRes.ok) throw new Error(`TikTok API error ${initRes.status}: ${await initRes.text()}`);
          externalPostId = ((await initRes.json().catch(() => ({}))) as { data?: { publish_id?: string } }).data?.publish_id;
        } else if (platform === "instagram" || platform === "facebook") {
          // Meta Graph API. The stored `accountHandle` is a @username, NOT a
          // valid Graph node id — using it caused the 400. Resolve the real
          // numeric ids (and the Page access token, which is what Meta
          // requires for publishing) from the stored user token at post time.
          const userToken = conn.accessToken;
          const pagesRes = await fetch(
            `https://graph.facebook.com/v19.0/me/accounts?fields=id,name,access_token&access_token=${encodeURIComponent(userToken)}`,
          );
          const pagesData = (await pagesRes.json()) as {
            data?: { id: string; name: string; access_token: string }[];
            error?: { message: string };
          };
          const page = conn.pageId ? pagesData.data?.find(p => p.id === conn.pageId) : pagesData.data?.find(p => { try { assertFacebookPageBrand(brandRoute, p); return true; } catch { return false; } });
          if (page) assertFacebookPageBrand(brandRoute, page); if (!pagesRes.ok || !page) {
            throw new Error(
              `Meta: no Facebook Page available for this account${pagesData.error ? ` (${pagesData.error.message})` : ""}. A Page is required to publish.`,
            );
          }
          const pageToken = page.access_token; // publishing uses the PAGE token

          if (platform === "instagram") {
            // Resolve the numeric IG Business account id linked to the Page.
            const igRes = await fetch(
              `https://graph.facebook.com/v19.0/${page.id}?fields=instagram_business_account{id,username}&access_token=${encodeURIComponent(pageToken)}`,
            );
            const igData = (await igRes.json()) as {
              instagram_business_account?: { id: string; username?: string };
              error?: { message: string };
            };
            assertInstagramBrand(brandRoute, igData.instagram_business_account?.username); const igBusinessId = (platform === "instagram" && conn.externalId) || igData.instagram_business_account?.id;
            if (!igBusinessId) {
              throw new Error(
                `Meta: no Instagram Business account linked to Page "${page.name}". Link an IG Business/Creator account in Meta settings.`,
              );
            }
            // 1) create media container on the numeric IG account id
            const containerRes = await fetch(`https://graph.facebook.com/v19.0/${igBusinessId}/media`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ video_url: videoUrl, caption, media_type: "REELS", access_token: pageToken }),
            });
            const containerData = (await containerRes.json()) as { id?: string; error?: { message: string } };
            if (!containerData.id) throw new Error(`Meta container error: ${containerData.error?.message ?? "unknown"}`);
            // 2) publish the container
            const publishRes = await fetch(`https://graph.facebook.com/v19.0/${igBusinessId}/media_publish`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ creation_id: containerData.id, access_token: pageToken }),
            });
            if (!publishRes.ok) throw new Error(`Meta publish error ${publishRes.status}: ${await publishRes.text()}`);
            externalPostId = ((await publishRes.json().catch(() => ({}))) as { id?: string }).id;
          } else {
            // facebook: publish to the Page feed using the numeric Page id + page token.
            const fbRes = await fetch(`https://graph.facebook.com/v19.0/${page.id}/videos`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ file_url: videoUrl, description: caption, access_token: pageToken }),
            });
            if (!fbRes.ok) throw new Error(`Meta (Facebook) publish error ${fbRes.status}: ${await fbRes.text()}`);
            externalPostId = ((await fbRes.json().catch(() => ({}))) as { id?: string }).id;
          }
        } else if (platform === "youtube") {
          // YouTube Data API v3 — resumable upload
          const initRes = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
            method: "POST",
            headers: { Authorization: `Bearer ${conn.accessToken}`, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": "video/*" },
            body: JSON.stringify({ snippet: { title: draft.title ?? "New Video", description: caption }, status: { privacyStatus: "public" } }),
          });
          if (!initRes.ok) throw new Error(`YouTube init error ${initRes.status}: ${await initRes.text()}`);
          // For URL-based videos, fetch the bytes and upload them
          if (videoUrl) {
            const uploadUri = initRes.headers.get("Location");
            if (!uploadUri) throw new Error("YouTube did not return upload URI");
            const videoRes = await fetch(videoUrl);
            const videoBuffer = await videoRes.arrayBuffer();
            const uploadRes = await fetch(uploadUri, { method: "PUT", headers: { "Content-Type": "video/*", "Content-Length": String(videoBuffer.byteLength) }, body: videoBuffer });
            if (!uploadRes.ok) throw new Error(`YouTube upload error ${uploadRes.status}`);
          }
        } else if (platform === "twitter") {
          // X/Twitter v2 API — tweet with media
          const tweetRes = await fetch("https://api.twitter.com/2/tweets", {
            method: "POST",
            headers: { Authorization: `Bearer ${conn.accessToken}`, "Content-Type": "application/json" },
            body: JSON.stringify({ text: caption.slice(0, 280) }),
          });
          if (!tweetRes.ok) throw new Error(`Twitter API error ${tweetRes.status}: ${await tweetRes.text()}`);
        } else if (platform === "linkedin") {
          // LinkedIn Share API v2
        const authorUrn = `urn:li:person:${conn.accountHandle ?? "unknown"}`;
          const shareRes = await fetch("https://api.linkedin.com/v2/ugcPosts", {
            method: "POST",
            headers: { Authorization: `Bearer ${conn.accessToken}`, "Content-Type": "application/json", "X-Restli-Protocol-Version": "2.0.0" },
            body: JSON.stringify({ author: authorUrn, lifecycleState: "PUBLISHED", specificContent: { "com.linkedin.ugc.ShareContent": { shareCommentary: { text: caption }, shareMediaCategory: "VIDEO", media: [{ status: "READY", description: { text: caption }, media: videoUrl, title: { text: draft.title ?? "New Video" } }] } }, visibility: { "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC" } }),
          });
          if (!shareRes.ok) throw new Error(`LinkedIn API error ${shareRes.status}: ${await shareRes.text()}`);
        } else {
          throw new TRPCError({ code: "BAD_REQUEST", message: `Platform "${platform}" is not yet supported for direct posting.` });
        }
      })();
      postedPlatforms.push(platform);
      // Link the post to the editing choices used, so future edits learn from measured outcomes.
      await recordPostedClip({
        userId: user.id, draftId: draft.id, platform, connectionId: usedConnId ?? null, externalPostId: externalPostId ?? null,
        editChoices: (draftMeta.editChoices as Record<string, unknown>) ?? null,
      }).catch((e) => console.warn("[PostNow] performance record failed:", e));
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      console.error(`[PostNow] Failed to post to ${platform}:`, raw);
      failedPlatforms.push(platform);
      failures.push({ platform, connectionId: connId ?? usedConnId, reason: friendlyPublishError(raw) });
    }
  }
  // Remember what didn't post so the Review Queue can show "Not posted" with Retry.
  const prevFailures = ((draftMeta.publishFailures as PublishFailure[]) ?? []).filter((f) => !postedPlatforms.includes(f.platform) && !failures.some((x) => x.platform === f.platform));
  const stillFailed = input.retry ? failures : [...prevFailures, ...failures];
  if (failures.length || draftMeta.publishFailures) {
    await updateVideoDraft(input.draftId, user.id, { generationMetadata: { ...draftMeta, publishFailures: stillFailed, notPosted: stillFailed.length > 0 } });
  }
  if (failures.length) {
    const names = failures.map((f) => PLATFORM_NAMES[f.platform] ?? f.platform).join(", ");
    void notifyUser(user.id, {
      kind: "publish_failed", title: `Not posted to ${names}`,
      body: `${failures[0].reason} Open POST to retry or keep it in your queue.`, url: `/review/${draft.id}`, tag: `publish-fail-${draft.id}`,
    });
  }
  if (postedPlatforms.length === 0) {
    return { success: false, platforms: postedPlatforms, failedPlatforms, failures };
  }
  // Mark draft as posted
  await updateVideoDraft(input.draftId, user.id, { status: "posted" });
  // Zero-storage: purge raw video bytes from S3 after successful post
  const ingestion = await getVideoIngestion(draft.ingestionId ?? 0, user.id).catch(() => null);
  if (ingestion?.fileKey) {
    await withStorageRetry(() => storageDelete(ingestion.fileKey!)).catch((err) => {
      console.warn(`[PostNow] Storage purge failed for key ${ingestion.fileKey}:`, err);
    });
  }
  // Fire-and-forget: the post already succeeded; a notification can never undo that.
  void notifyOwner({
    title: "Video Posted",
    content: `Draft "${draft.title}" posted to ${postedPlatforms.join(", ")} by ${user.name ?? user.email}.${failedPlatforms.length ? ` Failed: ${failedPlatforms.join(", ")}.` : ""}`,
  });
  return { success: true, platforms: postedPlatforms, failedPlatforms, failures };
}

const PLATFORM_NAMES: Record<string, string> = { tiktok: "TikTok", instagram: "Instagram", facebook: "Facebook", youtube: "YouTube", twitter: "X", linkedin: "LinkedIn" };

export const videoRouter = router({
  // ── Ingestion ──────────────────────────────────────────────────────────────
  getUploadUrl: protectedProcedure
    .input(
      z.object({
        fileName: z.string(),
        mimeType: z.string(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const ext = input.fileName.split(".").pop() ?? "mp4";
      const key = `videos/${ctx.user.id}/${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`;
      // Use the shared storagePresignPut helper which handles URL construction correctly
      try {
        const result = await storagePresignPut(key);
        return result;
      } catch (err) {
        console.error("[getUploadUrl] presign error:", err);
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to get upload URL — storage service unavailable",
        });
      }
    }),

  // ── Multipart upload coordinator (for files > 100 MB) ─────────────────────
  /**
   * Initiates a multipart upload and returns presigned URLs for each part.
   * The client uploads parts in parallel, then calls completeMultipart.
   * Parts must be >= 5 MB except the last part.
   */
  initiateMultipartUpload: protectedProcedure
    .input(
      z.object({
        fileName: z.string(),
        mimeType: z.string(),
        fileSizeBytes: z.number(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const ext = input.fileName.split(".").pop() ?? "mp4";
      const key = `videos/${ctx.user.id}/${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`;
      // Calculate part count: 50 MB parts, minimum 1 part
      const PART_SIZE = 50 * 1024 * 1024; // 50 MB
      const partCount = Math.max(1, Math.ceil(input.fileSizeBytes / PART_SIZE));
      try {
        const result = await storagePresignMultipart(key, partCount, input.mimeType);
        return { ...result, partSizeBytes: PART_SIZE };
      } catch (err) {
        console.error("[initiateMultipartUpload] error:", err);
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to initiate multipart upload",
        });
      }
    }),

  completeMultipartUpload: protectedProcedure
    .input(
      z.object({
        key: z.string(),
        uploadId: z.string(),
        parts: z.array(z.object({ partNumber: z.number(), etag: z.string() })),
        fileUrl: z.string(),
      })
    )
    .mutation(async ({ ctx: _ctx, input }) => {
      try {
        await storageCompleteMultipart(input.key, input.uploadId, input.parts);
        return { success: true, key: input.key, fileUrl: input.fileUrl };
      } catch (err) {
        console.error("[completeMultipartUpload] error:", err);
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to complete multipart upload",
        });
      }
    }),

  abortMultipartUpload: protectedProcedure
    .input(z.object({ key: z.string(), uploadId: z.string() }))
    .mutation(async ({ ctx: _ctx, input }) => {
      try {
        await storageAbortMultipart(input.key, input.uploadId);
        return { success: true };
      } catch (err) {
        console.warn("[abortMultipartUpload] error:", err);
        return { success: false };
      }
    }),

  createIngestion: protectedProcedure
    .input(
      z.object({
        originalFileName: z.string(),
        fileKey: z.string(),
        fileUrl: z.string(),
        fileSizeBytes: z.number().optional(),
        mimeType: z.string().optional(),
        durationSeconds: z.number().optional(),
        deviceSource: z.string().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const id = await createVideoIngestion({
        userId: ctx.user.id,
        originalFileName: input.originalFileName,
        fileKey: input.fileKey,
        fileUrl: input.fileUrl,
        fileSizeBytes: input.fileSizeBytes,
        mimeType: input.mimeType,
        durationSeconds: input.durationSeconds,
        deviceSource: input.deviceSource,
        status: "ready",
      });
      return { id };
    }),

  listIngestions: protectedProcedure.query(async ({ ctx }) => {
    return getUserVideoIngestions(ctx.user.id);
  }),

  // ── AI Generation ──────────────────────────────────────────────────────────
  generateDraft: protectedProcedure
    .input(
      z.object({
        ingestionId: z.number().optional(),
        videoTitle: z.string().max(512),
        videoDescription: z.string().max(2000).optional(),
        targetPlatforms: z.array(z.string()),
        customInstructions: z.string().max(1000).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await consumeEdit(ctx.user);
      // Rate limit check (super_admin is exempt)
      checkGenerationRateLimit(ctx.req, ctx.user);
      // Strip any privileged fields from input (defense in depth)
      const safeInput = stripPrivilegedFields(input as Record<string, unknown>) as typeof input;
      const brandProfile = await getBrandProfile(ctx.user.id);

      const systemPrompt = `You are an expert viral social media content creator and video script writer.
You specialize in creating high-converting, platform-optimized video content.
Always respond with valid JSON matching the exact schema provided.`;

      const brandContext = brandProfile
        ? `Brand Profile:
- Niche: ${brandProfile.niche ?? "General"}
- Brand Voice: ${brandProfile.brandVoice ?? "Authentic and engaging"}
- Target Audience: ${brandProfile.targetAudience ?? "General audience"}
- Content Goals: ${brandProfile.contentGoals ?? "Grow audience and drive engagement"}
- Style Keywords: ${brandProfile.styleKeywords ?? ""}
- Platform Preferences: ${(brandProfile.platformPreferences as string[] | null)?.join(", ") ?? "All platforms"}`
        : "No brand profile set — use general best practices for viral content.";

      // ── Real-Time Virality Intelligence (short-term memory, no DB) ──────────
      const niche = brandProfile?.niche ?? "general";
      const viralityContext = await buildViralityContext(input.targetPlatforms, niche).catch((err) => {
        console.warn("[Virality] Live trend fetch failed, proceeding without:", err);
        return "";
      });

      // ── Virality Core Matrix (Lean Memory — distilled rules + self-evolving weights) ──
      // Live-time trend scan with immediate purge (non-blocking — fire and forget)
      liveTrendScanAndPurge(input.targetPlatforms[0] ?? "tiktok", niche).catch(() => {});

      const matrixPrompt = buildMatrixOptimizedPrompt(input.targetPlatforms[0] ?? "tiktok", niche);
      const selectedArchetype = selectOptimalHookArchetype(input.targetPlatforms[0] ?? "tiktok", niche);

      const userPrompt = `Create a viral video content package for:
Title: "${input.videoTitle}"
${input.videoDescription ? `Description: ${input.videoDescription}` : ""}
Target Platforms: ${input.targetPlatforms.join(", ")}
${input.customInstructions ? `Special Instructions: ${input.customInstructions}` : ""}

${brandContext}
${viralityContext ? `\n${viralityContext}\n` : ""}
${matrixPrompt}

Generate a complete viral video content package. Every element MUST be optimized against the live virality intelligence above — especially the hook, hashtags, and caption.`;

      const response = await invokeLLM({
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "video_content_package",
            strict: true,
            schema: {
              type: "object",
              properties: {
                title: { type: "string", description: "Optimized video title (max 100 chars)" },
                hookLine: { type: "string", description: "Attention-grabbing opening hook (first 3 seconds)" },
                script: { type: "string", description: "Full video script with timestamps and directions" },
                caption: { type: "string", description: "Platform-optimized caption (max 300 chars)" },
                hashtags: { type: "string", description: "Relevant hashtags as a single string" },
                callToAction: { type: "string", description: "Clear call to action for viewers" },
                thumbnailPrompt: { type: "string", description: "Detailed AI image generation prompt for thumbnail" },
              },
              required: ["title", "hookLine", "script", "caption", "hashtags", "callToAction", "thumbnailPrompt"],
              additionalProperties: false,
            },
          },
        },
      });

      const content = response.choices[0]?.message?.content;
      if (!content) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "AI generation failed" });

      const parsed = JSON.parse(content as string) as {
        title: string;
        hookLine: string;
        script: string;
        caption: string;
        hashtags: string;
        callToAction: string;
        thumbnailPrompt: string;
      };

      // Generate AI thumbnail
      let thumbnailKey: string | undefined;
      let thumbnailUrl: string | undefined;
      try {
        const { url: imgUrl } = await generateImage({
          prompt: `${parsed.thumbnailPrompt}. Style: professional social media thumbnail, eye-catching, high contrast, bold text overlay space, 16:9 aspect ratio.`,
        });
        if (!imgUrl) throw new Error("No image URL returned");
        const imgResponse = await fetch(imgUrl as string);
        const imgBuffer = Buffer.from(await imgResponse.arrayBuffer());
        const stored = await storagePut(
          `thumbnails/${ctx.user.id}/${Date.now()}.png`,
          imgBuffer,
          "image/png"
        );
        thumbnailKey = stored.key;
        thumbnailUrl = stored.url;
      } catch (err) {
        console.warn("[Video] Thumbnail generation failed:", err);
      }

      const draftId = await createVideoDraft({
        userId: ctx.user.id,
        ingestionId: input.ingestionId,
        title: parsed.title,
        hookLine: parsed.hookLine,
        script: parsed.script,
        caption: parsed.caption,
        hashtags: parsed.hashtags,
        callToAction: parsed.callToAction,
        thumbnailKey,
        thumbnailUrl,
        status: "pending_review",
        generationPrompt: userPrompt,
        generationMetadata: { brandProfile: brandProfile ?? null, input },
        targetPlatforms: input.targetPlatforms,
      });

      // Notify owner
      await notifyOwner({
        title: "New Video Draft Ready for Review",
        content: `User ${ctx.user.name ?? ctx.user.email} has a new draft: "${parsed.title}" — ready for HITL review.`,
      });


      // ── Self-Evolution Feedback: record this generation's archetype for matrix learning ──
      recordGenerationResult(selectedArchetype.name, 7.5, input.targetPlatforms[0] ?? "tiktok");

      return { draftId, draft: { ...parsed, thumbnailUrl } };
    }),

  // ── HITL Review Queue ──────────────────────────────────────────────────────
  listDrafts: protectedProcedure.query(async ({ ctx }) => {
    const drafts = await getUserVideoDrafts(ctx.user.id);
    const meta = (d: (typeof drafts)[number]) => {
      const m = d.generationMetadata as unknown;
      if (typeof m === "string") { try { return JSON.parse(m) as Record<string, unknown>; } catch { return {}; } }
      return (m as Record<string, unknown>) ?? {};
    };
    // Three strikes = permanently gone, whatever path got it there.
    const struck = drafts.filter((d) => Number(meta(d).rejectCount ?? 0) >= 3);
    for (const d of struck) await deleteVideoDraft(d.id, ctx.user.id);
    // An upload that stopped arriving for 30 min becomes a visible failure with Retry (never an endless "Generating").
    const { uploadIdleMs } = await import("../chunkUpload");
    for (const d of drafts) {
      const m = meta(d);
      if (d.status !== "generating" || m.stage !== "uploading" || uploadIdleMs((m.uploads as string[]) ?? []) < 30 * 60_000) continue;
      const error = "Your upload didn't finish. Tap Retry on the device you uploaded from, or upload the video again.";
      await updateVideoDraft(d.id, ctx.user.id, { status: "failed", generationMetadata: { ...m, processing: false, uploadFailed: true, error } });
      d.status = "failed"; d.generationMetadata = { ...m, uploadFailed: true, error } as typeof d.generationMetadata;
      void notifyUser(ctx.user.id, { kind: "upload_failed", title: "Upload didn't finish", body: error, url: `/review?upload=${d.id}`, tag: `upload-fail-${d.id}` });
    }
    // Blank rejects and drafts with no video (and no edit in progress) never sit in the queue.
    return drafts.filter((d) => !struck.includes(d)).filter((d) => !(d.status === "rejected" && !(d.rejectionReason ?? "").trim()))
      .filter((d) => !!meta(d).videoUrl || d.status === "posted" || d.status === "scheduled" || (d.status === "failed" && !!meta(d).uploadFailed) || ((d.status === "generating" || d.status === "failed") && ((meta(d).mediaKeys as unknown[]) ?? []).length > 0));
  }),

  getPendingReview: protectedProcedure.query(async ({ ctx }) => {
    return getPendingReviewDrafts(ctx.user.id);
  }),

  getDraft: protectedProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ ctx, input }) => {
      const draft = await getVideoDraft(input.id, ctx.user.id);
      if (!draft) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
      return draft;
    }),

  approveDraft: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const draft = await getVideoDraft(input.id, ctx.user.id);
      if (!draft) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
      if (draft.status !== "pending_review") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Draft is not in pending_review state" });
      }
      await updateVideoDraft(input.id, ctx.user.id, { status: "approved" });
      await notifyOwner({
        title: "Video Draft Approved",
        content: `Draft "${draft.title}" approved by ${ctx.user.name ?? ctx.user.email} and queued for posting.`,
      });
      return { success: true };
    }),

  editDraft: protectedProcedure
    .input(
      z.object({
        id: z.number(),
        title: z.string().max(512).optional(),
        script: z.string().optional(),
        caption: z.string().optional(),
        hashtags: z.string().optional(),
        hookLine: z.string().optional(),
        callToAction: z.string().optional(),
        targetPlatforms: z.array(z.string()).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const { id, ...updates } = input;
      const draft = await getVideoDraft(id, ctx.user.id);
      if (!draft) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
      await updateVideoDraft(id, ctx.user.id, updates);
      // Log virality guardrail override if the edit contains significant changes
      if (updates.hookLine || updates.callToAction || updates.hashtags) {
        console.log(`[Virality Guardrail Audit] User ${ctx.user.id} (${ctx.user.email}) edited draft ${id} at ${new Date().toISOString()}. Fields changed: ${Object.keys(updates).join(", ")}`);
      }
      return { success: true, auditLogged: true };
    }),

  // ── Instant Post (Boom) ────────────────────────────────────────────────────
  /** Approve = save to phone (client) + auto-post now, or auto-schedule under the 2/day rule. */
  approveAndPublish: protectedProcedure
    .input(z.object({ draftId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const { approveAndPublish } = await import("../autopublish");
      return approveAndPublish(ctx.user, input.draftId);
    }),

  /** iPhone needs a manual "Save" tap: keep the edit until it's saved, then let cleanup start its 30-minute timer. */
  holdForSave: protectedProcedure
    .input(z.object({ draftId: z.number(), hold: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const draft = await getVideoDraft(input.draftId, ctx.user.id);
      if (!draft) return { success: false };
      const m = (typeof draft.generationMetadata === "string" ? JSON.parse(draft.generationMetadata) : draft.generationMetadata ?? {}) as Record<string, unknown>;
      await updateVideoDraft(input.draftId, ctx.user.id, { generationMetadata: { ...m, savePending: input.hold, ...(input.hold ? {} : { doneAt: Date.now() }) } });
      return { success: true };
    }),

  /** Publish failure → Retry: re-post only the platforms that failed. */
  retryPublish: protectedProcedure
    .input(z.object({ draftId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const draft = await getVideoDraft(input.draftId, ctx.user.id);
      if (!draft) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
      const m = (typeof draft.generationMetadata === "string" ? JSON.parse(draft.generationMetadata) : draft.generationMetadata ?? {}) as Record<string, unknown>;
      const failed = (m.publishFailures as PublishFailure[]) ?? [];
      if (!failed.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Nothing to retry — this post has no failed platforms." });
      const ids = failed.map((f) => f.connectionId).filter((x): x is number => typeof x === "number");
      return publishDraft(ctx.user, { draftId: input.draftId, connectionIds: ids, platforms: ids.length ? [] : failed.map((f) => f.platform), retry: true });
    }),

  /** Publish failure → Save to queue: keep it approved in the Review Queue, marked "Not posted". */
  keepNotPosted: protectedProcedure
    .input(z.object({ draftId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const draft = await getVideoDraft(input.draftId, ctx.user.id);
      if (!draft) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
      const m = (typeof draft.generationMetadata === "string" ? JSON.parse(draft.generationMetadata) : draft.generationMetadata ?? {}) as Record<string, unknown>;
      await updateVideoDraft(input.draftId, ctx.user.id, {
        ...(draft.status === "posted" ? {} : { status: "approved" as const }),
        generationMetadata: { ...m, notPosted: true },
      });
      return { success: true };
    }),

  postNow: protectedProcedure
    .input(
      z.object({
        draftId: z.number(),
        platforms: z.array(z.string()).default([]),
        connectionIds: z.array(z.number()).optional(), // specific accounts (multi-account)
      })
    )
    .mutation(async ({ ctx, input }) => {
      return publishDraft(ctx.user, input);
    }),

  // ── AI Video Edit Plan ─────────────────────────────────────────────────────
  /**
   * Generates a structured video editing plan: clip segmentation, re-sequencing,
   * pacing recommendations, and B-roll suggestions — all driven by the LLM.
   * The plan is stored in generationMetadata on the draft for the editor to execute.
   */
  generateEditPlan: protectedProcedure
    .input(
      z.object({
        draftId: z.number(),
        rawScript: z.string().max(5000).optional(),
        videoDurationSeconds: z.number().optional(),
        targetDurationSeconds: z.number().optional(),
        targetPlatforms: z.array(z.string()).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireFeature(ctx.user, "edit");
      const draft = await getVideoDraft(input.draftId, ctx.user.id);
      if (!draft) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });

      const script = input.rawScript ?? draft.script ?? "";
      const platforms = input.targetPlatforms ?? (draft.targetPlatforms as string[] | null) ?? [];
      const rawDuration = input.videoDurationSeconds ?? 60;
      const targetDuration = input.targetDurationSeconds ?? (platforms.includes("tiktok") ? 30 : platforms.includes("youtube") ? 60 : 45);

      const systemPrompt = `You are a professional video editor and content strategist specializing in viral short-form video.
Your job is to analyze a video script and produce a precise, actionable editing plan.
Always respond with valid JSON matching the exact schema provided.`;

      const userPrompt = `Analyze this video script and create a complete editing plan.

Script:
${script}

Target platforms: ${platforms.join(", ") || "TikTok, Instagram, YouTube Shorts"}
Raw footage duration: ${rawDuration}s
Target output duration: ${targetDuration}s

Create a detailed editing plan that will maximize retention and virality.`;

      const response = await invokeLLM({
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "video_edit_plan",
            strict: true,
            schema: {
              type: "object",
              properties: {
                hookClip: {
                  type: "object",
                  properties: {
                    startSeconds: { type: "number" },
                    endSeconds: { type: "number" },
                    reason: { type: "string" },
                  },
                  required: ["startSeconds", "endSeconds", "reason"],
                  additionalProperties: false,
                },
                segments: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      order: { type: "number" },
                      startSeconds: { type: "number" },
                      endSeconds: { type: "number" },
                      label: { type: "string" },
                      keepOrCut: { type: "string" },
                      transitionType: { type: "string" },
                      notes: { type: "string" },
                    },
                    required: ["order", "startSeconds", "endSeconds", "label", "keepOrCut", "transitionType", "notes"],
                    additionalProperties: false,
                  },
                },
                bRollSuggestions: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      atSecond: { type: "number" },
                      description: { type: "string" },
                      durationSeconds: { type: "number" },
                    },
                    required: ["atSecond", "description", "durationSeconds"],
                    additionalProperties: false,
                  },
                },
                pacingNotes: { type: "string" },
                captionTimings: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      startSeconds: { type: "number" },
                      endSeconds: { type: "number" },
                      text: { type: "string" },
                    },
                    required: ["startSeconds", "endSeconds", "text"],
                    additionalProperties: false,
                  },
                },
                estimatedOutputDurationSeconds: { type: "number" },
                viralityScore: { type: "number" },
                viralityRationale: { type: "string" },
              },
              required: ["hookClip", "segments", "bRollSuggestions", "pacingNotes", "captionTimings", "estimatedOutputDurationSeconds", "viralityScore", "viralityRationale"],
              additionalProperties: false,
            },
          },
        },
      });

      const content = response.choices[0]?.message?.content;
      if (!content) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Edit plan generation failed" });

      const editPlan = JSON.parse(content as string);

      // Persist the edit plan into generationMetadata on the draft
      const existingMeta = (draft.generationMetadata as Record<string, unknown>) ?? {};
      await updateVideoDraft(input.draftId, ctx.user.id, {
        generationMetadata: { ...existingMeta, editPlan },
      });

      return { editPlan };
    }),

  // ── Image-to-Video Stitch ────────────────────────────────────────────────
  /**
   * Accepts 2-8 image storage keys, uses the LLM to plan a dynamic slideshow
   * (transitions, captions, pacing), generates AI transition/overlay frames,
   * and creates a video draft with the full content package.
   */
  imageStitch: protectedProcedure
    .input(
      z.object({
        imageKeys: z.array(z.string()).min(2).max(8),
        imageUrls: z.array(z.string().url()).min(2).max(8),
        title: z.string().max(200),
        description: z.string().max(1000).optional(),
        targetPlatforms: z.array(z.string()).min(1),
        style: z.enum(["product_showcase", "food_tour", "lifestyle", "event_recap", "tutorial"]).default("product_showcase"),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await consumeEdit(ctx.user);
      checkGenerationRateLimit(ctx.req, ctx.user);
      const brandProfile = await getBrandProfile(ctx.user.id);
      const brandContext = brandProfile
        ? `Brand: ${brandProfile.niche}, Voice: ${brandProfile.brandVoice}, Audience: ${brandProfile.targetAudience}`
        : "General brand — use best practices for viral content.";
      const viralityContext = await buildViralityContext(input.targetPlatforms, brandProfile?.niche ?? "general").catch(() => "");

      // Step 1: LLM plans the slideshow sequence and generates captions per slide
      const planResponse = await invokeLLM({
        messages: [
          { role: "system", content: "You are a viral video editor. Plan a dynamic image slideshow that maximizes engagement. Respond with valid JSON only." },
          { role: "user", content: `Plan a ${input.style} slideshow for: "${input.title}"\n${input.description ?? ""}\nImages: ${input.imageKeys.length} photos\nPlatforms: ${input.targetPlatforms.join(", ")}\n${brandContext}\n${viralityContext}\n\nCreate a complete slideshow plan with per-slide captions and transitions.` },
        ],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "slideshow_plan",
            strict: true,
            schema: {
              type: "object",
              properties: {
                hookLine: { type: "string", description: "Opening hook text overlay (first 2 seconds)" },
                slides: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      imageIndex: { type: "number", description: "0-based index into imageKeys array" },
                      durationSeconds: { type: "number", description: "How long to show this slide (1.5-4s)" },
                      captionText: { type: "string", description: "Text overlay for this slide" },
                      transition: { type: "string", description: "Transition type: fade, slide, zoom, flash" },
                      animationHint: { type: "string", description: "Ken Burns direction: zoom-in, zoom-out, pan-left, pan-right" },
                    },
                    required: ["imageIndex", "durationSeconds", "captionText", "transition", "animationHint"],
                    additionalProperties: false,
                  },
                },
                callToAction: { type: "string" },
                caption: { type: "string", description: "Full post caption (max 300 chars)" },
                hashtags: { type: "string" },
                thumbnailPrompt: { type: "string", description: "AI image generation prompt for the cover thumbnail" },
                estimatedDurationSeconds: { type: "number" },
              },
              required: ["hookLine", "slides", "callToAction", "caption", "hashtags", "thumbnailPrompt", "estimatedDurationSeconds"],
              additionalProperties: false,
            },
          },
        },
      });

      const planContent = planResponse.choices[0]?.message?.content;
      if (!planContent) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Slideshow plan generation failed" });
      const plan = JSON.parse(planContent as string) as {
        hookLine: string;
        slides: { imageIndex: number; durationSeconds: number; captionText: string; transition: string; animationHint: string }[];
        callToAction: string;
        caption: string;
        hashtags: string;
        thumbnailPrompt: string;
        estimatedDurationSeconds: number;
      };

      // Step 2: Generate AI thumbnail for the package
      let thumbnailKey: string | undefined;
      let thumbnailUrl: string | undefined;
      try {
        const { url: imgUrl } = await generateImage({
          prompt: `${plan.thumbnailPrompt}. Style: professional social media thumbnail, eye-catching, high contrast, bold text overlay space, 16:9 aspect ratio.`,
        });
        if (imgUrl) {
          const imgRes = await fetch(imgUrl as string);
          const imgBuf = Buffer.from(await imgRes.arrayBuffer());
          const stored = await storagePut(`thumbnails/${ctx.user.id}/${Date.now()}.png`, imgBuf, "image/png");
          thumbnailKey = stored.key;
          thumbnailUrl = stored.url;
        }
      } catch (err) {
        console.warn("[ImageStitch] Thumbnail generation failed:", err);
      }

      // Step 3: Build a full script from the slide captions
      const script = [
        `HOOK: ${plan.hookLine}`,
        ...plan.slides.map((s, i) => `[Slide ${i + 1} — ${s.durationSeconds}s ${s.transition}]: ${s.captionText}`),
        `CTA: ${plan.callToAction}`,
      ].join("\n");

      // Step 4: Create a video draft with the slideshow plan stored in generationMetadata
      const draftId = await createVideoDraft({
        userId: ctx.user.id,
        ingestionId: null,
        title: input.title,
        hookLine: plan.hookLine,
        script,
        caption: plan.caption,
        hashtags: plan.hashtags,
        callToAction: plan.callToAction,
        thumbnailKey,
        thumbnailUrl,
        status: "pending_review",
        generationPrompt: `Image stitch: ${input.title}`,
        generationMetadata: {
          type: "image_stitch",
          imageKeys: input.imageKeys,
          imageUrls: input.imageUrls,
          slideshowPlan: plan,
          style: input.style,
          brandProfile: brandProfile ?? null,
        },
        targetPlatforms: input.targetPlatforms,
      });

      await notifyOwner({
        title: "Image Slideshow Draft Ready",
        content: `User ${ctx.user.name ?? ctx.user.email} created a ${input.imageKeys.length}-image slideshow draft: "${input.title}"`,
      });

      return { draftId, plan, thumbnailUrl };
    }),

  /**
   * generateImageToVideo: Takes a single image URL and generates a real .mp4
   * video using the external AI video API (Fal.ai).
   * Used by the Image to Video page when a user wants to animate a single photo.
   */
  generateImageToVideo: protectedProcedure
    .input(
      z.object({
        imageUrl: z.string().url(),
        prompt: z.string().max(1000).optional(),
        title: z.string().max(200).optional(),
        durationSeconds: z.number().min(5).max(10).default(5),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await consumeEdit(ctx.user);
      checkGenerationRateLimit(ctx.req, ctx.user);

      const brandProfile = await getBrandProfile(ctx.user.id);
      const defaultPrompt = `Dynamic product reveal with smooth camera movement, cinematic lighting, ${brandProfile?.brandVoice ?? "bold and energetic"} aesthetic, vertical 9:16 format for social media.`;
      const prompt = input.prompt || defaultPrompt;

      // Submit to Fal.ai (fast) — do NOT block on the multi-minute render.
      let requestId: string;
      try {
        requestId = await submitVideoJob(input.imageUrl, prompt, input.durationSeconds);
      } catch (err) {
        if (err instanceof VideoApiError) {
          throw new TRPCError({
            code: err.errorType === "auth" ? "UNAUTHORIZED" :
                  err.errorType === "rate_limit" ? "TOO_MANY_REQUESTS" :
                  "INTERNAL_SERVER_ERROR",
            message: err.message,
          });
        }
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: `Video submission failed: ${err instanceof Error ? err.message : "unknown error"}`,
        });
      }

      const baseMetadata: Record<string, unknown> = {
        type: "image_to_video",
        sourceImageUrl: input.imageUrl,
        prompt,
      };

      // Persist a placeholder draft BEFORE polling so the job survives the
      // request/ingress lifetime and is observable via video.getDraft.
      const draftId = await createVideoDraft({
        userId: ctx.user.id,
        title: input.title ?? "AI Video from Image",
        status: "generating",
        script: prompt,
        thumbnailUrl: input.imageUrl,
        generationMetadata: { ...baseMetadata, requestId, startedAt: Date.now() },
        targetPlatforms: ["tiktok", "instagram", "youtube"],
      });

      runVideoGenerationInBackground({ draftId, userId: ctx.user.id, requestId, baseMetadata });

      return { draftId, status: "generating" as const, requestId };
    }),

  // ── Real Product Video Generation ──────────────────────────────────────────
  /**
   * generateProductVideo: Takes a product image + caption data, sends to
   * external AI video generation API (Fal.ai), polls for completion,
   * and returns the real rendered .mp4 video URL.
   *
   * Pipeline:
   * 1. Submit product image + viral prompt to Fal.ai image-to-video API
   * 2. Poll for completion (up to 2 minutes)
   * 3. Return .mp4 URL for direct download/display
   */
  generateProductVideo: protectedProcedure
    .input(
      z.object({
        productTitle: z.string().max(512),
        productImageUrl: z.string().url().optional(),
        productPrice: z.string().optional(),
        productUrl: z.string().optional(),
        mediaSource: z.enum(["product", "upload"]).optional(),
        mediaUrls: z.array(z.string().url()).max(10).optional(),
        mediaMimeTypes: z.array(z.string()).max(10).optional(),
        hookHeadline: z.string().max(200),
        bodyText: z.string().max(500),
        callToAction: z.string().max(200),
        hashtags: z.string().max(500).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => { const useFal = process.env.USE_FAL_AI === "true";
      await requireFeature(ctx.user, "ecommerce");
      // Rate limit check
      checkGenerationRateLimit(ctx.req, ctx.user);

      if (!input.productImageUrl) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Product image URL is required for video generation",
        });
      }

      const brandProfile = await getBrandProfile(ctx.user.id);
      const brandContext = brandProfile?.niche ?? "e-commerce";
      const brandVoice = brandProfile?.brandVoice ?? "bold and energetic";

      // Build a viral motion prompt for the video API
      const videoPrompt = `Cinematic product showcase video: ${input.productTitle}. ${brandVoice} style, ${brandContext} aesthetic. Smooth camera movement, dramatic lighting transitions, product rotating or being revealed with energy and motion. High-end commercial quality, vertical 9:16 format for TikTok/Reels. No text overlays.`;

      // Submit to Fal.ai (fast); render happens in the background.
      let requestId: string;
      try {
        requestId = await submitVideoJob(input.productImageUrl, videoPrompt, 5);
      } catch (err) {
        if (err instanceof VideoApiError) {
          throw new TRPCError({
            code: err.errorType === "auth" ? "UNAUTHORIZED" :
                  err.errorType === "rate_limit" ? "TOO_MANY_REQUESTS" :
                  "INTERNAL_SERVER_ERROR",
            message: err.message,
          });
        }
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: `Video submission failed: ${err instanceof Error ? err.message : "unknown error"}`,
        });
      }

      const caption = {
        hookHeadline: input.hookHeadline,
        bodyText: input.bodyText,
        callToAction: input.callToAction,
        hashtags: input.hashtags ?? "",
      };
      const baseMetadata: Record<string, unknown> = {
        type: "shoppable_video",
        productTitle: input.productTitle,
        productPrice: input.productPrice,
        productUrl: input.productUrl,
        mediaSource: input.mediaSource ?? "product",
        mediaUrls: input.mediaUrls ?? [input.productImageUrl],
        caption,
        brandContext,
        generatedAt: Date.now(),
      };

      // Persist placeholder draft BEFORE polling.
      const draftId = await createVideoDraft({
        userId: ctx.user.id,
        title: `Shoppable: ${input.productTitle}`,
        status: "generating",
        caption: input.bodyText, hashtags: input.hashtags, hookLine: input.hookHeadline, callToAction: input.callToAction,
        script: `${input.hookHeadline}\n\n${input.bodyText}\n\n${input.callToAction}`,
        thumbnailUrl: input.productImageUrl,
        generationMetadata: { ...baseMetadata, requestId, startedAt: Date.now() },
        targetPlatforms: ["tiktok", "instagram", "youtube"],
      });

      if (!useFal) { const videoUrl = await compileShoppableSlideshow({ userId: ctx.user.id, productImageUrl: input.productImageUrl, mediaUrls: input.mediaUrls, mediaMimeTypes: input.mediaMimeTypes, hook: input.hookHeadline, callToAction: input.callToAction }); await updateVideoDraft(draftId, ctx.user.id, { status: "approved", generationMetadata: { ...baseMetadata, videoUrl, provider: "built-in-editor" } }); return { draftId, status: "approved" as const, caption: input.bodyText, videoUrl }; }
        runVideoGenerationInBackground({ draftId, userId: ctx.user.id, requestId, baseMetadata });

      return {
        draftId,
        status: "generating" as const,
        requestId,
        caption,
      };
    }),

  /**
   * videoApiStatus: Check if the external video API is configured and healthy.
   */
  videoApiStatus: protectedProcedure.query(async () => {
    return checkVideoApiHealth();
  }),
});
import {
  generateVideoFromImage,
  submitVideoJob,
  pollForCompletion,
  VideoApiError,
  checkVideoApiHealth,
} from "../videoApi";
import { COMING_SOON_PLATFORMS } from "../socialOAuth";

/**
 * Background video generation runner (fire-and-forget).
 *
 * Fal Kling renders take 3-4 minutes — far longer than the HTTP request /
 * ingress connection lifetime. So the tRPC mutations persist a draft with
 * status "generating" immediately, then call this to poll Fal in the
 * background and patch the draft once the .mp4 is ready. The client polls
 * video.getDraft(draftId) until generationMetadata.videoUrl appears (or the
 * draft flips to "rejected" with a rejectionReason).
 */
function runVideoGenerationInBackground(params: {
  draftId: number;
  userId: number;
  requestId: string;
  baseMetadata: Record<string, unknown>;
}): void {
  const { draftId, userId, requestId, baseMetadata } = params;
  void (async () => {
    const startedAt = Date.now();
    try {
      const videoUrl = await pollForCompletion(requestId, 300_000);
      await updateVideoDraft(draftId, userId, {
        status: "approved",
        generationMetadata: {
          ...baseMetadata,
          requestId,
          videoUrl,
          generationDurationMs: Date.now() - startedAt,
          completedAt: Date.now(),
        },
      });
      console.log(`[video] draft ${draftId} completed → ${videoUrl}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown generation error";
      await updateVideoDraft(draftId, userId, {
        status: "rejected",
        rejectionReason: `Video generation failed: ${message}`,
        generationMetadata: { ...baseMetadata, requestId, error: message, failedAt: Date.now() },
      }).catch(() => {});
      console.error(`[video] draft ${draftId} failed:`, message);
    }
  })();
}
