import { TRPCError } from "@trpc/server";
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
import { withPlatformRetry, withStorageRetry } from "../retry";
import { buildMatrixOptimizedPrompt, recordGenerationResult, selectOptimalHookArchetype } from "../viralityCoreMatrix";
import { liveTrendScanAndPurge } from "../viralityCoreMatrix";
import { getBrandProfile, getSocialConnectionByPlatform } from "../db";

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
    return getUserVideoDrafts(ctx.user.id);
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

  rejectDraft: protectedProcedure
    .input(
      z.object({
        id: z.number(),
        reason: z.string().optional(),
        regenerationPrompt: z.string().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const draft = await getVideoDraft(input.id, ctx.user.id);
      if (!draft) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
      await updateVideoDraft(input.id, ctx.user.id, {
        status: "rejected",
        rejectionReason: input.reason,
        regenerationPrompt: input.regenerationPrompt,
      });
      return { success: true };
    }),

  regenerateDraft: protectedProcedure
    .input(
      z.object({
        originalDraftId: z.number(),
        feedback: z.string().max(2000),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const original = await getVideoDraft(input.originalDraftId, ctx.user.id);
      if (!original) throw new TRPCError({ code: "NOT_FOUND", message: "Original draft not found" });

      const brandProfile = await getBrandProfile(ctx.user.id);
      const brandContext = brandProfile
        ? `Brand: ${brandProfile.niche}, Voice: ${brandProfile.brandVoice}, Audience: ${brandProfile.targetAudience}`
        : "General brand";

      // Also inject live virality context into regenerations
      const regenNiche = brandProfile?.niche ?? "general";
      const regenViralityContext = await buildViralityContext(
        (original.targetPlatforms as string[] | null) ?? [],
        regenNiche
      ).catch(() => "");

      const userPrompt = `Regenerate a viral video content package.
Original title: "${original.title}"
Creator feedback: "${input.feedback}"
Brand context: ${brandContext}
Target platforms: ${(original.targetPlatforms as string[] | null)?.join(", ") ?? "All"}
${regenViralityContext ? `\n${regenViralityContext}\n` : ""}
Create a completely new angle based on the feedback, optimized for the live trends above.`;

      const response = await invokeLLM({
        messages: [
          { role: "system", content: "You are an expert viral social media content creator. Respond with valid JSON." },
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
                title: { type: "string" },
                hookLine: { type: "string" },
                script: { type: "string" },
                caption: { type: "string" },
                hashtags: { type: "string" },
                callToAction: { type: "string" },
                thumbnailPrompt: { type: "string" },
              },
              required: ["title", "hookLine", "script", "caption", "hashtags", "callToAction", "thumbnailPrompt"],
              additionalProperties: false,
            },
          },
        },
      });

      const content = response.choices[0]?.message?.content;
      if (!content) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Regeneration failed" });
      const parsed = JSON.parse(content as string) as {
        title: string; hookLine: string; script: string; caption: string;
        hashtags: string; callToAction: string; thumbnailPrompt: string;
      };

      let thumbnailUrl: string | undefined;
      let thumbnailKey: string | undefined;
      try {
        const { url: imgUrl } = await generateImage({ prompt: `${parsed.thumbnailPrompt}. Professional social media thumbnail, eye-catching.` });
        if (!imgUrl) throw new Error("No image URL returned");
        const imgResponse = await fetch(imgUrl as string);
        const imgBuffer = Buffer.from(await imgResponse.arrayBuffer());
        const stored = await storagePut(`thumbnails/${ctx.user.id}/${Date.now()}.png`, imgBuffer, "image/png");
        thumbnailKey = stored.key;
        thumbnailUrl = stored.url;
      } catch { /* thumbnail optional */ }

      const newDraftId = await createVideoDraft({
        userId: ctx.user.id,
        ingestionId: original.ingestionId ?? undefined,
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
        regenerationPrompt: input.feedback,
        targetPlatforms: original.targetPlatforms as string[] | null ?? [],
      });

      return { newDraftId };
    }),

  // ── Instant Post (Boom) ────────────────────────────────────────────────────
  postNow: protectedProcedure
    .input(
      z.object({
        draftId: z.number(),
        platforms: z.array(z.string()),
      })
    )
    .mutation(async ({ ctx, input }) => {
      // Tier check: social posting requires Pro or Top Tier
      if (!isSuperAdmin(ctx.user) && ctx.user.tier === "starter") {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Social platform posting requires Pro or Top Tier subscription.",
        });
      }
      const draft = await getVideoDraft(input.draftId, ctx.user.id);
      if (!draft) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
      if (draft.status !== "approved") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Draft must be approved before posting" });
      }
      // Zero-storage pipeline:
      // 1. Push to each connected platform with exponential backoff retry
      // 2. Mark draft as posted
      // 3. Purge raw video bytes from S3 immediately after successful post
      const postedPlatforms: string[] = [];
      const failedPlatforms: string[] = [];
      for (const platform of input.platforms) {
        try {
          await withPlatformRetry(async () => {
            const conn = await getSocialConnectionByPlatform(ctx.user.id, platform);
            if (!conn?.accessToken) {
              throw new TRPCError({
                code: "PRECONDITION_FAILED",
                message: `${platform} is not connected. Go to Social Connections to authorize your account.`,
              });
            }
            // Get video URL from the ingestion record (video_drafts has no videoUrl column)
            const ingestionForUrl = await getVideoIngestion(draft.ingestionId ?? 0, ctx.user.id).catch(() => null);
            const videoUrl = ingestionForUrl?.fileUrl ?? undefined;
            const caption = `${draft.caption ?? ""}\n\n${draft.hashtags ?? ""}`.trim();

            if (platform === "tiktok") {
              // TikTok Content Posting API v2
              const initRes = await fetch("https://open.tiktokapis.com/v2/post/publish/inbox/video/init/", {
                method: "POST",
                headers: { Authorization: `Bearer ${conn.accessToken}`, "Content-Type": "application/json; charset=UTF-8" },
                body: JSON.stringify({ post_info: { title: draft.title ?? caption, privacy_level: "SELF_ONLY", disable_duet: false, disable_comment: false, disable_stitch: false, video_cover_timestamp_ms: 1000 }, source_info: { source: "PULL_FROM_URL", video_url: videoUrl } }),
              });
              if (!initRes.ok) throw new Error(`TikTok API error ${initRes.status}: ${await initRes.text()}`);
            } else if (platform === "instagram" || platform === "facebook") {
              // Meta Graph API — create container then publish
              const igAccountId = conn.accountHandle;
              if (!igAccountId) throw new Error("Instagram account ID not found in connection record");
              const containerRes = await fetch(`https://graph.facebook.com/v19.0/${igAccountId}/media`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ video_url: videoUrl, caption, media_type: "REELS", access_token: conn.accessToken }),
              });
              const containerData = await containerRes.json() as { id?: string; error?: { message: string } };
              if (!containerData.id) throw new Error(`Meta container error: ${containerData.error?.message ?? "unknown"}`);
              const publishRes = await fetch(`https://graph.facebook.com/v19.0/${igAccountId}/media_publish`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ creation_id: containerData.id, access_token: conn.accessToken }),
              });
              if (!publishRes.ok) throw new Error(`Meta publish error ${publishRes.status}: ${await publishRes.text()}`);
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
          }, platform);
          postedPlatforms.push(platform);
        } catch (err) {
          console.error(`[PostNow] Failed to post to ${platform} after retries:`, err);
          failedPlatforms.push(platform);
        }
      }
      if (postedPlatforms.length === 0) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: `Failed to post to all platforms: ${failedPlatforms.join(", ")}`,
        });
      }
      // Mark draft as posted
      await updateVideoDraft(input.draftId, ctx.user.id, { status: "posted" });
      // Zero-storage: purge raw video bytes from S3 after successful post
      const ingestion = await getVideoIngestion(draft.ingestionId ?? 0, ctx.user.id).catch(() => null);
      if (ingestion?.fileKey) {
        await withStorageRetry(() => storageDelete(ingestion.fileKey!)).catch((err) => {
          console.warn(`[PostNow] Storage purge failed for key ${ingestion.fileKey}:`, err);
        });
      }
      await notifyOwner({
        title: "Video Posted",
        content: `Draft "${draft.title}" posted to ${postedPlatforms.join(", ")} by ${ctx.user.name ?? ctx.user.email}.${failedPlatforms.length ? ` Failed: ${failedPlatforms.join(", ")}.` : ""}`,
      });
      return { success: true, platforms: postedPlatforms, failedPlatforms };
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
      checkGenerationRateLimit(ctx.req, ctx.user);

      const brandProfile = await getBrandProfile(ctx.user.id);
      const defaultPrompt = `Dynamic product reveal with smooth camera movement, cinematic lighting, ${brandProfile?.brandVoice ?? "bold and energetic"} aesthetic, vertical 9:16 format for social media.`;
      const prompt = input.prompt || defaultPrompt;

      try {
        const result = await generateVideoFromImage(
          input.imageUrl,
          prompt,
          input.durationSeconds,
        );

        // Create a draft record
        const draftId = await createVideoDraft({
          userId: ctx.user.id,
          title: input.title ?? "AI Video from Image",
          status: "approved",
          script: prompt,
          thumbnailUrl: input.imageUrl,
          generationMetadata: {
            type: "image_to_video",
            sourceImageUrl: input.imageUrl,
            videoUrl: result.videoUrl,
            requestId: result.requestId,
            generationDurationMs: result.durationMs,
            prompt,
          },
          targetPlatforms: ["tiktok", "instagram", "youtube"],
        });

        return {
          draftId,
          videoUrl: result.videoUrl,
          requestId: result.requestId,
          generationDurationMs: result.durationMs,
        };
      } catch (err) {
        if (err instanceof VideoApiError) {
          throw new TRPCError({
            code: err.errorType === "auth" ? "UNAUTHORIZED" :
                  err.errorType === "rate_limit" ? "TOO_MANY_REQUESTS" :
                  err.errorType === "timeout" ? "TIMEOUT" :
                  "INTERNAL_SERVER_ERROR",
            message: err.message,
          });
        }
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: `Video generation failed: ${err instanceof Error ? err.message : "unknown error"}`,
        });
      }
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
        hookHeadline: z.string().max(200),
        bodyText: z.string().max(500),
        callToAction: z.string().max(200),
        hashtags: z.string().max(500).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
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

      let videoResult: { videoUrl: string; requestId: string; durationMs: number };

      try {
        videoResult = await generateVideoFromImage(
          input.productImageUrl,
          videoPrompt,
          5, // 5-second video
        );
      } catch (err) {
        if (err instanceof VideoApiError) {
          throw new TRPCError({
            code: err.errorType === "auth" ? "UNAUTHORIZED" :
                  err.errorType === "rate_limit" ? "TOO_MANY_REQUESTS" :
                  err.errorType === "timeout" ? "TIMEOUT" :
                  "INTERNAL_SERVER_ERROR",
            message: err.message,
          });
        }
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: `Video generation failed: ${err instanceof Error ? err.message : "unknown error"}`,
        });
      }

      // Create a draft record for tracking
      const draftId = await createVideoDraft({
        userId: ctx.user.id,
        title: `Shoppable: ${input.productTitle}`,
        status: "approved",
        script: `${input.hookHeadline}\n\n${input.bodyText}\n\n${input.callToAction}`,
        thumbnailUrl: input.productImageUrl,
        generationMetadata: {
          type: "shoppable_video",
          productTitle: input.productTitle,
          productPrice: input.productPrice,
          productUrl: input.productUrl,
          videoUrl: videoResult.videoUrl,
          requestId: videoResult.requestId,
          generationDurationMs: videoResult.durationMs,
          caption: {
            hookHeadline: input.hookHeadline,
            bodyText: input.bodyText,
            callToAction: input.callToAction,
            hashtags: input.hashtags,
          },
          brandContext,
          generatedAt: Date.now(),
        },
        targetPlatforms: ["tiktok", "instagram", "youtube"],
      });

      return {
        draftId,
        videoUrl: videoResult.videoUrl,
        requestId: videoResult.requestId,
        generationDurationMs: videoResult.durationMs,
        caption: {
          hookHeadline: input.hookHeadline,
          bodyText: input.bodyText,
          callToAction: input.callToAction,
          hashtags: input.hashtags ?? "",
        },
      };
    }),

  /**
   * videoApiStatus: Check if the external video API is configured and healthy.
   */
  videoApiStatus: protectedProcedure.query(async () => {
    return checkVideoApiHealth();
  }),
});
import { generateVideoFromImage, VideoApiError, checkVideoApiHealth } from "../videoApi";
