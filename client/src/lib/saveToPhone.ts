/**
 * Save the finished video to the user's device.
 * iPhone/iPad: opens the share sheet ("Save Video" -> Photos). Needs a tap, so
 * call it straight from a click with the file already prefetched.
 * Android/desktop: downloads immediately from a local blob (safe even if the
 * server copy is deleted right after).
 */
const cache = new Map<string, Promise<File | null>>();

export const isIOS = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export function prefetchVideo(url: string): Promise<File | null> {
  if (!cache.has(url)) {
    cache.set(url, fetch(url, { credentials: "include" })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => (b ? new File([b], `post-${Date.now()}.mp4`, { type: "video/mp4" }) : null))
      .catch(() => null));
  }
  return cache.get(url)!;
}

let ready = new Map<string, File>();
export function warmVideo(url: string) {
  prefetchVideo(url).then((f) => { if (f) ready.set(url, f); });
}

function download(file: File) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

/** Returns "saved" | "needs_tap" (iOS lost the tap — show a Save button) | "failed". */
export async function saveToPhone(url: string): Promise<"saved" | "needs_tap" | "failed"> {
  const cached = ready.get(url);
  if (isIOS()) {
    const file = cached ?? (await prefetchVideo(url));
    if (!file) return "failed";
    if (!navigator.canShare?.({ files: [file] })) { download(file); return "saved"; }
    try { await navigator.share({ files: [file] }); return "saved"; }
    catch (e) { return (e as Error).name === "AbortError" ? "saved" : "needs_tap"; }
  }
  const file = cached ?? (await prefetchVideo(url));
  if (!file) return "failed";
  download(file);
  return "saved";
}

export function resetVideoCache() { cache.clear(); ready = new Map(); }
