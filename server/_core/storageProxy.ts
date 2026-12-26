import express, { type Express, type Request, type Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { getUploadRoot } from "../storage";

function safeJoin(root: string, key: string): string | null {
  const decoded = decodeURIComponent(key).replace(/^\/+/, "");
  const full = path.join(root, decoded);
  // Prevent path traversal outside the upload root.
  if (!full.startsWith(root)) return null;
  return full;
}

export function registerStorageProxy(app: Express) {
  const root = getUploadRoot();
  fs.mkdirSync(root, { recursive: true });

  // Raw PUT endpoint used by storagePresignPut — writes the request body to disk.
  app.put(
    "/api/storage-put",
    express.raw({ type: () => true, limit: "500mb" }),
    async (req: Request, res: Response) => {
      const key = (req.query.key as string) ?? "";
      if (!key) return res.status(400).json({ error: "Missing key" });
      const full = safeJoin(root, key);
      if (!full) return res.status(400).json({ error: "Invalid key" });
      try {
        fs.mkdirSync(path.dirname(full), { recursive: true });
        const body = req.body as Buffer;
        await fs.promises.writeFile(full, body);
        // Echo an ETag so the multipart client has something to send back.
        res.setHeader("ETag", `"${Date.now()}"`);
        return res.status(200).json({ ok: true });
      } catch (err) {
        console.error("[storage-put] write error:", err);
        return res.status(500).json({ error: "Write failed" });
      }
    },
  );

  const serveFile = (req: Request, res: Response) => {
    const key = (req.params as Record<string, string>)[0];
    if (!key) return res.status(400).send("Missing storage key");
    const full = safeJoin(root, key);
    if (!full || !fs.existsSync(full)) return res.status(404).send("Not found");
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    return res.sendFile(full);
  };

  app.get("/files/*", serveFile);
  // Legacy path kept for any URLs already stored in the DB.
  app.get("/manus-storage/*", serveFile);
}
