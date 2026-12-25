export type BrandRoute = "truck" | "store";
export const BRAND_ALLOWED: Record<BrandRoute, Record<string, string[]>> = {
  truck: { facebook: ["lady lola food truck"], instagram: ["ladylola.foodtruck"] },
  store: { facebook: ["yourbestchoiceyetshop"], instagram: ["joeymartinez94"] },
};
const norm = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/^@/, "").replace(/\s+/g, " ");
function metaOf(draft: any): any { let m = draft?.generationMetadata; if (typeof m === "string") { try { m = JSON.parse(m); } catch { m = {}; } } return m && typeof m === "object" ? m : {}; }
export function classifyDraftBrand(draft: any): BrandRoute {
  const m = metaOf(draft);
  const explicit = norm(m.brandRoute ?? m.brand ?? m.business ?? "");
  if (explicit === "truck" || explicit.includes("lady lola")) return "truck";
  if (explicit === "store" || explicit.includes("yourbestchoice") || explicit.includes("joeymartinez")) return "store";
  const niche = norm(m.niche ?? draft?.niche ?? "");
  if (niche.includes("food") || niche.includes("cooking") || niche.includes("truck")) return "truck";
  if (niche.includes("product") || niche.includes("store") || niche.includes("shop") || niche.includes("review")) return "store";
  const text = norm([draft?.title, draft?.caption, draft?.hashtags, m.context, m.title, m.caption].filter(Boolean).join(" "));
  const truckStrong = /(lady\s*lola|food\s*truck|ladylola)/.test(text);
  const storeStrong = /(yourbestchoiceyetshop|yourbestchoice|joeymartinez94)/.test(text);
  if (truckStrong && storeStrong) throw new Error("Brand routing blocked: draft contains both Lady Lola truck and store signals; set generationMetadata.brandRoute to truck or store.");
  if (truckStrong) return "truck";
  if (storeStrong) return "store";
  const truckWords = /(food truck|truck menu|griddle|smash burger|taco truck|foodie|recipe|cooking|kitchen|menu item|street food)/.test(text);
  const storeWords = /(product review|amazon|gadget|shop now|store|unboxing|must-have product|link in bio to shop|buy now)/.test(text);
  if (truckWords && !storeWords) return "truck";
  if (storeWords && !truckWords) return "store";
  throw new Error("Brand routing blocked: cannot determine truck vs store for this draft; set generationMetadata.brandRoute to truck or store before publishing.");
}
export function connectionMatchesBrand(brand: BrandRoute, conn: any): boolean {
  const allowed = BRAND_ALLOWED[brand][norm(conn?.platform)] ?? [];
  const ids = [conn?.accountName, conn?.accountHandle].map(norm).filter(Boolean);
  return ids.some((id) => allowed.includes(id));
}
export function assertBrandRouting(draft: any, connections: any[]): BrandRoute {
  const brand = classifyDraftBrand(draft);
  if (!connections.length) throw new Error("Brand routing blocked: no target social connection selected for " + brand + " content.");
  for (const conn of connections) {
    if (!connectionMatchesBrand(brand, conn)) {
      const allowed = Object.entries(BRAND_ALLOWED[brand]).map(([p, a]) => p + ":" + a.join(",")).join(" ");
      throw new Error("Brand routing blocked: " + brand + " content may only publish to " + allowed + "; refused " + norm(conn?.platform) + ":" + (conn?.accountName || conn?.accountHandle || conn?.id) + ".");
    }
  }
  return brand;
}
export function assertFacebookPageBrand(brand: BrandRoute, page: any): void {
  if (!page || norm(page.name) !== BRAND_ALLOWED[brand].facebook[0]) throw new Error("Brand routing blocked: Facebook Page " + (page?.name || page?.id || "unknown") + " is not the allowed " + brand + " Page " + BRAND_ALLOWED[brand].facebook[0] + ".");
}
export function assertInstagramBrand(brand: BrandRoute, username: unknown): void {
  if (norm(username) !== BRAND_ALLOWED[brand].instagram[0]) throw new Error("Brand routing blocked: Instagram @" + norm(username) + " is not the allowed " + brand + " account @" + BRAND_ALLOWED[brand].instagram[0] + ".");
}
