import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

// In-memory fake of the Supabase Storage object API.
const objects = new Map<string, Buffer>();
const keyOf = (url: string) => decodeURIComponent(url.split("/object/post-media/")[1] ?? "");

beforeAll(() => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
  process.env.SUPABASE_URL = "https://example.supabase.co";
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const key = keyOf(String(url));
    const method = init.method ?? "GET";
    if (method === "POST") {
      const body = init.body as never;
      let buf: Buffer;
      if (Buffer.isBuffer(body)) buf = body;
      else { const chunks: Buffer[] = []; for await (const c of body as AsyncIterable<Buffer>) chunks.push(Buffer.from(c)); buf = Buffer.concat(chunks); }
      objects.set(key, buf);
      return new Response(JSON.stringify({ Key: key }), { status: 200 });
    }
    if (method === "DELETE") { objects.delete(key); return new Response("{}", { status: 200 }); }
    if (method === "HEAD") return new Response(null, { status: objects.has(key) ? 200 : 404 });
    const buf = objects.get(key);
    if (!buf) return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    return new Response(new Uint8Array(buf), { status: 200, headers: { "content-type": "video/mp4", "content-length": String(buf.length) } });
  });
});
afterAll(() => { vi.unstubAllGlobals(); delete process.env.SUPABASE_SERVICE_ROLE_KEY; });

describe("durable media storage", () => {
  it("round-trips: put, wipe local, restore from durable", async () => {
    const { storagePut, ensureLocalFile, getUploadRoot } = await import("./storage");
    const { key } = await storagePut("videos/87/clip.mp4", Buffer.from("fake-video-bytes"), "video/mp4");
    const local = path.join(getUploadRoot(), key);
    expect(fs.existsSync(local)).toBe(true);
    fs.unlinkSync(local); // simulate Render restart wiping .data
    const restored = await ensureLocalFile(key);
    expect(restored).toBe(local);
    expect(fs.readFileSync(local, "utf8")).toBe("fake-video-bytes");
  });

  it("returns null for media that exists nowhere", async () => {
    const { ensureLocalFile } = await import("./storage");
    expect(await ensureLocalFile("videos/87/nope.mp4")).toBeNull();
  });

  it("parts large files and reassembles them", async () => {
    const { storageUploadFile, ensureLocalFile, getUploadRoot, PART_BYTES } = await import("./storage");
    const key = "videos/87/big.mp4";
    const local = path.join(getUploadRoot(), key);
    fs.mkdirSync(path.dirname(local), { recursive: true });
    const data = Buffer.alloc(PART_BYTES + 12345, 7);
    fs.writeFileSync(local, data);
    await storageUploadFile(key, local, "video/mp4");
    expect(objects.has(`${key}.sbmanifest.json`)).toBe(true);
    expect(objects.has(`${key}.sbpart1`)).toBe(true);
    expect(objects.has(`${key}.sbpart2`)).toBe(true);
    fs.unlinkSync(local);
    const restored = await ensureLocalFile(key);
    expect(restored).toBe(local);
    expect(fs.statSync(local).size).toBe(data.length);
    expect(fs.readFileSync(local).equals(data)).toBe(true);
  });

  it("delete removes local and durable copies", async () => {
    const { storagePut, storageDelete, ensureLocalFile } = await import("./storage");
    const { key } = await storagePut("edited/clip_x.mp4", Buffer.from("x"), "video/mp4");
    await storageDelete(key);
    expect(await ensureLocalFile(key)).toBeNull();
  });
});
