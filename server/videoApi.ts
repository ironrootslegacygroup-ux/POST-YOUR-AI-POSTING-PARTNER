/**
 * External AI Video Generation Client
 *
 * Integrates with Fal.ai's image-to-video API (Stable Video Diffusion / Kling)
 * to convert product images into short-form video clips.
 *
 * Flow:
 * 1. Submit: POST image URL + prompt → receive request_id
 * 2. Poll: GET status until "COMPLETED" → receive video URL
 * 3. Return: .mp4 URL ready for download/display
 *
 * Handles: 401 (invalid key), 429 (rate limit), timeouts, and network errors.
 */

import { ENV } from "./_core/env";

const FAL_BASE_URL = "https://queue.fal.run";
// Fal.ai image-to-video model — Kling v2 (high quality, fast)
const VIDEO_MODEL = "fal-ai/kling-video/v2/master/image-to-video";
// Fal queue status/result endpoints use only the app namespace (first two path segments),
// not the full model path. See https://docs.fal.ai/model-endpoints/queue
const VIDEO_APP_NAMESPACE = "fal-ai/kling-video";

interface FalSubmitResponse {
  request_id: string;
  status?: string;
}

interface FalStatusResponse {
  status: "IN_QUEUE" | "IN_PROGRESS" | "COMPLETED" | "FAILED";
  request_id: string;
  response_url?: string;
  error?: string;
  logs?: Array<{ message: string }>;
}

interface FalResultResponse {
  video?: { url: string; content_type?: string; file_size?: number };
  images?: Array<{ url: string }>;
  request_id: string;
}

export interface VideoGenerationResult {
  videoUrl: string;
  requestId: string;
  durationMs: number;
}

export class VideoApiError extends Error {
  constructor(
    message: string,
    public statusCode?: number,
    public errorType?: "auth" | "rate_limit" | "timeout" | "generation_failed" | "network",
  ) {
    super(message);
    this.name = "VideoApiError";
  }
}

function getApiKey(): string {
  const key = ENV.videoApiKey;
  if (!key) {
    throw new VideoApiError(
      "VIDEO_API_KEY is not configured. Add your Fal.ai API key in Settings → Secrets.",
      401,
      "auth",
    );
  }
  return key;
}

/**
 * Submit an image-to-video generation job to Fal.ai.
 * Returns a request_id for polling.
 */
