import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { coverZoomFilter } from "./render";

describe("coverZoomFilter (Jan 1 crop bug)", () => {
  it("cover-scales both dims >= 720x1280 before the final crop", () => {
    for (const zoom of ["(1+0.04*t)", "(1+0.06*t/3)", "1.1"]) {
      const f = coverZoomFilter(zoom);
      // Source is first center-cropped to exactly 9:16, so it can never be
      // wider than the target aspect when scaled.
      expect(f).toContain("crop=w='min(iw,ih*9/16)':h='min(ih,iw*16/9)'");
      // Scale sets BOTH width and height from the target (never h=-2, which
      // left wide sources shorter than 1280 and made crop=720:1280 invalid).
      expect(f).toContain(`scale=w='trunc(720*${zoom}/2)*2':h='trunc(1280*${zoom}/2)*2':eval=frame`);
      expect(f).not.toContain("h=-2");
      // Final centered crop comes after the cover scale.
      expect(f.indexOf("scale=")).toBeLessThan(f.lastIndexOf("crop=720:1280"));
      expect(f.endsWith("crop=720:1280")).toBe(true);
    }
  });

  it("no buggy scale-then-crop chain remains in render/editor/shoppable/live", () => {
    for (const file of ["render.ts", "editor.ts", "shoppableCompile.ts", "live.ts"]) {
      const src = fs.readFileSync(path.join(import.meta.dirname, file), "utf8");
      // scale with h=-2 (or fixed width only) immediately followed by a crop
      // taller than the scaled height is the Jan 1 failure.
      expect(src, file).not.toMatch(/scale=[^",]*-2[^",]*,crop=/);
      expect(src, file).not.toMatch(/scale=792:-2/);
      // Every crop=720:1280 must be preceded in its chain by a cover scale
      // (force_original_aspect_ratio=increase or coverZoomFilter's both-dims scale).
      for (const m of src.matchAll(/crop=720:1280/g)) {
        const before = src.slice(Math.max(0, m.index - 300), m.index);
        const cover = before.includes("force_original_aspect_ratio=increase")
          || before.includes("trunc(1280*")
          || before.includes("coverZoomFilter");
        expect(cover, `${file} crop at ${m.index}`).toBe(true);
      }
    }
  });
});
