/** Normalize stored hashtags (JSON array, CSV or text) into clean "#a #b" text. */
export function formatHashtags(raw: unknown): string {
  let list: string[] = [];
  if (Array.isArray(raw)) list = raw.map(String);
  else if (typeof raw === "string" && raw.trim()) {
    const t = raw.trim();
    if (t.startsWith("[")) { try { list = (JSON.parse(t) as unknown[]).map(String); } catch { list = t.split(/[\s,]+/); } }
    else list = t.split(/[\s,]+/);
  }
  return list.map((h) => h.replace(/[#"\[\]\s]/g, "")).filter(Boolean).map((h) => `#${h}`).join(" ");
}
