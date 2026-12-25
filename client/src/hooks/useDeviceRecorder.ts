import { useCallback, useEffect, useRef, useState } from "react";

const SEG_MS = 10_000;
const pickMime = () => ["video/mp4;codecs=avc1,mp4a", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"]
  .find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) ?? "";

/**
 * Records this device's camera as standalone 10s pieces (a fresh MediaRecorder per piece, so
 * every upload is independently playable) and streams them to POST's live session.
 */
export function useDeviceRecorder() {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [uploaded, setUploaded] = useState(0);
  const [events, setEvents] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const run = useRef<{ active: boolean; n: number; sid: number; rec?: MediaRecorder; timer?: number; queue: Promise<void>; wake?: WakeLockSentinel }>({ active: false, n: 1, sid: 0, queue: Promise.resolve() });

  const upload = useCallback((blob: Blob, n: number) => {
    const r = run.current;
    r.queue = r.queue.then(async () => {
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          const res = await fetch(`${import.meta.env.BASE_URL}api/live/sessions/${r.sid}/segment?n=${n}`, { method: "POST", body: blob, credentials: "include", headers: { "Content-Type": blob.type || "video/webm" } });
          if (res.ok) { const j = await res.json(); setUploaded((u) => u + 1); setEvents(j.events ?? 0); return; }
          if (res.status === 409 || res.status === 403) return;
        } catch { /* network blip: retry */ }
        await new Promise((ok) => setTimeout(ok, 1500 * (attempt + 1)));
      }
    });
  }, []);

  const piece = useCallback((media: MediaStream) => {
    const r = run.current;
    if (!r.active) return;
    const mime = pickMime();
    const rec = new MediaRecorder(media, mime ? { mimeType: mime, videoBitsPerSecond: 4_000_000 } : undefined);
    const chunks: Blob[] = [];
    const n = r.n++;
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => { if (chunks.length) upload(new Blob(chunks, { type: rec.mimeType || mime }), n); };
    rec.start();
    r.rec = rec;
    r.timer = window.setTimeout(() => { rec.stop(); piece(media); }, SEG_MS);
  }, [upload]);

  const openCamera = useCallback(async (facing: "environment" | "user" = "environment") => {
    setError(null);
    try {
      const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: true });
      setStream(media);
      return media;
    } catch {
      setError("Camera access was blocked. Allow camera + microphone for POST in your browser settings.");
      return null;
    }
  }, []);

  const start = useCallback(async (sid: number, nextSegment: number) => {
    const media = stream ?? (await openCamera());
    if (!media) return false;
    const r = run.current;
    Object.assign(r, { active: true, n: nextSegment, sid });
    setSessionId(sid);
    try { r.wake = await navigator.wakeLock?.request("screen"); } catch { /* optional */ }
    piece(media);
    return true;
  }, [stream, openCamera, piece]);

  /** Stop recording and wait until every piece has reached POST. */
  const stop = useCallback(async () => {
    const r = run.current;
    r.active = false;
    window.clearTimeout(r.timer);
    if (r.rec && r.rec.state !== "inactive") await new Promise<void>((ok) => { r.rec!.addEventListener("stop", () => ok(), { once: true }); r.rec!.stop(); });
    await r.queue;
    r.wake?.release().catch(() => {});
    setSessionId(null);
  }, []);

  const closeCamera = useCallback(() => { stream?.getTracks().forEach((t) => t.stop()); setStream(null); }, [stream]);
  useEffect(() => () => { run.current.active = false; window.clearTimeout(run.current.timer); }, []);

  return { stream, sessionId, recording: sessionId !== null, uploaded, events, error, openCamera, closeCamera, start, stop, supported: typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia };
}
