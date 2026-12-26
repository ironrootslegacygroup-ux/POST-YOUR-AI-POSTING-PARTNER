import { Badge } from "@/components/ui/badge";
import { Music2, Instagram } from "lucide-react";

export const VERSION_LABEL: Record<string, string> = { tiktok: "TikTok version", reels: "Reels + Facebook version" };

export function VersionBadge({ version, testId }: { version?: string | null; testId?: string }) {
  if (!version) return null;
  const Icon = version === "tiktok" ? Music2 : Instagram;
  return (
    <Badge data-testid={testId ?? `version-badge-${version}`} className={`text-[10px] px-1.5 py-0 border ${version === "tiktok" ? "bg-[#25F4EE]/10 text-[#25F4EE] border-[#25F4EE]/30" : "bg-[#E1306C]/10 text-[#F77737] border-[#E1306C]/30"}`}>
      <Icon className="w-3 h-3 mr-1" />{VERSION_LABEL[version] ?? version}
    </Badge>
  );
}

/** Group drafts so the TikTok + Reels versions of the same edit sit together (TikTok first). */
export function groupPairs<T extends { id: number; pairDraftId?: number | null; platformVersion?: string | null }>(list: T[]): T[][] {
  const byId = new Map(list.map((d) => [d.id, d]));
  const used = new Set<number>();
  const out: T[][] = [];
  for (const d of list) {
    if (used.has(d.id)) continue;
    used.add(d.id);
    const p = d.pairDraftId ? byId.get(d.pairDraftId) : undefined;
    if (p && !used.has(p.id)) { used.add(p.id); out.push(d.platformVersion === "reels" ? [p, d] : [d, p]); }
    else out.push([d]);
  }
  return out;
}
