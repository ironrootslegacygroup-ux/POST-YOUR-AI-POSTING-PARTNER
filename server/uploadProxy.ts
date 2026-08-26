/**
 * Server-Side Upload Proxy
 *
 * Accepts multipart/form-data file uploads from the client,
 * streams them through the Node.js server, and uploads to S3
 * via the Forge presigned PUT API — bypassing browser CORS entirely.
 *
 * This solves the "Network error after 4 attempts" issue on mobile
 * where direct browser-to-S3 PUT requests fail due to CORS restrictions.
 */
import { Express, Request, Response } from "express";
import multer from "multer";
import { storagePut } from "./storage";
import { sdk } from "./_core/sdk";

// Store files in memory (up to 500 MB limit)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 500 * 1024 * 1024, // 500 MB max
  },
});

export function registerUploadProxy(app: Express): void {
  /**
   * POST /api/upload-proxy
   *
   * Accepts a single file via multipart/form-data (field name: "file").
   * Authenticates the user via session cookie, then uploads the file
   * to S3 server-side using storagePut.
   *
   * Returns: { key, fileUrl }
   */
  app.post(
    "/api/upload-proxy",
    upload.single("file"),
    async (req: Request, res: Response) => {
      try {
        // Authenticate — reuse the same session cookie auth as tRPC
        const user = await sdk.authenticateRequest(req);
        if (!user || !user.id) {
          return res.status(401).json({ error: "Authentication required" });
        }

        const file = (req as any).file as Express.Multer.File | undefined;
        if (!file || !file.buffer) {
          return res.status(400).json({ error: "No file provided. Send multipart/form-data with field name 'file'." });
        }

        const ext = file.originalname.split(".").pop() ?? "mp4";
        const relKey = `videos/${user.id}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const contentType = file.mimetype || "application/octet-stream";

        // Upload to S3 server-side — no CORS issues
        const { key, url: fileUrl } = await storagePut(relKey, file.buffer, contentType);

        return res.json({ key, fileUrl });
      } catch (err) {
        console.error("[upload-proxy] Error:", err);
        const message = err instanceof Error ? err.message : "Upload failed";
        return res.status(500).json({ error: message });
      }
    },
  );
}
