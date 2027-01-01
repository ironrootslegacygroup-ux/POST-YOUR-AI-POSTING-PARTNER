import { execFile } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { promisify } from "util";
import { publicUrlForKey, storageUploadFile } from "./storage";
import { execFfmpegSafe } from "./ffmpegLimits";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
const execFileAsync = execFfmpegSafe(promisify(execFile) as never);
function esc(t: string) { return t.replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/\x27/g, "").slice(0, 90); }
export async function compileShoppableSlideshow(opts: { userId: number; productImageUrl: string; mediaUrls?: string[]; mediaMimeTypes?: string[]; hook: string; callToAction: string }) {
  const urls = (opts.mediaUrls?.length ? opts.mediaUrls : [opts.productImageUrl]).slice(0, 10);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shoppable-"));
  const out = path.join(dir, "out.mp4");
  const files: string[] = []; const isVideo: boolean[] = [];
  for (let i = 0; i < urls.length; i++) {
    const res = await fetch(urls[i], { signal: AbortSignal.timeout(60_000) }); if (!res.ok) throw new Error("Could not download media " + (i + 1));
    const mime = opts.mediaMimeTypes?.[i] || res.headers.get("content-type") || "";
    const vid = mime.startsWith("video/") || /\.(mp4|mov|webm)(\?|$)/i.test(urls[i]);
    const ext = vid ? (mime.includes("webm") ? "webm" : mime.includes("quicktime") ? "mov" : "mp4") : (mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg");
    const file = path.join(dir, "media" + i + "." + ext);
    if (!res.body) throw new Error("Could not download media " + (i + 1));
    await pipeline(Readable.fromWeb(res.body as never), fs.createWriteStream(file)); files.push(file); isVideo.push(vid);
  }
  const draw = "drawtext=text=\x27" + esc(opts.hook) + "\x27:fontsize=36:fontcolor=white:borderw=3:x=(w-text_w)/2:y=93,drawtext=text=\x27" + esc(opts.callToAction) + "\x27:fontsize=29:fontcolor=white:borderw=3:x=(w-text_w)/2:y=h-147";
  if (files.length === 1 && !isVideo[0]) {
    const vf = "scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,zoompan=z=min(zoom+0.0015\\,1.15):d=150:s=720x1280:fps=30," + draw;
    await execFileAsync("ffmpeg", ["-y", "-loop", "1", "-i", files[0], "-vf", vf, "-t", "5", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-r", "30", out]);
  } else {
    const args: string[] = ["-y"];
    files.forEach((f, i) => { if (isVideo[i]) args.push("-t", "5"); else args.push("-loop", "1", "-t", "3"); args.push("-i", f); });
    const parts = files.map((_, i) => "[" + i + ":v]scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,setsar=1,fps=30,trim=duration=" + (isVideo[i] ? 5 : 3) + ",setpts=PTS-STARTPTS[v" + i + "]").join(";");
    const filter = parts + ";" + files.map((_, i) => "[v" + i + "]").join("") + "concat=n=" + files.length + ":v=1:a=0," + draw + "[outv]";
    args.push("-filter_complex", filter, "-map", "[outv]", "-an", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-r", "30", out);
    await execFileAsync("ffmpeg", args);
  }
  const key = "shoppable/" + opts.userId + "/" + Date.now() + ".mp4";
  await storageUploadFile(key, out, "video/mp4", 120_000);
  return publicUrlForKey(key);
}
