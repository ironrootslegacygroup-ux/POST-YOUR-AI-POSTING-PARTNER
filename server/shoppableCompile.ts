import { execFile } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { promisify } from "util";
import { storagePut } from "./storage";
const execFileAsync = promisify(execFile);
function esc(t: string) { return t.replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/\x27/g, "").slice(0, 90); }
export async function compileShoppableSlideshow(opts: { userId: number; productImageUrl: string; mediaUrls?: string[]; mediaMimeTypes?: string[]; hook: string; callToAction: string }) {
  const urls = (opts.mediaUrls?.length ? opts.mediaUrls : [opts.productImageUrl]).slice(0, 10);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shoppable-"));
  const out = path.join(dir, "out.mp4");
  const files: string[] = []; const isVideo: boolean[] = [];
  for (let i = 0; i < urls.length; i++) {
    const res = await fetch(urls[i]); if (!res.ok) throw new Error("Could not download media " + (i + 1));
    const mime = opts.mediaMimeTypes?.[i] || res.headers.get("content-type") || "";
    const vid = mime.startsWith("video/") || /\.(mp4|mov|webm)(\?|$)/i.test(urls[i]);
    const ext = vid ? (mime.includes("webm") ? "webm" : mime.includes("quicktime") ? "mov" : "mp4") : (mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg");
    const file = path.join(dir, "media" + i + "." + ext);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer())); files.push(file); isVideo.push(vid);
  }
  const draw = "drawtext=text=\x27" + esc(opts.hook) + "\x27:fontsize=54:fontcolor=white:borderw=3:x=(w-text_w)/2:y=140,drawtext=text=\x27" + esc(opts.callToAction) + "\x27:fontsize=44:fontcolor=white:borderw=3:x=(w-text_w)/2:y=h-220";
  if (files.length === 1 && !isVideo[0]) {
    const vf = "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,zoompan=z=min(zoom+0.0015\\,1.15):d=150:s=1080x1920:fps=30," + draw;
    await execFileAsync("ffmpeg", ["-y", "-loop", "1", "-i", files[0], "-vf", vf, "-t", "5", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-r", "30", out]);
  } else {
    const args: string[] = ["-y"];
    files.forEach((f, i) => { if (isVideo[i]) args.push("-t", "5"); else args.push("-loop", "1", "-t", "3"); args.push("-i", f); });
    const parts = files.map((_, i) => "[" + i + ":v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=30,trim=duration=" + (isVideo[i] ? 5 : 3) + ",setpts=PTS-STARTPTS[v" + i + "]").join(";");
    const filter = parts + ";" + files.map((_, i) => "[v" + i + "]").join("") + "concat=n=" + files.length + ":v=1:a=0," + draw + "[outv]";
    args.push("-filter_complex", filter, "-map", "[outv]", "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-r", "30", out);
    await execFileAsync("ffmpeg", args);
  }
  const key = "shoppable/" + opts.userId + "/" + Date.now() + ".mp4";
  const stored = await storagePut(key, fs.readFileSync(out), "video/mp4");
  return stored.url;
}
