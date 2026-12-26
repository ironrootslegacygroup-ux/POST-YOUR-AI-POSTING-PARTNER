/**
 * Image generation helper — routed through the internal AI sidecar
 * (Python FastAPI, Emergent universal key).
 *
 *   const { url } = await generateImage({ prompt: "A serene landscape" });
 *
 * The sidecar returns base64 PNG which we persist to local storage and expose
 * as a public URL. If image generation is unavailable the caller (which always
 * wraps this in try/catch for optional thumbnails) simply proceeds without one.
 */
import { storagePut } from "../storage";
import { ENV } from "./env";

export type GenerateImageOptions = {
  prompt: string;
  originalImages?: Array<{ url?: string; b64Json?: string; mimeType?: string }>;
  model?: string;
  quality?: string;
};

export type GenerateImageResponse = { url?: string };

export async function generateImage(
  options: GenerateImageOptions,
): Promise<GenerateImageResponse> {
  const url = `${ENV.aiSidecarUrl.replace(/\/$/, "")}/_ai/image`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      prompt: options.prompt,
      model: options.model,
      quality: options.quality,
    }),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Image generation failed (${response.status})${detail ? `: ${detail}` : ""}`);
  }

  const result = (await response.json()) as { b64Json?: string; mimeType?: string };
  if (!result.b64Json) throw new Error("Image generation returned no data");

  const buffer = Buffer.from(result.b64Json, "base64");
  const { url: publicUrl } = await storagePut(
    `generated/${Date.now()}.png`,
    buffer,
    result.mimeType ?? "image/png",
  );
  return { url: publicUrl };
}

export type ImageModelInfo = { model?: string; id?: string };
export type ListImageModelsResponse = { models: ImageModelInfo[] };

export async function listImageModels(): Promise<ListImageModelsResponse> {
  return { models: [{ id: "gpt-image-1", model: "gpt-image-1" }] };
}