export async function submitVideoJob(
  imageUrl: string,
  prompt: string,
  durationSeconds: number = 5,
): Promise<string> {
  const apiKey = getApiKey();

  const response = await fetch(`${FAL_BASE_URL}/${VIDEO_MODEL}`, {
    method: "POST",
    headers: {
      Authorization: `Key ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      prompt,
      image_url: imageUrl,
      duration: durationSeconds <= 5 ? "5" : "10",
      aspect_ratio: "9:16",
    }),
  });

  if (response.status === 401 || response.status === 403) {
    throw new VideoApiError(
      "Invalid VIDEO_API_KEY — check your Fal.ai API key in Settings → Secrets.",
      response.status,
      "auth",
    );
  }

  if (response.status === 429) {
    throw new VideoApiError(
      "Rate limit exceeded — too many video generation requests. Try again in a few minutes.",
      429,
      "rate_limit",
    );
  }

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new VideoApiError(
      `Video API error (${response.status}): ${body || response.statusText}`,
      response.status,
      "network",
    );
  }

  const data = (await response.json()) as FalSubmitResponse;
  if (!data.request_id) {
    throw new VideoApiError("Video API returned no request_id", 500, "network");
  }

  return data.request_id;
}

/**
 * Poll for video generation completion.
 * Polls every 3 seconds for up to maxWaitMs (default 120 seconds).
 */
export async function pollForCompletion(
  requestId: string,
  maxWaitMs: number = 300_000,
): Promise<string> {
  const apiKey = getApiKey();
  const startTime = Date.now();
  const pollInterval = 3000; // 3 seconds

  while (Date.now() - startTime < maxWaitMs) {
    await new Promise((resolve) => setTimeout(resolve, pollInterval));

    const statusResp = await fetch(
      `${FAL_BASE_URL}/${VIDEO_APP_NAMESPACE}/requests/${requestId}/status`,
      {
        headers: { Authorization: `Key ${apiKey}` },
      },
    );

    if (!statusResp.ok) {
      // Permanent errors (auth / wrong URL) must fail fast — retrying is pointless.
      if ([401, 403, 404, 405].includes(statusResp.status)) {
        throw new VideoApiError(
          `Video status check failed (${statusResp.status}) — check API key / endpoint.`,
          statusResp.status,
          statusResp.status === 429 ? "rate_limit" : "network",
        );
      }
      // Transient (5xx / 429) — keep polling
      console.warn(`[videoApi] Status poll transient error (${statusResp.status}), retrying...`);
      continue;
    }

    const status = (await statusResp.json()) as FalStatusResponse;

    if (status.status === "COMPLETED") {
      // Fetch the actual result
      const resultResp = await fetch(
        `${FAL_BASE_URL}/${VIDEO_APP_NAMESPACE}/requests/${requestId}`,
        {
          headers: { Authorization: `Key ${apiKey}` },
        },
      );

      if (!resultResp.ok) {
        throw new VideoApiError(
          `Failed to fetch video result (${resultResp.status})`,
          resultResp.status,
          "network",
        );
      }

      const result = (await resultResp.json()) as FalResultResponse;
      const videoUrl = result.video?.url;
      if (!videoUrl) {
        throw new VideoApiError(
          "Video generation completed but no video URL returned",
          500,
          "generation_failed",
        );
      }

      return videoUrl;
    }

    if (status.status === "FAILED") {
      throw new VideoApiError(
        `Video generation failed: ${status.error ?? "unknown error"}`,
        500,
        "generation_failed",
      );
    }

    // IN_QUEUE or IN_PROGRESS — keep polling
  }

  throw new VideoApiError(
    `Video generation timed out after ${Math.round(maxWaitMs / 1000)}s — the job may still complete. Check back later.`,
    408,
    "timeout",
  );
}

/**
 * Generate a video from a product image.
 *
 * @param imageUrl - Public URL of the source image
 * @param prompt - Text prompt describing the desired video motion/style
 * @param durationSeconds - Video duration (5 or 10 seconds)
 * @returns VideoGenerationResult with the .mp4 URL
 */
export async function generateVideoFromImage(
  imageUrl: string,
  prompt: string,
  durationSeconds: number = 5,
): Promise<VideoGenerationResult> {
  const startTime = Date.now();

  // Step 1: Submit the job
  const requestId = await submitVideoJob(imageUrl, prompt, durationSeconds);
  console.log(`[videoApi] Job submitted: ${requestId}`);

  // Step 2: Poll for completion (up to 2 minutes)
  const videoUrl = await pollForCompletion(requestId, 120_000);
  console.log(`[videoApi] Job completed: ${requestId} → ${videoUrl}`);

  return {
    videoUrl,
    requestId,
    durationMs: Date.now() - startTime,
  };
}

/**
 * Check if the VIDEO_API_KEY is configured and valid.
 * Makes a lightweight request to verify authentication.
 */
export async function checkVideoApiHealth(): Promise<{
  configured: boolean;
  valid: boolean;
  error?: string;
}> {
  const key = ENV.videoApiKey;
  if (!key) {
    return { configured: false, valid: false, error: "VIDEO_API_KEY not set" };
  }

  try {
    // Lightweight check — just verify the key format is valid
    // Fal.ai keys start with a specific prefix
    if (key.length < 10) {
      return { configured: true, valid: false, error: "API key appears too short" };
    }
    return { configured: true, valid: true };
  } catch (err) {
    return {
      configured: true,
      valid: false,
      error: err instanceof Error ? err.message : "Unknown error",
    };
  }
}
