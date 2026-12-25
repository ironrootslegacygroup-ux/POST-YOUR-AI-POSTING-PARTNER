/** Still frames from a draft's source footage for the manual editor (thumbnails + preview poster). */
import { execFfmpegSafe } from "./ffmpegLimits";
import type { Express, Request, Response } from "express";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { sdk } from "./_core/sdk";
import { getVideoDraft } from "./db";
import { getUploadRoot } from "./storage";

const execFileAsync = execFfmpegSafe(promisify(execFile) as never);
const IMAGE_EXT = /\.(png|jpe?g|webp|gif|heic|heif)$/i;

export function registerFrameRoutes(app: Express) {
  app.get("/api/frames/:draftId/:src", async (req: Request, res: Response) => {
    const user = await sdk.authenticateRequest(req).catch(() => null);
    if (!user) return res.status(401).end();
    const draft = await getVideoDraft(Number(req.params.draftId), user.id);
    if (!draft) return res.status(404).end();
    const meta = (typeof draft.generationMetadata === "string" ? JSON.parse(draft.generationMetadata) : draft.generationMetadata ?? {}) as { mediaKeys?: string[] };
    const key = meta.mediaKeys?.[Number(req.params.src)];
    const root = getUploadRoot();
    const src = key ? path.resolve(root, key) : "";
    if (!key || !src.startsWith(root) || !fs.existsSync(src)) return res.status(404).end();
    const t = Math.max(0, Math.min(7200, Number(req.query.t) || 0));
    const w = Number(req.query.w) === 540 ? 540 : 180;
    const dir = path.join(root, "frames");
    fs.mkdirSync(dir, { recursive: true });
    const out = path.join(dir, `${crypto.createHash("sha1").update(`${key}|${t.toFixed(2)}|${w}`).digest("hex")}.jpg`);
    try {
      if (!fs.existsSync(out)) {
        await execFileAsync("ffmpeg", ["-y", ...(IMAGE_EXT.test(src) ? [] : ["-ss", t.toFixed(2)]), "-i", src, "-frames:v", "1",
          "-vf", `scale=${w}:-2:force_original_aspect_ratio=decrease`, "-q:v", "4", out]);
      }
      res.setHeader("Cache-Control", "private, max-age=86400");
      return res.sendFile(out);
    } catch {
      return res.status(500).end();
    }
  });
}
