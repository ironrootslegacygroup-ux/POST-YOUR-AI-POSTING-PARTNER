import express, { type Express, type Request, type Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { getUploadRoot, storageFetchDurable, storageUploadFile } from "../storage";

function safeJoin(root: string, key: string): string | null {
  const decoded = decodeURIComponent(key).replace(/^\/+/, "");
  const full = path.join(root, decoded);
  if (!full.startsWith(root)) return null;
  return full;
}

export function registerStorageProxy(app: Express) {
  const root = getUploadRoot();
  fs.mkdirSync(root, { recursive: true });

  // Raw PUT endpoint used by storagePresignPut — writes to disk, then uploads
  // durably to Supabase Storage so it survives restarts/deploys.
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
        await fs.promises.writeFile(full, req.body as Buffer);
        await storageUploadFile(key.replace(/^\/+/, ""), full);
        res.setHeader("ETag", `"${Date.now()}"`);
        return res.status(200).json({ ok: true });
      } catch (err) {
        console.error("[storage-put] write error:", err);
        return res.status(500).json({ error: "Write failed" });
      }
    },
  );

  const serveFile = async (req: Request, res: Response) => {
    const key = (req.params as Record<string, string>)[0];
    if (!key) return res.status(400).send("Missing storage key");
    const full = safeJoin(root, key);
    if (!full) return res.status(400).send("Invalid key");
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    if (fs.existsSync(full)) return res.sendFile(full);
    // Local copy wiped by a restart/deploy: stream from durable storage.
    try {
      const durable = await storageFetchDurable(decodeURIComponent(key).replace(/^\/+/, ""), req.headers.range);
      if (!durable) return res.status(404).send("Not found");
      res.status(durable.status);
      res.setHeader("Content-Type", durable.contentType);
      for (const [h, v] of Object.entries(durable.headers)) res.setHeader(h, v);
      durable.stream.on("error", () => { if (!res.headersSent) res.status(502).end(); else res.end(); });
      return durable.stream.pipe(res);
    } catch (err) {
      console.error("[files] durable fetch failed:", err);
      return res.status(502).send("Storage unavailable");
    }
  };

  app.get("/files/*", serveFile);
  app.get("/manus-storage/*", serveFile);
}
