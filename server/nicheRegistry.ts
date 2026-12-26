// Niche-agnostic registry (Joseph, Dec 22): food is only the first seeded
// niche. Any creator-selected niche string slugifies into the registry with
// no code change (fitness, beauty, comedy, products/shoppable, ...).
// Pooled core learning is cross-niche and anonymized; the personal layer
// stays per-creator and is never pooled.

export const SEEDED_NICHES = [
  { slug: "food", name: "Food", description: "First seeded niche (Joseph). Example only, not a limit." },
  { slug: "fitness", name: "Fitness", description: "Workouts, coaching, transformation." },
  { slug: "beauty", name: "Beauty", description: "Makeup, skincare, hair." },
  { slug: "comedy", name: "Comedy", description: "Sketches, stand-up clips, memes." },
  { slug: "products-shoppable", name: "Products / Shoppable", description: "Product demos, reviews, shoppable video." },
  { slug: "education", name: "Education", description: "Tutorials and explainers." },
  { slug: "travel", name: "Travel", description: "Places, itineraries, local guides." },
  { slug: "music", name: "Music", description: "Performance, production, covers." },
] as const;

export const SEEDED_COMPETITOR_APPS = [
  { name: "CapCut", url: "https://www.capcut.com", notes: "Editing templates/captions competitor." },
  { name: "Captions", url: "https://www.captions.ai", notes: "AI captions/talking-head competitor." },
  { name: "Opus Clip", url: "https://www.opus.pro", notes: "Long-to-short clipping competitor." },
  { name: "Descript", url: "https://www.descript.com", notes: "Transcript-based editing competitor." },
  { name: "Edits (Meta)", url: "https://www.instagram.com", notes: "Instagram-native editing app." },
] as const;

export function slugifyNiche(input: string): string {
  const slug = String(input ?? "").trim().toLowerCase().replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
  if (!slug) throw new Error("Niche name is required");
  return slug;
}
export function nicheDisplayName(input: string): string {
  const seeded = SEEDED_NICHES.find(n => n.slug === slugifyNiche(input));
  if (seeded) return seeded.name;
  return String(input).trim().replace(/\s+/g, " ").slice(0, 120);
}
/** Route a creator's onboarding/connect selections to registry entries.
 * Unknown niches are created, never rejected: that is the funnel into core. */
export function routeCreatorNiches(selections: string[]): Array<{ slug: string; name: string; isPrimary: boolean; isSeed: boolean }> {
  const seen = new Set<string>(); const out: any[] = [];
  for (const s of selections ?? []) {
    if (!String(s).trim()) continue;
    const slug = slugifyNiche(s);
    if (seen.has(slug)) continue; seen.add(slug);
    out.push({ slug, name: nicheDisplayName(s), isPrimary: out.length === 0, isSeed: SEEDED_NICHES.some(n => n.slug === slug) });
  }
  if (!out.length) throw new Error("Select at least one niche");
  return out;
}
export function normalizeHandle(input: string): string {
  const h = String(input ?? "").trim().replace(/^https?:\/\/(www\.)?(instagram\.com|tiktok\.com)\/@?/i, "")
    .replace(/^@/, "").split(/[/?#]/)[0].toLowerCase();
  if (!/^[a-z0-9._-]{1,120}$/.test(h)) throw new Error(`Invalid handle: ${input}`);
  return h;
}
export function normalizeHashtag(input: string): string {
  const h = String(input ?? "").trim().replace(/^#+/, "").toLowerCase();
  if (!/^[a-z0-9_]{1,120}$/.test(h)) throw new Error(`Invalid hashtag: ${input}`);
  return h;
}
/** Strip creator/account identity before anything is pooled into core. */
export function anonymizeForPooledCore<T extends Record<string, any>>(row: T): Omit<T, "userId" | "addedByUserId" | "requestedByUserId" | "accountHandle" | "handle"> {
  const { userId, addedByUserId, requestedByUserId, accountHandle, handle, ...rest } = row as any;
  return rest;
}
